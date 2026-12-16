import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { jpegOrientation, swapsAxes, undoOrientation } from './jpeg'

const fx = (n: string) => new Uint8Array(readFileSync(new URL(`../../tests/fixtures/${n}`, import.meta.url)))

describe('jpegOrientation', () => {
  it('reads EXIF orientation 6', () => expect(jpegOrientation(fx('landscape-orient6.jpg'))).toBe(6))
  it('defaults to 1 without EXIF', () => expect(jpegOrientation(fx('landscape-orient1.jpg'))).toBe(1))
  it('defaults to 1 for non-JPEG and truncated input', () => {
    expect(jpegOrientation(fx('landscape.png'))).toBe(1)
    expect(jpegOrientation(fx('landscape-orient6.jpg').slice(0, 30))).toBe(1)
  })
})

describe('undoOrientation', () => {
  // EXIF orientation to where a stored point (x, y) of a W x H picture is shown.
  const W = 40, H = 20
  const forward: Record<number, (x: number, y: number) => [number, number]> = {
    1: (x, y) => [x, y], 2: (x, y) => [W - x, y], 3: (x, y) => [W - x, H - y], 4: (x, y) => [x, H - y],
    5: (x, y) => [y, x], 6: (x, y) => [H - y, x], 7: (x, y) => [H - y, W - x], 8: (x, y) => [y, W - x],
  }
  it('maps every shown point back to its stored place', () => {
    for (let o = 1; o <= 8; o++) {
      const [a, b, c, d, e, f] = undoOrientation(o, W, H)
      for (const [x, y] of [[3, 5], [30, 2], [17, 19]] as const) {
        const [sx, sy] = forward[o]!(x, y)
        expect([a * sx + c * sy + e, b * sx + d * sy + f]).toEqual([x, y])
      }
    }
  })
  it('only the quarter turns swap width and height', () => {
    expect([1, 2, 3, 4, 5, 6, 7, 8].map(swapsAxes)).toEqual([false, false, false, false, true, true, true, true])
  })
})
