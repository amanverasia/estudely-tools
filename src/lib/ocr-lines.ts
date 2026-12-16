import type { OcrLine } from './pdf-ocr'

// Turns tesseract.js's block tree (recognize(..., { blocks: true })) into the
// plain lines the text-layer writer needs. Kept free of tesseract.js so it is
// unit-tested in Node; the shapes below are the subset of its output we read.

interface TBox { x0: number; y0: number; x1: number; y1: number }
export interface TessWord { text: string; bbox: TBox; confidence?: number }
export interface TessLine { bbox: TBox; baseline?: TBox & { has_baseline?: boolean }; words?: TessWord[] }
export interface TessBlock { paragraphs?: { lines?: TessLine[] }[] }

// Words Tesseract itself is this unsure about are mostly noise read from
// pictures or specks; leaving them out keeps junk out of search results.
export const MIN_CONFIDENCE = 20

// Words dropped for low confidence by the last linesFromBlocks call on this list
// (read by countDropped; the caller sums it per run).
export function countDropped(blocks: TessBlock[] | null | undefined): number {
  let n = 0
  for (const b of blocks ?? []) for (const p of b.paragraphs ?? []) for (const l of p.lines ?? []) {
    for (const w of l.words ?? []) if (w.text.trim() && (w.confidence ?? 100) < MIN_CONFIDENCE) n++
  }
  return n
}

export function linesFromBlocks(blocks: TessBlock[] | null | undefined): OcrLine[] {
  const out: OcrLine[] = []
  for (const b of blocks ?? []) for (const p of b.paragraphs ?? []) for (const l of p.lines ?? []) {
    const words = (l.words ?? [])
      .filter(w => w.text.trim() && (w.confidence ?? 100) >= MIN_CONFIDENCE)
      .map(w => ({ text: w.text.trim(), x0: w.bbox.x0, x1: w.bbox.x1 }))
    if (!words.length) continue
    const top = l.bbox.y0
    const h = l.bbox.y1 - l.bbox.y0
    const bl = l.baseline
    let baseline = bl && bl.has_baseline !== false ? (bl.y0 + bl.y1) / 2 : NaN
    // No usable baseline: assume descenders take the bottom fifth of the box.
    if (!(baseline > top) || baseline > l.bbox.y1 + h) baseline = l.bbox.y1 - h * 0.2
    out.push({ top, baseline, words })
  }
  return out
}
