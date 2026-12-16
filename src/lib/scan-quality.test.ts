import { describe, expect, it } from 'vitest'
import { assessScan, SAMPLE_EDGE } from './scan-quality'
import { grayToRgba, rotateImage, toGrayscale } from './scan-pixels'

const width = 300, height = 360
function page(pixel: (x: number, y: number) => number) {
  const data = new Uint8ClampedArray(width * height)
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) data[y * width + x] = pixel(x, y)
  return grayToRgba(data, width, height)
}
const print = (x: number, y: number) => x >= 28 && x < 274 && y >= 36 && y < 325 && y % 22 < 6 && x % 37 < 28
const clean = page((x, y) => print(x, y) ? 34 : 226)

describe('visual scan advice on small synthetic pages', () => {
  it('keeps ordinary white paper, dark strokes and straight rows out of the warnings', () => {
    for (const image of [clean, page((x, y) => print(x, y) ? 0 : 255)]) {
      expect(assessScan(image)).toEqual({ findings: [], limited: false })
    }
  })

  it('distinguishes spread-out edges from ink with low contrast', () => {
    const gray = toGrayscale(clean)
    const blurred = page((x, y) => {
      if (x < 4 || x >= width - 4 || y < 4 || y >= height - 4) return 226
      let sum = 0
      for (let j = -4; j <= 4; j++) for (let i = -4; i <= 4; i++) sum += gray[(y + j) * width + x + i]!
      return sum / 81
    })
    expect(assessScan(blurred).findings).toEqual([{ kind: 'blur' }])
    expect(assessScan(page((x, y) => print(x, y) ? 158 : 226)).findings).toEqual([])
  })

  it('flags low light and a local blown highlight, not uniform white margins', () => {
    expect(assessScan(page((x, y) => print(x, y) ? 16 : 78)).findings).toEqual([{ kind: 'dark' }])
    const bright = page((x, y) => Math.hypot(x - 244, y - 64) < 50 ? 255 : print(x, y) ? 34 : 226)
    expect(assessScan(bright).findings).toContainEqual({ kind: 'glare', zone: 2 })
    expect(assessScan(page((x, y) => print(x, y) ? 229 : 255)).findings).toContainEqual({ kind: 'glare' })
  })

  it.each([-7, 4])('finds tilted lines at %i° without reporting the white rotation margin as glare', angle => {
    const tilted = assessScan(rotateImage(clean, angle))
    expect(tilted.findings).toEqual([{ kind: 'tilt' }])
  })

  it('points to the actual side of a close crop, but ignores a solid dark surround', () => {
    const clipped = page((x, y) => print(x + 40, y) ? 34 : 226)
    expect(assessScan(clipped).findings).toContainEqual(expect.objectContaining({ kind: 'edge', side: 'Left edge' }))
    const desk = page((x, y) => x < 20 || y < 20 || x >= 280 || y >= 340 || print(x, y) ? 25 : 226)
    expect(assessScan(desk).findings.map(f => f.kind)).not.toContain('edge')
  })

  it('admits uncertainty for a mostly blank form, fine handwriting, a blank sheet and a tiny preview', () => {
    const form = page((x, y) => x > 25 && x < 260 && y === 295 ? 20 : 255)
    const notes = page((x, y) => x > 40 && x < 265 && Math.abs(y - 93 - 7 * Math.sin(x / 3)) < 0.6 ? 60 : 250)
    for (const image of [form, notes, page(() => 255), grayToRgba(new Uint8ClampedArray(100).fill(225), 10, 10)]) {
      expect(assessScan(image)).toEqual({ findings: [], limited: true })
    }
  })

  it('refuses unbounded, malformed or mismatched inputs before analysing them', () => {
    for (const side of [0, NaN, -1, 0.5, SAMPLE_EDGE + 1, width + 1]) {
      expect(() => assessScan({ ...clean, width: side })).toThrow()
    }
  })
})
