import type { OcrLine, OcrPage } from './pdf-ocr'

// Pure helpers for the recognised text in the Make searchable tool: turning
// pages of words into plain text (for the .txt download, the copy button and
// the correction dialog), finding matches for the search box, and putting
// corrected text back onto the pages. Kept apart from the tool definition
// (which needs pdf.js and Tesseract) so it is unit-tested in Node.

/** The words of one page as plain text, one line per recognised line. */
export function pageText(lines: OcrLine[]): string {
  return lines.map(l => l.words.map(w => w.text).join(' ')).join('\n')
}

/** All pages as one text, headed `Page N` blocks separated by a blank line. */
export function pagesToText(pages: { index: number; lines: OcrLine[] }[]): string {
  return [...pages]
    .sort((a, b) => a.index - b.index)
    .map(p => `Page ${p.index + 1}\n${pageText(p.lines)}`)
    .join('\n\n')
}

export interface TextMatch { page: number; start: number; end: number }

// A Hindi keyboard may produce either a single letter (क़) or a base letter
// and nukta (क़). Compare canonical spellings only for search; the review,
// clipboard and download must keep the original text and UTF-16 positions.
const searchable = (s: string) => s.toLowerCase().normalize('NFD')

function originalOffsets(text: string): number[] {
  const offsets = [0]
  let original = 0, folded = 0
  for (const c of text) {
    original += c.length
    folded += searchable(c).length
    offsets[folded] = original
  }
  return offsets
}

/** Case-insensitive occurrences of `query` in each page text (page = position in `texts`). */
export function findMatches(texts: string[], query: string): { total: number; matches: TextMatch[] } {
  const q = searchable(query.trim())
  const matches: TextMatch[] = []
  if (!q) return { total: 0, matches }
  texts.forEach((text, page) => {
    const hay = searchable(text)
    const offsets = hay.length === text.length ? undefined : originalOffsets(text)
    for (let at = hay.indexOf(q); at >= 0; at = hay.indexOf(q, at + q.length)) {
      const start = offsets ? offsets[at] : at
      const end = offsets ? offsets[at + q.length] : at + q.length
      // Never split a single character expanded by case folding or NFD.
      if (start !== undefined && end !== undefined) matches.push({ page, start, end })
    }
  })
  return { total: matches.length, matches }
}

const wordsOf = (line: string) => line.split(/\s+/).filter(Boolean)

/** Spreads `words` across [x0, x1] in proportion to their lengths (plus one space each). */
function spread(words: string[], x0: number, x1: number): OcrLine['words'] {
  const weights = words.map(w => w.length + 1)
  const total = weights.reduce((a, b) => a + b, 0) || 1
  let x = x0
  return words.map((text, i) => {
    const w = ((x1 - x0) * weights[i]!) / total
    const word = { text, x0: x, x1: x + w }
    x += w
    return word
  })
}

function median(values: number[]): number {
  if (!values.length) return 0
  const sorted = [...values].sort((a, b) => a - b)
  return sorted[Math.floor(sorted.length / 2)]!
}

/**
 * The corrected page after the person edits its text in the review dialog.
 * A line whose word count is unchanged keeps the original word boxes (the
 * usual typo fix); a rewritten line is spread across the original line's
 * span; brand-new lines continue below the last original line (or are
 * synthesised at the top of a page where nothing was recognised).
 */
export function applyCorrections(page: OcrPage, edited: string): OcrPage {
  const editedLines = edited.split(/\r?\n/).map(wordsOf).filter(w => w.length)
  const orig = page.lines
  const pitches: number[] = []
  for (let i = 1; i < orig.length; i++) pitches.push(orig[i]!.top - orig[i - 1]!.top)
  const heights = orig.map(l => Math.max(1, l.baseline - l.top))
  const pitch = median(pitches) || median(heights) * 1.4 || Math.max(8, page.imageHeight * 0.04)
  const lineHeight = median(heights) || pitch
  const span: [number, number] = orig.length
    ? [orig[0]!.words[0]?.x0 ?? page.imageWidth * 0.05, orig[0]!.words[orig[0]!.words.length - 1]?.x1 ?? page.imageWidth * 0.95]
    : [page.imageWidth * 0.05, page.imageWidth * 0.95]
  const lines: OcrLine[] = editedLines.map((words, i) => {
    const o = orig[i]
    if (o && words.length === o.words.length) {
      return { top: o.top, baseline: o.baseline, words: words.map((text, k) => ({ text, x0: o.words[k]!.x0, x1: o.words[k]!.x1 })) }
    }
    if (o) {
      const x0 = o.words[0]?.x0 ?? span[0], x1 = o.words[o.words.length - 1]?.x1 ?? span[1]
      return { top: o.top, baseline: o.baseline, words: spread(words, x0, x1) }
    }
    const prev = orig.length ? orig[orig.length - 1]! : null
    const step = i - (prev ? orig.length : 0) + (prev ? 1 : 0)
    const top = prev ? prev.top + pitch * step : page.imageHeight * 0.05 + pitch * i
    return { top, baseline: top + lineHeight, words: spread(words, span[0], span[1]) }
  })
  return { index: page.index, imageWidth: page.imageWidth, imageHeight: page.imageHeight, lines }
}
