import { ValidationError } from './errors'
import { MAX_PIXELS } from './fit-scale'
import { removeShadows, scanAdjustments, toneCurve, type ScanAdjustments } from './scan-tones'

// Pure pixel operations for the scan tools (Deskew, Photo to scan).
// Everything works on plain arrays so it is tested in
// Node; the browser glue that turns a Blob into these arrays (and back) lives
// in scan-image.ts. Angles are degrees clockwise as seen on screen (y down):
// a text line that slopes down to the right has a positive tilt.

export interface RgbaImage { width: number; height: number; data: Uint8ClampedArray }
export interface Pt { x: number; y: number }
export type ScanLook = 'colour' | 'grey' | 'bw'

const clamp255 = (v: number) => Math.min(255, Math.max(0, v))

/** ITU-R 601 luma of an RGBA image, one byte per pixel. */
export function toGrayscale(img: RgbaImage): Uint8ClampedArray {
  const { data, width, height } = img
  const out = new Uint8ClampedArray(width * height)
  for (let i = 0, p = 0; i < out.length; i++, p += 4) {
    out[i] = 0.299 * data[p]! + 0.587 * data[p + 1]! + 0.114 * data[p + 2]!
  }
  return out
}

/** Otsu's threshold: the split that best separates ink from paper. */
export function otsuThreshold(gray: Uint8ClampedArray): number {
  const hist = new Float64Array(256)
  for (const v of gray) hist[v]!++
  const total = gray.length
  if (!total) return 128
  let sum = 0
  for (let i = 0; i < 256; i++) sum += i * hist[i]!
  let sumB = 0, wB = 0, best = -1, at = 128
  for (let i = 0; i < 256; i++) {
    wB += hist[i]!
    if (!wB) continue
    const wF = total - wB
    if (!wF) break
    sumB += i * hist[i]!
    const mB = sumB / wB, mF = (sum - sumB) / wF
    const between = wB * wF * (mB - mF) * (mB - mF)
    if (between > best) { best = between; at = i }
  }
  // Callers treat "< threshold" as the dark class, so the split point is at+1
  // (with only 0 and 255 present, at stays 0 and 0 must still count as ink).
  return at + 1
}

// ---------------------------------------------------------------------------
// Skew estimation (projection profile)
// ---------------------------------------------------------------------------

export interface TiltResult { tiltDeg: number; score: number; baseScore: number }

/**
 * Finds the angle the content is tilted from horizontal, by rotating the ink
 * pixels by candidate corrections and scoring how tightly they pack into
 * rows (sum of squared row counts). `quarters` also tries ±90°, for scans
 * that are sideways; upside-down cannot be told from projection alone.
 * Coarse-to-fine, on a subsample, so a 300 dpi page still answers quickly.
 */
