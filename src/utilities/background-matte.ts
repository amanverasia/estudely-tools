// Pure pixel engine, shared with the Node measurement harness. RGB and
// coverage are in the canvas's unpremultiplied 8-bit colour space.
export interface MatteModel { version: 1; alpha: number[][] }
export type Sample = 'border' | 'tl' | 'tr' | 'bl' | 'br'
export interface MatteOptions { sample: Sample; tolerance: number; enclosed: boolean; crisp: boolean }
export interface MatteInput {
  width: number
  height: number
  pixels: Uint8ClampedArray<ArrayBuffer>
  model: MatteModel
  options: MatteOptions
}
export type MatteResult = { pixels: MatteInput['pixels']; fraction: number; uneven: boolean } | { error: 'sample' | 'empty' | 'failed' }
export type MatteMessage = MatteResult | { progress: number }

const maxArea = 4_194_304
const maxSide = 4096
export function matteSize(width: number, height: number) {
  const scale = Math.min(1, maxSide / Math.max(width, height), Math.sqrt(maxArea / (width * height)))
  return { width: Math.floor(width * scale), height: Math.floor(height * scale) }
}

interface Point { x: number; y: number; i: number }
interface Plane { base: number; dx: number; dy: number }

const median = (values: number[]) => values.sort((a, b) => a - b)[values.length >> 1]!
const at = (p: Plane, x: number, y: number) => Math.max(0, Math.min(255, p.base + p.dx * x + p.dy * y))
const rms = (r: number, g: number, b: number) => Math.sqrt((r * r + g * g + b * b) / 3)

// Least squares with the intercept removed by centring the samples. Fall
// back to a constant if too few non-collinear border points remain.
function fitPlane(points: Point[], pixels: MatteInput['pixels'], channel: number): Plane {
  let x = 0, y = 0, c = 0
  for (const p of points) {
    x += p.x; y += p.y; c += pixels[p.i + channel]!
  }
  x /= points.length; y /= points.length; c /= points.length
  let xx = 0, yy = 0, xy = 0, xc = 0, yc = 0
  for (const p of points) {
    const u = p.x - x, v = p.y - y, w = pixels[p.i + channel]! - c
    xx += u * u; yy += v * v; xy += u * v; xc += u * w; yc += v * w
  }
  const det = xx * yy - xy * xy
  if (det < 1e-6) return { base: c, dx: 0, dy: 0 }
  const dx = (xc * yy - yc * xy) / det, dy = (yc * xx - xc * xy) / det
  return { base: c - dx * x - dy * y, dx, dy }
}

function backdrop({ pixels, width, height, options }: MatteInput) {
  const border: Point[] = []
  function take(x: number, y: number) {
    const i = (y * width + x) * 4
    if (pixels[i + 3]! >= 240) border.push({ x, y, i })
  }
  const corner = options.sample
  if (corner === 'border') {
    for (let x = 0; x < width; x += Math.ceil(width / 256)) { take(x, 0); take(x, height - 1) }
    for (let y = 1; y < height - 1; y += Math.ceil(height / 256)) { take(0, y); take(width - 1, y) }
  } else {
    for (let y = 0; y < Math.min(5, Math.ceil(height / 10)); y++)
      for (let x = 0; x < Math.min(5, Math.ceil(width / 10)); x++)
        take(corner.endsWith('l') ? x : width - 1 - x, corner.startsWith('t') ? y : height - 1 - y)
  }
  if (!border.length) return
  const start = (channel: number) => ({ base: median(border.map(p => pixels[p.i + channel]!)), dx: 0, dy: 0 })
  let r = start(0), g = start(1), b = start(2)
  const residual = ({ x, y, i }: Point) =>
    rms(pixels[i]! - at(r, x, y), pixels[i + 1]! - at(g, x, y), pixels[i + 2]! - at(b, x, y))
  // Trim outliers before refitting so a subject touching one side doesn't
  // automatically get treated as part of the background gradient.
  let noise = median(border.map(residual))
  if (corner === 'border') for (let pass = 0; pass < 3; pass++) {
    const inliers = border.filter(p => residual(p) <= Math.max(3, 2.5 * noise))
    r = fitPlane(inliers, pixels, 0); g = fitPlane(inliers, pixels, 1); b = fitPlane(inliers, pixels, 2)
    noise = median(border.map(residual))
  }
  return { r, g, b, noise }
}

