import { describe, expect, it } from 'vitest'
import { completedYears } from './applications'
import { contain, cover, pixels, size, sizeReport, targetJpeg } from './pixels'

describe('photo and application requirements', () => {
  it('frames an exact aspect ratio at either edge and fits signatures without stretching', () => {
    const src = { width: 1200, height: 800 }
    expect(cover(src, 1, 100, 50)).toEqual({ x: 400, y: 0, width: 800, height: 800 })
    expect(cover(src, 1, 0, 50, 200)).toEqual({ x: 0, y: 200, width: 400, height: 400 })
    expect(contain(src, { width: 300, height: 100 })).toEqual({ x: 75, y: 0, width: 150, height: 100 })
    expect([pixels(35), pixels(45)]).toEqual([413, 531])
    expect(() => size(8000, 8000)).toThrow(/megapixels/)
  })
  it('checks bytes before rounding and does not pretend an unattainable size fits', async () => {
    const signal = new AbortController().signal
    const canvas = {
      toBlob(cb: (b: Blob) => void, type: string, q: number) {
        cb(new Blob([new Uint8Array(1500 + Math.round(q * 1000))], { type }))
      },
    } as unknown as HTMLCanvasElement
    const fitted = await targetJpeg(canvas, 2, signal)
    expect(fitted.size).toBe(2040)
    expect(sizeReport(2049, 1, 2)).toMatch(/Above maximum/)
    expect(sizeReport(2048, 2, 2)).toMatch(/Within range/)
    const miss = await targetJpeg(canvas, 1, signal)
    expect(sizeReport(miss.size, 0, 1)).toMatch(/Above maximum/)
    expect(sizeReport(miss.size, 2, 3)).toMatch(/Below minimum/)
  })
  it('uses completed birthdays on the chosen cutoff without a timezone conversion', () => {
    expect(completedYears('2008-02-29', '2026-02-28')).toBe(17)
    expect(completedYears('2008-02-29', '2026-03-01')).toBe(18)
    expect(completedYears('2008-12-15', '2026-12-15')).toBe(18)
    expect(() => completedYears('2008-12-15', '2007-01-01')).toThrow(/birth/)
  })
})