export function estimateTilt(gray: Uint8ClampedArray, width: number, height: number, o: { maxTiltDeg: number; quarters?: boolean }): TiltResult {
  const zero: TiltResult = { tiltDeg: 0, score: 0, baseScore: 0 }
  if (!width || !height || gray.length < width * height) return zero
  let lo = 255, hi = 0
  for (const v of gray) { if (v < lo) lo = v; if (v > hi) hi = v }
  if (hi - lo < 16) return zero // blank or flat: nothing to measure
  const t = otsuThreshold(gray)
  const stepPx = Math.max(1, Math.floor(Math.sqrt((width * height) / 250_000)))
  const xs: number[] = [], ys: number[] = []
  const cx = (width - 1) / 2, cy = (height - 1) / 2
  for (let y = 0; y < height; y += stepPx) {
    for (let x = 0; x < width; x += stepPx) {
      if (gray[y * width + x]! < t) { xs.push(x - cx); ys.push(y - cy) }
    }
  }
  if (xs.length < 80) return zero
  const thin = Math.max(1, Math.ceil(xs.length / 50_000))
  const PX = thin > 1 ? xs.filter((_, i) => i % thin === 0) : xs
  const PY = thin > 1 ? ys.filter((_, i) => i % thin === 0) : ys
  const n = PX.length
  // Project in units of the sampling grid. Counting full-resolution rows on a
  // subsampled scan artificially rewards 0° (all the other rows are empty).
  const offset = Math.ceil(Math.hypot(width, height) / (2 * stepPx)) + 1
  const rows = new Uint32Array(2 * offset + 1)
  const scoreAt = (degCW: number) => {
    // Rotate points by -degCW (the correction) and pack them into rows.
    const a = (-degCW * Math.PI) / 180
    const cos = Math.cos(a) / stepPx, sin = Math.sin(a) / stepPx
    rows.fill(0)
    let s = 0
    for (let i = 0; i < n; i++) {
      const y = PX[i]! * sin + PY[i]! * cos
      const key = Math.round(y) + offset
      // Increment the sum of squares by (c+1)^2 - c^2.
      s += 2 * rows[key]!++ + 1
    }
    return s
  }
  const maxTilt = Math.min(45, Math.max(0, o.maxTiltDeg))
  // Projection cannot distinguish a half turn; one sideways trial is enough.
  const bases = o.quarters ? [0, 90] : [0]
  const coarse = maxTilt > 20 ? 2 : 1
  const baseScore = scoreAt(0)
  let bestDeg = 0, bestScore = baseScore, bestBase = 0
  for (const base of bases) {
    for (let d = -Math.floor(maxTilt / coarse) * coarse; d <= maxTilt; d += coarse) {
      const s = scoreAt(base + d)
      if (s > bestScore) { bestScore = s; bestDeg = base + d; bestBase = base }
    }
  }
  const end = Math.min(bestDeg + coarse, bestBase + maxTilt)
  for (let d = Math.max(bestDeg - coarse, bestBase - maxTilt); d <= end; d += 0.25) {
    const s = scoreAt(d)
    if (s > bestScore) { bestScore = s; bestDeg = d }
  }
  return { tiltDeg: bestDeg, score: bestScore, baseScore }
}

// ---------------------------------------------------------------------------
// Rotation and perspective warp (inverse mapping, bilinear)
// ---------------------------------------------------------------------------

// No per-pixel arrays: a single phone photo can need millions of samples.
function sampleBilinear(img: RgbaImage, x: number, y: number, out: Uint8ClampedArray, p: number) {
  const { width: w, height: h, data } = img
  if (!(x > -1 && y > -1 && x < w && y < h)) {
    out.fill(255, p, p + 4)
    return
  }
  const x0 = Math.floor(x), y0 = Math.floor(y)
  const fx = x - x0, fy = y - y0
  const top = (y0 * w + x0) * 4, bottom = top + w * 4
  const tl = x0 >= 0 && y0 >= 0, tr = x0 + 1 < w && y0 >= 0
  const bl = x0 >= 0 && y0 + 1 < h, br = x0 + 1 < w && y0 + 1 < h
  for (let c = 0; c < 4; c++) {
    const a = (tl ? data[top + c]! : 255) * (1 - fx) + (tr ? data[top + 4 + c]! : 255) * fx
    const b = (bl ? data[bottom + c]! : 255) * (1 - fx) + (br ? data[bottom + 4 + c]! : 255) * fx
    out[p + c] = a * (1 - fy) + b * fy
  }
}

/** Expand to avoid clipping; reduce the sampling rate if the expanded page
 * would exceed the canvas limit. The caller adjusts the output dpi by scale. */
