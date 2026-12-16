import { describe, expect, it } from 'vitest'
import { cleanSignature } from './signature-paper'

type RGB = [number, number, number]
const grey = (v: number): RGB => [v, v, v]

function sheet(width: number, height: number, colour: (x: number, y: number) => RGB) {
  const data = new Uint8ClampedArray(width * height * 4)
  const at = (x: number, y: number) => 4 * (y * width + x)
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++)
    data.set([...colour(x, y), 255], at(x, y))
  return { width, height, data, rgb: (x: number, y: number) => [...data.slice(at(x, y), at(x, y) + 3)] }
}

describe('signature paper correction', () => {
  it('levels a two-axis gradient including a warm cast without bleaching a fine line', () => {
    const image = sheet(300, 100, (x, y) => {
      const shade = 115 + x / 3 + y / 4 - (y === 51 ? 12 : 0)
      return [shade + 9, shade, shade - 7]
    })
    cleanSignature(image, 100)
    for (const x of [5, 63, 133, 240, 295]) {
      for (const y of [8, 48, 54, 90]) expect(Math.min(...image.rgb(x, y))).toBeGreaterThan(249)
      expect(Math.max(...image.rgb(x, 51))).toBeLessThan(246)
    }
  })

  it('retains blue, black and anti-aliased strokes across a hard shadow edge', () => {
    const image = sheet(240, 80, (x, y) => {
      const paper = x < 120 ? 124 : 238
      if (y === 20) return [14, 38, 172]
      if (y === 40) return grey(8)
      if (y === 39) return grey(paper - 28)
      if (y === 38) return grey(paper - 7)
      return grey(paper)
    })
    cleanSignature(image, 100)
    for (const x of [20, 119, 120, 215]) {
      expect(image.rgb(x, 20)).toEqual([14, 38, 172])
      expect(image.rgb(x, 40)).toEqual(grey(8))
      expect(image.rgb(x, 37)).toEqual(grey(255))
      expect(image.rgb(x, 38)[0]).toBeLessThan(251)
      expect(image.rgb(x, 39)[0]).toBeLessThan(image.rgb(x, 38)[0]!)
      expect(image.rgb(x, 39)[0]).toBeGreaterThan(120)
    }
  })

  it('leaves plain white paper and the original fine, pale ink on it alone', () => {
    const image = sheet(80, 42, (x, y) => x === 22 ? [221, 227, 252] : grey(y === 20 ? 242 : 255))
    const original = image.data.slice()
    cleanSignature(image, 100)
    expect(image.data).toEqual(original)
  })

  it('lets the user choose between no change, partial and full correction on dim paper', () => {
    for (const strength of [0, 50, 100]) {
      const image = sheet(90, 30, () => grey(155))
      cleanSignature(image, strength)
      expect(image.rgb(45, 15)).toEqual(grey(155 + strength))
      expect(image.data[3]).toBe(255)
    }
  })

  it('keeps fine ink in the full-size pixels when estimating lighting on a smaller grid', () => {
    const image = sheet(1453, 113, (x, y) => grey(118 + x / 14 - (y === 61 ? 15 : 0)))
    cleanSignature(image, 100)
    for (const x of [30, 233, 510, 877, 1400]) {
      expect(image.rgb(x, 60)[0]).toBeGreaterThan(250)
      expect(image.rgb(x, 61)[0]).toBeLessThan(242)
    }
  })
})
