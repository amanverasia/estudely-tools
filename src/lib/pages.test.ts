import { describe, expect, it } from 'vitest'
import { chunks, complement, formatRange, parsePageList, splitAfter } from './pages'
import { ValidationError } from './errors'

describe('parsePageList', () => {
  it('parses singles, ranges and open ranges into 0-based indices in given order', () => {
    expect(parsePageList('1-3, 5', 10)).toEqual([0, 1, 2, 4])
    expect(parsePageList('8-', 10)).toEqual([7, 8, 9])
    expect(parsePageList('5-3', 10)).toEqual([4, 3, 2])
    expect(parsePageList(' 2 ,  1 ', 10)).toEqual([1, 0])
  })
  it('reads digits from other scripts as 0-9', () => {
    expect(parsePageList('१-३, ५', 10)).toEqual([0, 1, 2, 4]) // Devanagari
    expect(parsePageList('٢, ١٠', 10)).toEqual([1, 9]) // Arabic-Indic
    expect(parsePageList('๓', 10)).toEqual([2]) // Thai
  })
  // Five consecutive mathematical sets, plus the two Myanmar sets added in Unicode 16.
  const zeros = ['𝟎', '𝟘', '𝟢', '𝟬', '𝟶', '\u{116D0}', '\u{116DA}']
  it.each(zeros.filter(d => /\p{Nd}/u.test(d)))('reads the adjacent digit set starting at %s', zero => {
    const one = String.fromCodePoint(zero.codePointAt(0)! + 1)
    const three = String.fromCodePoint(zero.codePointAt(0)! + 3)
    expect(() => parsePageList(zero, 10)).toThrow(/page 0/i)
    expect(parsePageList(one, 10)).toEqual([0])
    expect(parsePageList(one + zero, 10)).toEqual([9])
    expect(parsePageList(`${one}–${three}`, 10)).toEqual([0, 1, 2])
  })
  it('accepts "all" and an en dash', () => {
    expect(parsePageList('all', 3)).toEqual([0, 1, 2])
    expect(parsePageList('1–2', 3)).toEqual([0, 1])
  })
  it('drops duplicates, keeping the first occurrence', () => {
    expect(parsePageList('1-3,2,1', 5)).toEqual([0, 1, 2])
  })
  it('rejects empty, zero, out-of-range and junk with a user-facing message', () => {
    expect(() => parsePageList('', 5)).toThrow(ValidationError)
    expect(() => parsePageList('0', 5)).toThrow(/page 0/i)
    expect(() => parsePageList('7', 5)).toThrow(/only has 5 pages/)
    expect(() => parsePageList('1-x', 5)).toThrow(ValidationError)
    expect(() => parsePageList('1,,2', 5)).toThrow(ValidationError)
  })
})

describe('complement / chunks / splitAfter / formatRange', () => {
  it('complement returns the remaining pages in document order', () => {
    expect(complement([4, 0], 6)).toEqual([1, 2, 3, 5])
  })
  it('chunks splits every N pages, last chunk shorter', () => {
    expect(chunks(2, 5)).toEqual([[0, 1], [2, 3], [4]])
    expect(() => chunks(0, 5)).toThrow(ValidationError)
  })
  it('splitAfter cuts after the given 1-based pages', () => {
    expect(splitAfter([2, 4], 6)).toEqual([[0, 1], [2, 3], [4, 5]])
    expect(splitAfter([6], 6)).toEqual([[0, 1, 2, 3, 4, 5]])
    expect(() => splitAfter([9], 6)).toThrow(ValidationError)
  })
  it('formatRange renders 1-based compact ranges for file names', () => {
    expect(formatRange([0, 1, 2, 4])).toBe('1-3_5')
    expect(formatRange([3])).toBe('4')
    expect(formatRange(parsePageList('100-1', 100))).toBe('100-1')
    expect(formatRange([7, 6, 5, 0, 1, 3])).toBe('8-6_1-2_4')
  })
})