export function rotateImage(img: RgbaImage, degCW: number, cap = MAX_PIXELS): RgbaImage & { scale: number } {
  const { width: w, height: h } = img
  const a = (degCW * Math.PI) / 180
  const cos = Math.cos(a), sin = Math.sin(a)
  const cx = (w - 1) / 2, cy = (h - 1) / 2
  let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity
  for (const [px, py] of [[0, 0], [w - 1, 0], [0, h - 1], [w - 1, h - 1]] as const) {
    const rx = px! - cx, ry = py! - cy
    const X = rx * cos - ry * sin, Y = rx * sin + ry * cos
    minX = Math.min(minX, X); maxX = Math.max(maxX, X); minY = Math.min(minY, Y); maxY = Math.max(maxY, Y)
  }
  const fullW = Math.round(maxX - minX) + 1, fullH = Math.round(maxY - minY) + 1
  const scale = Math.min(1, Math.sqrt(cap / (fullW * fullH)), 16384 / Math.max(fullW, fullH))
  const outW = Math.max(1, Math.floor(fullW * scale))
  const outH = Math.max(1, Math.floor(fullH * scale))
  const data = new Uint8ClampedArray(outW * outH * 4)
  for (let j = 0; j < outH; j++) {
    for (let i = 0; i < outW; i++) {
      // Destination (un-rotated about the true centre) -> source, by -degCW.
      const qx = i / scale + minX, qy = j / scale + minY
      const sx = qx * cos + qy * sin + cx
      const sy = -qx * sin + qy * cos + cy
      sampleBilinear(img, sx, sy, data, (j * outW + i) * 4)
    }
  }
  return { width: outW, height: outH, data, scale }
}

/** Solves an n×n linear system by Gaussian elimination with partial pivoting. */
function solveLinear(A: number[][], b: number[]): number[] | null {
  const n = b.length
  const M = A.map((row, i) => [...row, b[i]!])
  for (let col = 0; col < n; col++) {
    let piv = col
    for (let r = col + 1; r < n; r++) if (Math.abs(M[r]![col]!) > Math.abs(M[piv]![col]!)) piv = r
    if (Math.abs(M[piv]![col]!) < 1e-12) return null
    if (piv !== col) [M[col], M[piv]] = [M[piv]!, M[col]!]
    for (let r = col + 1; r < n; r++) {
      const f = M[r]![col]! / M[col]![col]!
      for (let c = col; c <= n; c++) M[r]![c]! -= f * M[col]![c]!
    }
  }
  const x = new Array<number>(n).fill(0)
  for (let r = n - 1; r >= 0; r--) {
    let s = M[r]![n]!
    for (let c = r + 1; c < n; c++) s -= M[r]![c]! * x[c]!
    x[r] = s / M[r]![r]!
  }
  return x
}

/**
 * Warps the quadrilateral `quad` (TL, TR, BR, BL in source pixels) onto a
 * rectangle of outW×outH. Each output pixel is mapped back through the
 * homography and bilinearly sampled; outside the source stays white.
 */
export function warpPerspective(img: RgbaImage, quad: Pt[], outW: number, outH: number): RgbaImage {
  if (quad.length !== 4 || !Number.isInteger(outW) || !Number.isInteger(outH) ||
    outW < 2 || outH < 2 || outW * outH > MAX_PIXELS) throw new ValidationError(BAD_CORNERS)
  const dst: Pt[] = [{ x: 0, y: 0 }, { x: outW - 1, y: 0 }, { x: outW - 1, y: outH - 1 }, { x: 0, y: outH - 1 }]
  const A: number[][] = [], b: number[] = []
  for (let i = 0; i < 4; i++) {
    const { x, y } = dst[i]!, X = quad[i]!.x, Y = quad[i]!.y
    A.push([x, y, 1, 0, 0, 0, -X * x, -X * y]); b.push(X)
    A.push([0, 0, 0, x, y, 1, -Y * x, -Y * y]); b.push(Y)
  }
  const h = solveLinear(A, b)
  if (!h?.every(Number.isFinite)) throw new ValidationError(BAD_CORNERS)
  const data = new Uint8ClampedArray(outW * outH * 4)
  for (let j = 0; j < outH; j++) {
    for (let i = 0; i < outW; i++) {
      const den = h[6]! * i + h[7]! * j + 1
      const sx = (h[0]! * i + h[1]! * j + h[2]!) / den
      const sy = (h[3]! * i + h[4]! * j + h[5]!) / den
      sampleBilinear(img, sx, sy, data, (j * outW + i) * 4)
    }
  }
  return { width: outW, height: outH, data }
}

