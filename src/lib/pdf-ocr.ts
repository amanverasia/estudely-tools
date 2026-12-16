import {
  TextRenderingMode, beginText, endText, popGraphicsState, pushGraphicsState, setCharacterSqueeze,
  setFontAndSize, setTextMatrix, setTextRenderingMode, showText, type PDFName, type PDFOperator, type PDFPage,
} from 'pdf-lib'
import { loadPdf, preparePageForDrawing } from './pdf-ops'
import { effectiveBox, toUserSpace, visualSize, type Box } from './geometry'
import { ValidationError } from './errors'
import { ocrFont } from './pdf-ocr-font'

// Writes recognised text as an invisible layer (text render mode 3) over each
// page, so the page looks exactly the same but its words can be searched,
// selected and copied. The page's own content streams are not changed: the
// layer is a new content stream appended after them (pdf-lib wraps the
// originals in q/Q so their graphics state cannot leak into the layer).
//
// Coordinates come from the recognised image: pixels, origin top-left, of the
// page *as displayed* (pdf.js renders the CropBox after /Rotate), so the page's
// visible box and rotation are enough to map them back to user space.

/** One recognised word, in image pixels. */
export interface OcrWord { text: string; x0: number; x1: number }
/** One line of words; `top` and `baseline` are image y coordinates (pixels from the top). */
export interface OcrLine { top: number; baseline: number; words: OcrWord[] }
/** The recognised text of one page and the size of the image it was read from. */
export interface OcrPage { index: number; imageWidth: number; imageHeight: number; lines: OcrLine[] }

const MIN_SIZE = 1
const FONT_KEY = 'FOcr'

/** Expand Latin print ligatures for search, but preserve the actual Unicode
 * spelling of recognised and corrected words, including combining marks. */
export function encodableText(text: string): string {
  return text.replace(/[\ufb00-\ufb06]/g, c => c.normalize('NFKC'))
    .replace(/\s+/g, ' ').replace(/[\p{Cc}\p{Cs}]/gu, '').trim()
}

const visibleBox = (page: PDFPage): Box => effectiveBox(page.getCropBox(), page.getMediaBox())

function lineOperators(font: ReturnType<typeof ocrFont>, key: PDFName, line: OcrLine, sx: number, sy: number, vh: number, box: Box, rot: number): PDFOperator[] {
  const words = line.words
    .map(w => ({ text: encodableText(w.text), x0: Math.min(w.x0, w.x1), x1: Math.max(w.x0, w.x1) }))
    .filter(w => w.text && Number.isFinite(w.x0 + w.x1))
  if (!words.length || !Number.isFinite(line.top + line.baseline)) return []
  // GlyphLessFont's cap height is exactly one em.
  const size = Math.max(MIN_SIZE, (line.baseline - line.top) * sy)
  const a = (rot * Math.PI) / 180
  const cos = Math.round(Math.cos(a)), sin = Math.round(Math.sin(a))
  const ops: PDFOperator[] = [setFontAndSize(key, size)]
  for (const [i, w] of words.entries()) {
    const next = words[i + 1]
    // A trailing space keeps words apart when the text is extracted; its width
    // is stretched to the next word so selection follows the picture.
    const text = next ? `${w.text} ` : w.text
    const target = ((next && next.x0 > w.x0 ? next.x0 : w.x1) - w.x0) * sx
    if (!(target > 0)) continue
    const { encoded, em } = font.encode(text)
    const natural = Math.max(0.5, em) * size
    const squeeze = Math.min(1000, Math.max(1, (100 * target) / natural))
    const [x, y] = toUserSpace(box, rot, w.x0 * sx, vh - line.baseline * sy)
    ops.push(setCharacterSqueeze(squeeze), setTextMatrix(cos, sin, -sin, cos, x, y), showText(encoded))
  }
  return ops.length > 1 ? ops : []
}

/** Adds an invisible text layer to the listed pages. Pages not listed are left alone. */
export async function addTextLayer(input: Uint8Array, pages: OcrPage[]): Promise<Uint8Array> {
  const doc = await loadPdf(input)
  const all = doc.getPages()
  let font: ReturnType<typeof ocrFont> | undefined
  for (const p of pages) {
    const page = all[p.index]
    if (!page) throw new ValidationError('The recognised text does not match the pages of this PDF.')
    if (!(p.imageWidth > 0 && p.imageHeight > 0)) continue
    const box = visibleBox(page)
    const rot = page.getRotation().angle
    const [vw, vh] = visualSize(box, rot)
    const sx = vw / p.imageWidth, sy = vh / p.imageHeight
    // Touch the page only when there is something to write (getting a resource
    // key makes pdf-lib normalise the page, which wraps its content in q/Q).
    if (!p.lines.some(l => l.words.some(w => encodableText(w.text)))) continue
    font ??= ocrFont(doc.context)
    preparePageForDrawing(page)
    const key = page.node.newFontDictionaryKey(FONT_KEY)
    const body = p.lines.flatMap(l => lineOperators(font!, key, l, sx, sy, vh, box, rot))
    if (!body.length) continue
    page.node.setFontDictionary(key, font.ref)
    page.pushOperators(pushGraphicsState(), beginText(), setTextRenderingMode(TextRenderingMode.Invisible), ...body, endText(), popGraphicsState())
  }
  font?.embed()
  return doc.save({ useObjectStreams: true })
}
