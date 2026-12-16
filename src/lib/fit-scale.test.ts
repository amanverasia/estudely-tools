import { describe, expect, it } from 'vitest'
import { fitScale, reducedDpi, reducedMessage } from './fit-scale'

describe('fitScale', () => {
  it('converts dpi to a pdf.js scale', () => expect(fitScale(595, 842, 144)).toBe(2))
  it('caps total pixels so Safari/iOS canvases do not fail silently', () => {
    const s = fitScale(2384, 3370, 300, 16_777_216) // A0 at 300 dpi
    expect(2384 * s * 3370 * s).toBeLessThanOrEqual(16_777_216)
  })
})

describe('reducedDpi', () => {
  it('is null when the page fits', () => expect(reducedDpi(595, 842, 150)).toBeNull())
  it('is the dpi actually used when the page is capped', () => {
    const d = reducedDpi(2384, 3370, 300) // A0 at 300 dpi
    expect(d).not.toBeNull()
    expect(d!).toBeLessThan(300)
    expect(d!).toBeGreaterThan(100)
  })
})

describe('reducedMessage', () => {
  it('names the page and the dpi actually used', () => {
    expect(reducedMessage(['page 2 (112 dpi)'], 300)).toBe('This page was too large to render at 300 dpi (browsers limit images to about 16.7 megapixels), so it was rendered at a lower resolution: page 2 (112 dpi).')
  })
  it('summarises long lists', () => {
    const m = reducedMessage(Array.from({ length: 12 }, (_, i) => `page ${i + 1} (100 dpi)`), 300)
    expect(m).toMatch(/^12 pages were/)
    expect(m).toMatch(/, and 2 more\.$/)
  })
})