/** Orders four points as TL, TR, BR, BL. */
export function orderQuad(pts: Pt[]): Pt[] {
  const by = (f: (p: Pt) => number, dir: 1 | -1) => pts.reduce((best, p) => (dir * f(p) > dir * f(best) ? p : best), pts[0]!)
  const tl = by(p => p.x + p.y, -1), br = by(p => p.x + p.y, 1)
  const tr = by(p => p.x - p.y, 1), bl = by(p => p.x - p.y, -1)
  return [tl, tr, br, bl]
}

/** A sensible output size for a warped quad: its average edge lengths. */
export function quadOutputSize(quad: Pt[]): { width: number; height: number } {
  const d = (a: Pt, b: Pt) => Math.hypot(b.x - a.x, b.y - a.y)
  const width = Math.round((d(quad[0]!, quad[1]!) + d(quad[3]!, quad[2]!)) / 2)
  const height = Math.round((d(quad[1]!, quad[2]!) + d(quad[0]!, quad[3]!)) / 2)
  return { width: Math.max(1, width), height: Math.max(1, height) }
}

function polygonArea(pts: Pt[]): number {
  let s = 0
  for (let i = 0; i < pts.length; i++) {
    const a = pts[i]!, b = pts[(i + 1) % pts.length]!
    s += a.x * b.y - b.x * a.y
  }
  return Math.abs(s) / 2
}

const BAD_CORNERS = 'Move the four corners apart, keeping them in order inside the photo.'

/** Fractions of the oriented photo, clockwise from top left. Every turn
 * must be positive: reject bow ties, folds and nearly singular triangles
 * both while dragging a handle and before allocating the worker output. */
export function validScanCorners(pts: Pt[]): boolean {
  if (!Array.isArray(pts) || pts.length !== 4) return false
  for (const p of pts) if (!p || !Number.isFinite(p.x) || !Number.isFinite(p.y) || p.x < 0 || p.y < 0 || p.x > 1 || p.y > 1) return false
  return polygonArea(pts) >= 0.005 && pts.every((a, i) => {
    const b = pts[(i + 1) % 4]!, c = pts[(i + 2) % 4]!
    return Math.hypot(b.x - a.x, b.y - a.y) >= 0.02 &&
      (b.x - a.x) * (c.y - b.y) - (b.y - a.y) * (c.x - b.x) > 0.001
  })
}

/**
 * Looks for a bright sheet of paper on a darker background: thresholds the
 * image (on a downscaled copy), takes the largest bright region, and fits a
 * quadrilateral to its outline. Returns corners (TL, TR, BR, BL) in the
 * original pixel coordinates, or null when no convincing sheet is found —
 * the caller then uses the whole frame.
 */
