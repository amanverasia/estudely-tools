import { describe, expect, it } from 'vitest'
import { MAX_DIM, MAX_PIXELS, glyphsToCheck, isMissingGlyph, planCanvas, shrinkFactor, toSingleLine } from './stamp-image'

describe('toSingleLine', () => {
  it('turns newlines, tabs and runs of spaces into single spaces and trims', () => {
    expect(toSingleLine('  गोपनीय\n\tदस्तावेज़ \r\n x ')).toBe('गोपनीय दस्तावेज़ x')
    expect(toSingleLine(' \n ')).toBe('')
  })
})

describe('shrinkFactor', () => {
  it('is 1 when the canvas fits', () => {
    expect(shrinkFactor(1000, 300)).toBe(1)
    expect(shrinkFactor(0, 0)).toBe(1)
  })
  it('caps total pixels', () => {
    const k = shrinkFactor(4000, 4000)
    expect(k).toBeLessThan(1)
    expect(Math.ceil(4000 * k) * Math.ceil(4000 * k)).toBeLessThanOrEqual(MAX_PIXELS * 1.001)
  })
  it('caps one long dimension', () => {
    const k = shrinkFactor(40_000, 100)
    expect(40_000 * k).toBeLessThanOrEqual(MAX_DIM)
  })
})

describe('planCanvas', () => {
  it('pads all sides and puts the origin inside the padding', () => {
    const p = planCanvas({ left: 3, right: 100, ascent: 40, descent: 10 }, 50)
    const pad = Math.ceil(50 * 0.12) + 2
    expect(p.x).toBe(pad + 3)
    expect(p.y).toBe(pad + 40)
    expect(p.width).toBe(Math.ceil(103 + 2 * pad))
    expect(p.height).toBe(Math.ceil(50 + 2 * pad))
  })
  it('never returns an empty canvas', () => {
    const p = planCanvas({ left: 0, right: 0, ascent: 0, descent: 0 }, 0)
    expect(p.width).toBeGreaterThanOrEqual(1)
    expect(p.height).toBeGreaterThanOrEqual(1)
  })
})

describe('glyphsToCheck', () => {
  it('keeps distinct non-Latin characters and skips Latin, spaces, joiners and combining marks', () => {
    expect(glyphsToCheck('Page १२ ११')).toEqual(['१', '२'])
    expect(glyphsToCheck('ab 12\u200d\u0301 ')).toEqual([])
    expect(glyphsToCheck('机机密')).toEqual(['机', '密'])
  })
})

describe('isMissingGlyph', () => {
  const box = [255, 255, 0, 255, 255, 0]
  it('is missing when nothing is drawn', () => expect(isMissingGlyph([0, 0, 0], box.slice(0, 3))).toBe(true))
  it('is missing when it looks exactly like the unassigned-code-point box', () => expect(isMissingGlyph(box, box.slice())).toBe(true))
  it('is present when it differs from that box', () => expect(isMissingGlyph([255, 0, 0, 255, 0, 255], box)).toBe(false))
})