// Flood likely background, then admit up to four pixels of mixed edge.
// A chain of half-opaque pixels mustn't open up the whole interior of
// a textured subject. Reuse the distance plane as the visited map.
function connect(alpha: Uint8Array, seen: Uint8Array, width: number) {
  const n = alpha.length, queue = new Uint32Array(n)
  seen.fill(0)
  let end = 0, threshold = 128
  function visit(i: number) {
    if (!seen[i] && alpha[i]! < threshold) { seen[i] = 1; queue[end++] = i }
  }
  for (let x = 0; x < width; x++) { visit(x); visit(n - width + x) }
  for (let i = 0; i < n; i += width) { visit(i); visit(i + width - 1) }
  function expand(i: number) {
    if (i >= width) visit(i - width)
    if (i + width < n) visit(i + width)
    if (i % width) visit(i - 1)
    if ((i + 1) % width) visit(i + 1)
  }
  for (let head = 0; head < end; head++) expand(queue[head]!)
  threshold = 255
  let head = 0
  for (let layer = 0; layer < 4; layer++) {
    const stop = end
    while (head < stop) expand(queue[head++]!)
  }
  for (let i = 0; i < n; i++) if (!seen[i]) alpha[i] = 255
}

// Consumes the input buffer. All large arrays belong to one worker job.
export function matte(input: MatteInput, progress: (percent: number) => void = () => {}): MatteResult {
  const { pixels, width, height, model, options } = input
  const n = width * height
  if (width < 2 || height < 2 || width > maxSide || height > maxSide || n > maxArea || pixels.length !== n * 4)
    return { error: 'failed' }
  const bg = backdrop(input)
  if (!bg) return { error: 'sample' }
  const { r, g, b, noise } = bg
  const scale = 12 / (options.tolerance * Math.min(4, Math.max(1, noise / 2)))
  progress(15)
  const distance = new Uint8Array(n), rowMax = new Uint8Array(n), alpha = new Uint8Array(n)
  const radius = 4
  for (let y = 0; y < height; y++) {
    const row = y * width
    for (let x = 0; x < width; x++) {
      const i = (row + x) * 4
      if (pixels[i + 3]) distance[row + x] = Math.round(rms(
        pixels[i]! - at(r, x, y), pixels[i + 1]! - at(g, x, y), pixels[i + 2]! - at(b, x, y)))
    }
    // Separable 9 × 9 local contrast envelope.
    for (let x = 0; x < width; x++) {
      let peak = 0
      for (let k = Math.max(0, x - radius); k <= Math.min(width - 1, x + radius); k++)
        peak = Math.max(peak, distance[row + k]!)
      rowMax[row + x] = peak
    }
  }
  progress(40)
  for (let i = 0; i < n; i++) {
    const d = distance[i]!, bin = Math.min(16, Math.round(d * scale))
    if (bin < 3) continue
    let peak = d
    for (let k = i - radius * width; k <= i + radius * width; k += width)
      if (k >= 0 && k < n) peak = Math.max(peak, rowMax[k]!)
    const a = model.alpha[bin]![Math.round(32 * d / peak)]!
    alpha[i] = a <= 18 ? 0 : a >= 246 ? 255 : a
  }
  progress(60)
  if (!options.enclosed) connect(alpha, distance, width)
  progress(80)
  let output = 0, original = 0
  for (let i = 0; i < n; i++) {
    const j = i * 4, a = alpha[i]!, source = pixels[j + 3]!
    original += source
    const value = options.crisp ? (a >= 128 ? source : 0) : Math.round(source * a / 255)
    output += value
    if (!value) {
      pixels[j] = 0; pixels[j + 1] = 0; pixels[j + 2] = 0; pixels[j + 3] = 0
    }
    else if (a !== 255) {
      // Unmix the estimated backdrop so a soft pixel doesn't pick up a
      // white (or coloured) fringe when composited on another background.
      const x = i % width, y = Math.floor(i / width), amount = (255 - a) / a
      pixels[j] = pixels[j]! + (pixels[j]! - at(r, x, y)) * amount
      pixels[j + 1] = pixels[j + 1]! + (pixels[j + 1]! - at(g, x, y)) * amount
      pixels[j + 2] = pixels[j + 2]! + (pixels[j + 2]! - at(b, x, y)) * amount
      pixels[j + 3] = value
    }
  }
  if (!output) return { error: 'empty' }
  return { pixels, fraction: output / original, uneven: noise > 8 }
}
