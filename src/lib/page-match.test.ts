import { describe, expect, it } from 'vitest'
import { alignPages, duplicateCandidate, MAX_MATCH_PAGES, type Raster, samePixels, textKey, visualKey } from './page-match'

const textPages = (...pages: string[]) => pages.map(text => ({ text: textKey(text) }))
const signal = new AbortController().signal

// Synthetic scan with marks in different parts of a page, on mostly blank paper.
function scan(left: number, noise = 0): Raster {
  const width = 128, height = 128
  const data = new Uint8ClampedArray(width * height * 4).fill(255)
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const offset = (y * width + x) * 4
      const ink = x >= left && x < left + 28 && y >= 20 && y < 72
      const shade = ink ? 40 + noise : 255 - (x * y % (noise + 1))
      data.fill(shade, offset, offset + 3)
    }
  }
  return { width, height, data }
}
const key = (raster: Raster) => visualKey(raster, { width: 500, height: 500 })

describe('page matching', () => {
  it('finds a deletion and a different insertion even when the counts agree', async () => {
    const original = textPages('A', 'B', 'C', 'D', 'E')
    const revised = textPages('A', 'C', 'D', 'X', 'E')
    expect(await alignPages(original, revised, signal)).toEqual([
      { original: 1, revised: 1 }, { original: 2 }, { original: 3, revised: 2 },
      { original: 4, revised: 3 }, { revised: 4 }, { original: 5, revised: 5 },
    ])
  })

  it('pairs changed and reflowed text by content when there is no exact anchor', async () => {
    const original = textPages('प्रस्तावना\nThis chapter describes the history of movable type. 1')
    const revised = textPages('Index', 'प्रस्तावना This chapter describes the\nhistory of movable type. 2')
    expect(await alignPages(original, revised, signal)).toEqual([{ revised: 1 }, { original: 1, revised: 2 }])
  })

  it('does not manufacture shifts between repeated or unidentified pages', async () => {
    const original = textPages('Same', '', 'old', 'Same')
    const revised = textPages('Same', '', 'new', 'Same', 'Same')
    expect(await alignPages(original, revised, signal)).toEqual([
      { original: 1, revised: 1 }, { original: 2, revised: 2 }, { original: 3, revised: 3 },
      { original: 4, revised: 4 }, { revised: 5 },
    ])
  })

  it('recognises a noisy scan without treating different marks or aspect ratios as duplicates', async () => {
    const left = scan(12), right = scan(80), noisy = scan(12, 3)
    const a = key(left), b = key(right), c = key(noisy)
    expect(duplicateCandidate([a], b)).toBeUndefined()
    expect(duplicateCandidate([a], { ...c, height: 700 })).toBeUndefined()
    expect(duplicateCandidate([a, b], c)).toEqual({ index: 0, verify: false })
    expect(duplicateCandidate([c, b, a], key(left))).toEqual({ index: 2, verify: true })
    expect(samePixels(left, noisy)).toBe(false)
    expect(samePixels(left, scan(12))).toBe(true)
    expect(await alignPages([{ visual: a }], [{ visual: b }, { visual: c }], signal))
      .toEqual([{ revised: 1 }, { original: 1, revised: 2 }])
  })

  it('rejects oversized alignment tables and honours cancellation', async () => {
    await expect(alignPages(Array(MAX_MATCH_PAGES + 1).fill({}), [], signal)).rejects.toThrow(/too many pages/i)
    await expect(alignPages([{}], [{}], AbortSignal.abort())).rejects.toMatchObject({ name: 'CancelledError' })
  })
})
