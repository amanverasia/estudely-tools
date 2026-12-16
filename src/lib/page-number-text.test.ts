import { describe, expect, it } from 'vitest'
import { formatDigits, pageNumberText } from './page-number-text'

describe('formatDigits', () => {
  it('maps every digit into the chosen script', () => {
    expect(formatDigits(1234567890, 'devanagari')).toBe('१२३४५६७८९०')
    expect(formatDigits(10, 'arabic-indic')).toBe('١٠')
    expect(formatDigits(7, 'persian')).toBe('۷')
    expect(formatDigits(25, 'bengali')).toBe('২৫')
    expect(formatDigits(3, 'thai')).toBe('๓')
    expect(formatDigits(42)).toBe('42')
  })
})

describe('pageNumberText', () => {
  it('formats the three layouts', () => {
    expect(pageNumberText(3, 10, { format: 'n' })).toBe('3')
    expect(pageNumberText(3, 10, { format: 'n-of-total' })).toBe('3 of 10')
    expect(pageNumberText(3, 10, { format: 'page-n' })).toBe('Page 3')
  })
  it('uses custom words and non-Latin digits, falling back when blank', () => {
    expect(pageNumberText(3, 10, { format: 'page-n', digits: 'devanagari', pageWord: 'पृष्ठ' })).toBe('पृष्ठ ३')
    expect(pageNumberText(3, 10, { format: 'n-of-total', digits: 'arabic-indic', ofWord: 'من' })).toBe('٣ من ١٠')
    expect(pageNumberText(3, 10, { format: 'page-n', pageWord: '  ' })).toBe('Page 3')
  })
})
