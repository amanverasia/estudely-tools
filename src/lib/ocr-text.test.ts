import { describe, expect, it } from 'vitest'
import { applyCorrections, findMatches, pageText, pagesToText } from './ocr-text'
import type { OcrPage } from './pdf-ocr'

const page: OcrPage = {
  index: 0, imageWidth: 1000, imageHeight: 1400,
  lines: [
    { top: 100, baseline: 120, words: [{ text: 'Hello', x0: 100, x1: 200 }, { text: 'world', x0: 220, x1: 340 }] },
    { top: 150, baseline: 170, words: [{ text: 'Second', x0: 100, x1: 260 }] },
  ],
}

describe('ocr-text', () => {
  it('renders pages as headed plain text', () => {
    expect(pageText(page.lines)).toBe('Hello world\nSecond')
    expect(pagesToText([{ ...page, index: 1 }, page])).toBe('Page 1\nHello world\nSecond\n\nPage 2\nHello world\nSecond')
  })

  it('finds matches case-insensitively, per page and position', () => {
    const { total, matches } = findMatches(['Hello hell', 'say HELLO again'], 'hell')
    expect(total).toBe(3)
    expect(matches[0]).toEqual({ page: 0, start: 0, end: 4 })
    expect(matches[2]).toEqual({ page: 1, start: 4, end: 8 })
    expect(findMatches(['nothing'], '  ')).toEqual({ total: 0, matches: [] })
    expect(findMatches(['nothing'], 'zzz').total).toBe(0)
  })

  it('matches both nukta spellings and keeps selections in the unmodified review text', () => {
    const text = 'İ 📚 क़लम क़लम ગુજરાતી'
    const slices = (query: string) => findMatches([text], query).matches.map(m => text.slice(m.start, m.end))
    expect(slices('क़लम')).toEqual(['क़लम', 'क़लम'])
    expect(slices('क़लम')).toEqual(['क़लम', 'क़लम'])
    expect(slices('ગુજરાતી')).toEqual(['ગુજરાતી'])
    expect(slices('📚')).toEqual(['📚'])
  })

  it('a same-word-count correction keeps the original word boxes', () => {
    const out = applyCorrections(page, 'Goodbye world\nSecond line')
    expect(out.lines[0]!.words).toEqual([
      { text: 'Goodbye', x0: 100, x1: 200 },
      { text: 'world', x0: 220, x1: 340 },
    ])
    // Second line gained a word: spread across the original span 100..260.
    expect(out.lines[1]!.words[0]!.x0).toBeCloseTo(100)
    expect(out.lines[1]!.words[1]!.x1).toBeCloseTo(260, 5)
    expect(out.lines[1]!.top).toBe(150)
  })

  it('extra lines continue below the last recognised line', () => {
    const out = applyCorrections(page, 'Hello world\nSecond\nA brand new line')
    expect(out.lines).toHaveLength(3)
    expect(out.lines[2]!.top).toBe(200) // pitch 50 below 150
    expect(out.lines[2]!.words[0]!.x0).toBe(100)
    expect(out.lines[2]!.words[0]!.text).toBe('A')
  })

  it('text typed onto a page where nothing was recognised is placed on the page', () => {
    const empty: OcrPage = { index: 2, imageWidth: 1000, imageHeight: 1400, lines: [] }
    const out = applyCorrections(empty, 'Typed by hand\nsecond line')
    expect(out.lines).toHaveLength(2)
    for (const l of out.lines) {
      expect(l.top).toBeGreaterThanOrEqual(0)
      expect(l.baseline).toBeGreaterThan(l.top)
      expect(l.words[0]!.x0).toBeGreaterThanOrEqual(0)
      expect(l.words[l.words.length - 1]!.x1).toBeLessThanOrEqual(1000)
    }
    expect(out.lines[1]!.top).toBeGreaterThan(out.lines[0]!.top)
  })

  it('clearing the text clears the layer lines', () => {
    expect(applyCorrections(page, '  \n ').lines).toEqual([])
  })
})