export function detectDocumentQuad(gray: Uint8ClampedArray, width: number, height: number): Pt[] | null {
  if (width < 8 || height < 8 || gray.length < width * height) return null
  const scale = Math.min(1, 500 / Math.max(width, height))
  const w = Math.round(width * scale), h = Math.round(height * scale)
  if (w < 8 || h < 8) return null
  const small = new Uint8ClampedArray(w * h)
  for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) {
    small[j * w + i] = gray[Math.min(height - 1, Math.round(j / scale)) * width + Math.min(width - 1, Math.round(i / scale))]!
  }
  let lo = 255, hi = 0
  for (const v of small) { if (v < lo) lo = v; if (v > hi) hi = v }
  if (hi - lo < 24) return null
  const t = otsuThreshold(small)
  const bright = (i: number) => small[i]! >= t
  // Largest bright connected component (iterative flood fill).
  const seen = new Uint8Array(w * h)
  let best: number[] = [], bestN = 0
  const stack: number[] = []
  for (let s = 0; s < w * h; s++) {
    if (seen[s] || !bright(s)) continue
    const comp: number[] = []
    stack.length = 0; stack.push(s); seen[s] = 1
    while (stack.length) {
      const cur = stack.pop()!
      comp.push(cur)
      const x = cur % w, y = (cur / w) | 0
      for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]] as const) {
        const nx = x + dx, ny = y + dy
        if (nx < 0 || ny < 0 || nx >= w || ny >= h) continue
        const ni = ny * w + nx
        if (!seen[ni] && bright(ni)) { seen[ni] = 1; stack.push(ni) }
      }
    }
    if (comp.length > bestN) { bestN = comp.length; best = comp }
  }
  const coverage = bestN / (w * h)
  if (coverage < 0.12 || coverage > 0.97) return null
  const inBest = new Uint8Array(w * h)
  for (const i of best) inBest[i] = 1
  const boundary: Pt[] = []
  for (const i of best) {
    const x = i % w, y = (i / w) | 0
    const edge = x === 0 || y === 0 || x === w - 1 || y === h - 1 || !inBest[i - 1] || !inBest[i + 1] || !inBest[i - w] || !inBest[i + w]
    if (edge) boundary.push({ x, y })
  }
  if (boundary.length < 24) return null
  const stride = Math.max(1, Math.ceil(boundary.length / 600))
  const pts = boundary.filter((_, i) => i % stride === 0)
  // Convex hull (monotone chain).
  const sorted = [...pts].sort((a, b) => a.x - b.x || a.y - b.y)
  const cross = (o: Pt, a: Pt, b: Pt) => (a.x - o.x) * (b.y - o.y) - (a.y - o.y) * (b.x - o.x)
  const lower: Pt[] = [], upper: Pt[] = []
  for (const p of sorted) {
    while (lower.length >= 2 && cross(lower[lower.length - 2]!, lower[lower.length - 1]!, p) <= 0) lower.pop()
    lower.push(p)
  }
  for (let i = sorted.length - 1; i >= 0; i--) {
    const p = sorted[i]!
    while (upper.length >= 2 && cross(upper[upper.length - 2]!, upper[upper.length - 1]!, p) <= 0) upper.pop()
    upper.push(p)
  }
  lower.pop(); upper.pop()
  const hull = [...lower, ...upper]
  if (hull.length < 4) return null
  // Shrink the hull to four corners, removing the least salient vertex each time.
  const quad = [...hull]
  while (quad.length > 4) {
    let at = 0, minArea = Infinity
    for (let i = 0; i < quad.length; i++) {
      const area = polygonArea([quad[(i + quad.length - 1) % quad.length]!, quad[i]!, quad[(i + 1) % quad.length]!])
      if (area < minArea) { minArea = area; at = i }
    }
    quad.splice(at, 1)
  }
  const ordered = orderQuad(quad)
  if (new Set(ordered).size < 4) return null
  const area = polygonArea(ordered)
  if (area < 0.1 * w * h || area > 0.995 * w * h) return null
  const minEdge = Math.min(...ordered.map((p, i) => Math.hypot(p.x - ordered[(i + 1) % 4]!.x, p.y - ordered[(i + 1) % 4]!.y)))
  if (minEdge < 0.08 * Math.min(w, h)) return null
  const found = ordered.map(p => ({ x: Math.min(width - 1, p.x / scale), y: Math.min(height - 1, p.y / scale) }))
  return validScanCorners(found.map(p => ({ x: p.x / (width - 1), y: p.y / (height - 1) }))) ? found : null
}

// ---------------------------------------------------------------------------
// Clean-up: levels, specks, sharpening, threshold
// ---------------------------------------------------------------------------

