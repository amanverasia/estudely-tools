// Pure text for page numbers: no pdf-lib and no DOM, so the main thread (which
// renders non-Latin text as pictures) and the worker (which stamps it) agree.
export type DigitSet = 'latin' | 'devanagari' | 'arabic-indic' | 'persian' | 'bengali' | 'thai'
export type NumberFormat = 'n' | 'n-of-total' | 'page-n'
export interface NumberLabelOptions { format: NumberFormat; digits?: DigitSet; pageWord?: string; ofWord?: string }

// Unicode code point of each set's zero; the other nine digits follow in order.
export const DIGIT_ZERO: Record<DigitSet, number> = {
  latin: 0x30, devanagari: 0x966, 'arabic-indic': 0x660, persian: 0x6f0, bengali: 0x9e6, thai: 0xe50,
}

export function formatDigits(n: number, set: DigitSet = 'latin'): string {
  const zero = DIGIT_ZERO[set]
  return String(n).replace(/\d/g, d => String.fromCodePoint(zero + Number(d)))
}

const oneLine = (s: string | undefined, fallback: string) => (s ?? '').replace(/\s+/g, ' ').trim() || fallback

export function pageNumberText(n: number, last: number, o: NumberLabelOptions): string {
  const a = formatDigits(n, o.digits)
  if (o.format === 'n') return a
  if (o.format === 'page-n') return `${oneLine(o.pageWord, 'Page')} ${a}`
  return `${a} ${oneLine(o.ofWord, 'of')} ${formatDigits(last, o.digits)}`
}
