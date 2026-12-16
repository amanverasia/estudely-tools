import type { RgbaImage } from '../lib/scan-pixels'

// Take a row-wise maximum or minimum, transposing as we go. A second pass
// in the other direction gives a square neighbourhood without a square loop.
function sweep(src: Uint8Array, dst: Uint8Array, width: number, height: number, radius: number, maximum: boolean) {
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const start = 3 * (y * width + Math.max(0, x - radius))
    const end = 3 * (y * width + Math.min(width, x + radius + 1))
    for (let c = 0; c < 3; c++) {
      let v = src[start + c]!
      for (let i = start + c + 3; i < end; i += 3)
        v = maximum ? Math.max(v, src[i]!) : Math.min(v, src[i]!)
      dst[(x * height + y) * 3 + c] = v
    }
  }
}

// Estimate the colour of bare paper by closing narrow dark gaps (pen
// marks) in a small RGB grid. Unlike a blur, the max then min preserves
// broad shadow boundaries. Only the lighting estimate is filtered.
function background({ data, width, height }: RgbaImage) {
  const scale = Math.min(1, 600 / Math.max(width, height))
  const cols = Math.max(1, Math.round(width * scale)), rows = Math.max(1, Math.round(height * scale))
  const paper = new Uint8Array(cols * rows * 3)
  const temp = new Uint8Array(paper.length)
  for (let y = 0, i = 0; y < rows; y++) {
    const row = Math.floor((y + 0.5) * height / rows) * width
    for (let x = 0; x < cols; x++) {
      const p = (row + Math.floor((x + 0.5) * width / cols)) * 4
      paper[i++] = data[p]!; paper[i++] = data[p + 1]!; paper[i++] = data[p + 2]!
    }
  }
  const radius = Math.max(2, Math.min(8, Math.round(Math.min(cols, rows) / 22)))
  for (const maximum of [true, false]) {
    sweep(paper, temp, cols, rows, radius, maximum)
    sweep(temp, paper, rows, cols, radius, maximum)
  }
  return { paper, cols, rows }
}

/** Correct the fitted copy in place. Strength is a percentage. */
export function cleanSignature(image: RgbaImage, strength: number) {
  const amount = Math.min(1, strength / 100)
  if (!(amount > 0)) return
  const { data, width, height } = image
  const { paper, cols, rows } = background(image)
  for (let y = 0, p = 0; y < height; y++) {
    const gy = Math.max(0, (y + 0.5) * rows / height - 0.5)
    const top = Math.floor(gy), bottom = Math.min(rows - 1, top + 1), dy = gy - top
    for (let x = 0; x < width; x++, p += 4) {
      const low = Math.min(data[p]!, data[p + 1]!, data[p + 2]!)
      const high = Math.max(data[p]!, data[p + 1]!, data[p + 2]!)
      // Taper the correction to zero on dark or saturated ink. Keep the
      // proportional contrast of faint strokes instead of thresholding them.
      const mix = amount * Math.min(1, (low - 40) / 60, (120 - (high - low)) / 70)
      if (mix <= 0 || low === 255) continue
      const gx = Math.max(0, (x + 0.5) * cols / width - 0.5)
      const left = Math.floor(gx), right = Math.min(cols - 1, left + 1), dx = gx - left
      for (let c = 0; c < 3; c++) {
        const a = paper[(top * cols + left) * 3 + c]! * (1 - dx) + paper[(top * cols + right) * 3 + c]! * dx
        const b = paper[(bottom * cols + left) * 3 + c]! * (1 - dx) + paper[(bottom * cols + right) * 3 + c]! * dx
        const white = a * (1 - dy) + b * dy
        const v = data[p + c]!
        data[p + c] = v + mix * (Math.min(255, v * 255 / Math.max(1, white)) - v)
      }
    }
  }
}