/** Black/white points that stretch the tones so paper comes out white. */
export function autoLevels(gray: Uint8ClampedArray): { black: number; white: number } {
  if (!gray.length) return { black: 0, white: 255 }
  const hist = new Float64Array(256)
  for (const v of gray) hist[v]!++
  const pick = (frac: number) => {
    let acc = 0
    const target = frac * gray.length
    for (let i = 0; i < 256; i++) { acc += hist[i]!; if (acc >= target) return i }
    return 255
  }
  const black = pick(0.01), white = pick(0.995)
  return white - black >= 16 ? { black, white } : { black: 0, white: 255 }
}

export function applyLevels(img: RgbaImage, black: number, white: number, brightness = 0, contrast = 0): RgbaImage {
  const lut = toneCurve(black, white, brightness, contrast)
  const data = new Uint8ClampedArray(img.data)
  for (let p = 0; p < data.length; p += 4) {
    data[p] = lut[data[p]!]!; data[p + 1] = lut[data[p + 1]!]!; data[p + 2] = lut[data[p + 2]!]!
  }
  return { width: img.width, height: img.height, data }
}

/** Whitens isolated dark specks (dust on the scanner) that touch no other ink. */
export function removeSpecks(gray: Uint8ClampedArray, width: number, height: number): Uint8ClampedArray {
  const t = otsuThreshold(gray)
  const out = new Uint8ClampedArray(gray)
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const i = y * width + x
      if (gray[i]! >= t) continue
      let neighbour = false
      for (let dy = -1; dy <= 1 && !neighbour; dy++) for (let dx = -1; dx <= 1; dx++) {
        if (!dx && !dy) continue
        const nx = x + dx, ny = y + dy
        if (nx >= 0 && ny >= 0 && nx < width && ny < height && gray[ny * width + nx]! < t) { neighbour = true; break }
      }
      if (!neighbour) out[i] = 255
    }
  }
  return out
}

/** Mild unsharp masking against a 4-neighbour blur. */
export function sharpenGray(gray: Uint8ClampedArray, width: number, height: number, amount: number): Uint8ClampedArray {
  const out = new Uint8ClampedArray(gray)
  for (let y = 1; y < height - 1; y++) {
    for (let x = 1; x < width - 1; x++) {
      const i = y * width + x, c = gray[i]!
      const blur = (gray[i - 1]! + gray[i + 1]! + gray[i - width]! + gray[i + width]! + 2 * c) / 6
      out[i] = clamp255(c + amount * (c - blur))
    }
  }
  return out
}

/** Hard black-and-white at `at` (Otsu when omitted). */
export function thresholdGray(gray: Uint8ClampedArray, at?: number): Uint8ClampedArray {
  const t = at ?? otsuThreshold(gray)
  const out = new Uint8ClampedArray(gray.length)
  for (let i = 0; i < gray.length; i++) out[i] = gray[i]! < t ? 0 : 255
  return out
}

export function grayToRgba(gray: Uint8ClampedArray, width: number, height: number): RgbaImage {
  const data = new Uint8ClampedArray(width * height * 4)
  for (let i = 0, p = 0; i < gray.length; i++, p += 4) {
    data[p] = gray[i]!; data[p + 1] = gray[i]!; data[p + 2] = gray[i]!; data[p + 3] = 255
  }
  return { width, height, data }
}

// Otsu picks the first equally good split (1 for a pure black/white
// page). Centre it in the empty gap so a small adjustment doesn't turn
// every black pixel white. Measure before adjusting to keep the effect.
function inkSplit(gray: Uint8ClampedArray) {
  const t = otsuThreshold(gray)
  let dark = -1, light = 256
  for (const v of gray) {
    if (v < t) dark = Math.max(dark, v)
    else light = Math.min(light, v)
  }
  return dark < 0 || light > 255 ? 128 : (dark + light) / 2
}

/**
 * The scanner "look" applied to a corrected picture. `cleanup` whitens the
 * paper (auto levels), removes specks and sharpens; without it the picture
 * is only converted to the chosen look.
 */
