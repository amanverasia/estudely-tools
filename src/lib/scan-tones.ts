import type { RgbaImage } from './scan-pixels'

export interface ScanAdjustments {
  brightness?: number // -100 … 100
  contrast?: number // -100 … 100
  shadowRemoval?: number // 0 … 100
}

const bounded = (v = 0, min = -100) => Number.isFinite(v) ? Math.min(100, Math.max(min, v)) : 0

export function scanAdjustments(o: ScanAdjustments) {
  return { brightness: bounded(o.brightness), contrast: bounded(o.contrast), shadowRemoval: bounded(o.shadowRemoval, 0) }
}

// Apply manual changes *after* automatic levels; stretching again would
// largely cancel out a change in brightness or contrast.
export function toneCurve(black: number, white: number, brightness = 0, contrast = 0) {
  const lut = new Uint8ClampedArray(256)
  const gain = 1 + contrast / (contrast < 0 ? 100 : 50)
  for (let i = 0; i < 256; i++) {
    const v = Math.min(255, Math.max(0, (i - black) * 255 / Math.max(1, white - black)))
    lut[i] = (v - 127.5) * gain + 127.5 + brightness * 1.275
  }
  return lut
}

/**
 * Estimate paper brightness, not the average of paper and ink. A high
 * percentile is less sensitive than the maximum to glare and bright dust.
 * Use a small grid instead of a full-page blur or integral image, and
 * interpolate between tile centres so the correction has no tile seams.
 */
export function removeShadows(img: RgbaImage, amount: number): RgbaImage {
  const { width, height, data } = img
  const tile = Math.max(8, Math.max(width, height) / 32)
  const cols = Math.max(1, Math.round(width / tile)), rows = Math.max(1, Math.round(height / tile))
  const paper = new Float32Array(cols * rows)
  const hist = new Uint32Array(256)
  for (let j = 0; j < rows; j++) {
    const top = Math.floor(j * height / rows), bottom = Math.floor((j + 1) * height / rows)
    for (let i = 0; i < cols; i++) {
      const left = Math.floor(i * width / cols), right = Math.floor((i + 1) * width / cols)
      hist.fill(0)
      for (let y = top; y < bottom; y++) {
        let p = (y * width + left) * 4
        for (let x = left; x < right; x++, p += 4) {
          const luma = (77 * data[p]! + 150 * data[p + 1]! + 29 * data[p + 2]! + 128) >> 8
          hist[luma]!++
        }
      }
      let remaining = (bottom - top) * (right - left) * 0.85, value = 0
      while (remaining > hist[value]!) { remaining -= hist[value]!; value++ }
      paper[j * cols + i] = value
    }
  }
  // Don't bleach an evenly lit photo or amplify noise in near-black areas.
  const target = paper.slice().sort()[Math.floor(paper.length * 0.95)]!
  const out = new Uint8ClampedArray(data.length)
  for (let y = 0, p = 0; y < height; y++) {
    const gy = Math.max(0, (y + 0.5) * rows / height - 0.5)
    const top = Math.floor(gy) * cols, bottom = Math.min(rows - 1, Math.floor(gy) + 1) * cols
    const dy = gy - Math.floor(gy)
    for (let x = 0; x < width; x++, p += 4) {
      const gx = Math.max(0, (x + 0.5) * cols / width - 0.5)
      const left = Math.floor(gx), right = Math.min(cols - 1, left + 1), dx = gx - left
      const a = paper[top + left]! * (1 - dx) + paper[top + right]! * dx
      const b = paper[bottom + left]! * (1 - dx) + paper[bottom + right]! * dx
      const local = a * (1 - dy) + b * dy
      const gain = 1 + Math.max(0, Math.min(1.5, target / Math.max(64, local) - 1)) * amount / 100
      out[p] = data[p]! * gain
      out[p + 1] = data[p + 1]! * gain
      out[p + 2] = data[p + 2]! * gain
      out[p + 3] = data[p + 3]!
    }
  }
  return { width, height, data: out }
}