export function finishScan(img: RgbaImage, look: ScanLook, cleanup: boolean, brightness = 0, contrast = 0): RgbaImage {
  if (look === 'colour') {
    const { black, white } = cleanup ? autoLevels(toGrayscale(img)) : { black: 0, white: 255 }
    return applyLevels(img, black, white, brightness, contrast)
  }
  let gray = toGrayscale(img)
  if (cleanup) gray = removeSpecks(gray, img.width, img.height)
  if (cleanup) {
    const { black, white } = autoLevels(gray)
    const levels = toneCurve(black, white)
    for (let i = 0; i < gray.length; i++) gray[i] = levels[gray[i]!]!
    gray = sharpenGray(gray, img.width, img.height, 0.4)
  }
  const split = look === 'bw' && (brightness || contrast) ? inkSplit(gray) : undefined
  if (brightness || contrast) {
    const lut = toneCurve(0, 255, brightness, contrast)
    for (let i = 0; i < gray.length; i++) gray[i] = lut[gray[i]!]!
  }
  if (look === 'bw') gray = thresholdGray(gray, split)
  return grayToRgba(gray, img.width, img.height)
}

export type ScanOptions = { look: ScanLook; cleanup: boolean } & ScanAdjustments & (
  | { kind: 'photo'; perspective: 'auto' | 'full'; corners?: Pt[] }
  | { kind: 'deskew'; maxTiltDeg: number; quarters: boolean }
)

// The caller transfers a single decoded page to the worker. Cancel can then
// interrupt the expensive per-pixel loops, even in the middle of a page.
export function processScan(image: RgbaImage, options: ScanOptions) {
  const { width: w, height: h } = image
  if (!Number.isInteger(w) || !Number.isInteger(h) || w < 1 || h < 1 || w * h > MAX_PIXELS || image.data.length !== w * h * 4) {
    throw new ValidationError('This picture could not be processed. Try a smaller image.')
  }
  let sheet = image
  let detectedCorners: Pt[] | undefined
  if (options.kind === 'photo') {
    const manual = options.corners
    if (manual && (w < 2 || h < 2 || !validScanCorners(manual))) throw new ValidationError(BAD_CORNERS)
    const quad = manual ? manual.map(p => ({ x: p.x * (w - 1), y: p.y * (h - 1) }))
      : options.perspective === 'auto' ? detectDocumentQuad(toGrayscale(image), w, h) : null
    if (quad) {
      if (!manual) detectedCorners = quad.map(p => ({ x: p.x / (w - 1), y: p.y / (h - 1) }))
      const { width, height } = quadOutputSize(quad)
      // Manual endpoints are pixel centres; including both makes the
      // full-frame rectangle an identity transform, even on tiny photos.
      sheet = warpPerspective(image, quad, manual ? width + 1 : Math.max(2, width), manual ? height + 1 : Math.max(2, height))
    }
  }
  const { brightness, contrast, shadowRemoval } = scanAdjustments(options)
  // Remove uneven lighting before measuring tilt: otherwise the shadow
  // itself can look like a large block of ink. Never second-guess a manual
  // outline or rotate a photo for which no sheet was found.
  if (shadowRemoval) sheet = removeShadows(sheet, shadowRemoval)
  const measure = options.kind === 'deskew' || detectedCorners
  const tiltDeg = measure ? estimateTilt(toGrayscale(sheet), sheet.width, sheet.height,
    options.kind === 'deskew' ? options : { maxTiltDeg: 12 }).tiltDeg : 0
  const turn = Math.abs(tiltDeg) >= (options.kind === 'deskew' ? 0.2 : 0.3)
  const finish = options.look !== 'colour' || options.cleanup || brightness !== 0 || contrast !== 0
  if (options.kind === 'deskew' && !turn && !finish && !shadowRemoval) return null
  const straight = turn ? rotateImage(sheet, -tiltDeg) : { ...sheet, scale: 1 }
  const finished = finish ? finishScan(straight, options.look, options.cleanup, brightness, contrast) : straight
  return { ...finished, tiltDeg: turn ? tiltDeg : 0, scale: straight.scale, detected: !!detectedCorners, detectedCorners }
}
