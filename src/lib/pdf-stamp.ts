import { PDFName, PDFNumber, StandardFonts, degrees, rgb, type PDFFont, type PDFPage } from 'pdf-lib'
import { loadPdf } from './pdf-ops'
import { effectiveBox, toUserSpace, visualSize, type Box } from './geometry'
import { UnsupportedTextError, ValidationError } from './errors'
import { STAMP_RGB, type StampColor } from './stamp-colors'
import { isWinAnsiText } from './winansi'
import { pageNumberText, type DigitSet, type NumberFormat } from './page-number-text'

// A pre-rendered picture of the text (see stamp-image.ts). When present it is
// drawn instead of vector text, which is how non-Latin scripts are supported.
export interface TextImage { png: Uint8Array; widthPt: number; heightPt: number }
// pages: 0-based indices to stamp, in page order (default: every page).
export interface WatermarkOptions { text: string; fontSize: number; opacity: number; angle: number; color: StampColor; textImage?: TextImage; pages?: number[] }
export type NumberPosition = 'bottom-center' | 'bottom-left' | 'bottom-right' | 'top-center' | 'top-left' | 'top-right'
// textImages (one per page, same order) replaces vector text for scripts the built-in font cannot draw.
// Equal Uint8Array objects are embedded once and shared.
export interface PageNumberOptions { position: NumberPosition; start: number; format: NumberFormat; fontSize: number; digits?: DigitSet; pageWord?: string; ofWord?: string; textImages?: TextImage[]; pages?: number[] /* numbered pages only; the first gets `start` */; margin?: number /* points from the page edge, default 28 */ }

const COLORS = Object.fromEntries(Object.entries(STAMP_RGB).map(([k, [r, g, b]]) => [k, rgb(r, g, b)])) as Record<StampColor, ReturnType<typeof rgb>>

// Standard 14 fonts only encode WinAnsi. Check up front so the user gets a
// clear message instead of a half-stamped file. (v1 limitation; see TOOLS.md.)
function assertEncodable(font: PDFFont, text: string) {
  try { font.encodeText(text) } catch {
    throw new UnsupportedTextError('This text uses characters the built-in font can’t draw yet. Use basic Latin letters, numbers and punctuation.')
  }
}

// /UserUnit: one user-space unit is UserUnit/72 inch, so a stamp that should
// measure N points must be drawn N / UserUnit units big (font, margins). Anything that is not a
// finite positive number counts as the default, 1.
export function userUnit(page: PDFPage): number {
  const v = page.node.lookup(PDFName.of('UserUnit'))
  if (v instanceof PDFNumber) {
    const n = v.asNumber()
    if (Number.isFinite(n) && n > 0) return n
  }
  return 1
}

// The visible box: CropBox clipped to MediaBox (see geometry.effectiveBox).
const visibleBox = (page: PDFPage): Box => effectiveBox(page.getCropBox(), page.getMediaBox())

// Draw text horizontally *as the page is displayed*, anchored at visual (vx, vy).
function drawVisual(page: PDFPage, font: PDFFont, text: string, size: number, vx: number, vy: number, extraAngle: number, color: ReturnType<typeof rgb>, opacity: number) {
  const box = visibleBox(page)
  const rot = page.getRotation().angle
  const [x, y] = toUserSpace(box, rot, vx, vy)
  page.drawText(text, { x, y, size, font, color, opacity, rotate: degrees(rot + extraAngle) })
}

// The pages an option applies to: every page, or the listed 0-based indices (checked).
function targetPages(doc: Awaited<ReturnType<typeof loadPdf>>, indices: number[] | undefined): PDFPage[] {
  const all = doc.getPages()
  if (!indices) return all
  const out = indices.map(i => {
    const p = all[i]
    if (!Number.isInteger(i) || !p) throw new ValidationError(`Page ${i + 1} doesn't exist: this PDF has ${all.length} pages.`)
    return p
  })
  if (!out.length) throw new ValidationError('Choose at least one page.')
  return out
}

export async function watermark(input: Uint8Array, o: WatermarkOptions): Promise<Uint8Array> {
  const text = o.text.trim()
  if (!text) throw new ValidationError('Enter the watermark text.')
  const img = o.textImage
  if (!img && !isWinAnsiText(text)) throw new UnsupportedTextError('This text uses characters the built-in font can’t draw. Use the Add watermark tool in the app, which draws other scripts as a picture.')
  const doc = await loadPdf(input)
  if (img) return watermarkImage(doc, img, o)
  const font = await doc.embedFont(StandardFonts.HelveticaBold)
  assertEncodable(font, text)
  for (const page of targetPages(doc, o.pages)) {
    const [w, h] = visualSize(visibleBox(page), page.getRotation().angle)
    const size = o.fontSize / userUnit(page)
    const tw = font.widthOfTextAtSize(text, size)
    const a = (o.angle * Math.PI) / 180
    // Start point so the rotated text's midpoint lands on the page centre.
    const vx = w / 2 - (tw / 2) * Math.cos(a) + (size / 3) * Math.sin(a)
    const vy = h / 2 - (tw / 2) * Math.sin(a) - (size / 3) * Math.cos(a)
    drawVisual(page, font, text, size, vx, vy, o.angle, COLORS[o.color], o.opacity)
  }
  return doc.save({ useObjectStreams: true })
}

// Image path: the PNG's centre goes on the visible page centre, rotated by the
// requested angle (plus /Rotate via drawVisual's conversion).
async function watermarkImage(doc: Awaited<ReturnType<typeof loadPdf>>, img: TextImage, o: WatermarkOptions): Promise<Uint8Array> {
  if (!(img.widthPt > 0 && img.heightPt > 0) || !Number.isFinite(img.widthPt + img.heightPt)) throw new ValidationError('The watermark picture is empty.')
  let png: Awaited<ReturnType<typeof doc.embedPng>>
  try { png = await doc.embedPng(img.png) } catch { throw new ValidationError('The watermark picture could not be read.') }
  const a = (o.angle * Math.PI) / 180
  for (const page of targetPages(doc, o.pages)) {
    const box = visibleBox(page)
    const rot = page.getRotation().angle
    const [w, h] = visualSize(box, rot)
    const uu = userUnit(page)
    const iw = img.widthPt / uu, ih = img.heightPt / uu
    // Lower-left corner of the rotated image so its centre is the page centre.
    const vx = w / 2 - (iw / 2) * Math.cos(a) + (ih / 2) * Math.sin(a)
    const vy = h / 2 - (iw / 2) * Math.sin(a) - (ih / 2) * Math.cos(a)
    const [x, y] = toUserSpace(box, rot, vx, vy)
    page.drawImage(png, { x, y, width: iw, height: ih, opacity: o.opacity, rotate: degrees(rot + o.angle) })
  }
  return doc.save({ useObjectStreams: true })
}

export async function addPageNumbers(input: Uint8Array, o: PageNumberOptions): Promise<Uint8Array> {
  if (!Number.isInteger(o.start) || o.start < 0) throw new ValidationError('Start number must be a whole number, 0 or more.')
  const doc = await loadPdf(input)
  const pages = targetPages(doc, o.pages)
  const last = o.start + pages.length - 1
  const texts = pages.map((_, i) => pageNumberText(o.start + i, last, o))
  const images = o.textImages
  if (images && images.length !== pages.length) throw new ValidationError('The page-number pictures do not match the pages.')
  if (!images && !texts.every(isWinAnsiText)) throw new UnsupportedTextError('This text uses characters the built-in font can’t draw. Use the Page numbers tool in the app, which draws other scripts as a picture.')
  const font = images ? null : await doc.embedFont(StandardFonts.Helvetica)
  const embedded = new Map<Uint8Array, Awaited<ReturnType<typeof doc.embedPng>>>()
  const ink = rgb(0.1, 0.1, 0.1)
  for (const [i, page] of pages.entries()) {
    const text = texts[i]!
    const [w, h] = visualSize(visibleBox(page), page.getRotation().angle)
    const uu = userUnit(page)
    const size = o.fontSize / uu
    const margin = (o.margin ?? 28) / uu
    const [vert, horiz] = o.position.split('-') as ['top' | 'bottom', 'left' | 'center' | 'right']
    const img = images?.[i]
    if (img) {
      if (!(img.widthPt > 0 && img.heightPt > 0) || !Number.isFinite(img.widthPt + img.heightPt)) throw new ValidationError('A page-number picture is empty.')
      let png = embedded.get(img.png)
      if (!png) {
        try { png = await doc.embedPng(img.png) } catch { throw new ValidationError('A page-number picture could not be read.') }
        embedded.set(img.png, png)
      }
      const iw = img.widthPt / uu, ih = img.heightPt / uu
      const vx = horiz === 'left' ? margin : horiz === 'right' ? w - margin - iw : (w - iw) / 2
      // Centre the picture on the line a vector number would occupy.
      const mid = vert === 'bottom' ? margin + size / 2 : h - margin - size / 2
      const box = visibleBox(page), rot = page.getRotation().angle
      const [x, y] = toUserSpace(box, rot, vx, mid - ih / 2)
      page.drawImage(png, { x, y, width: iw, height: ih, rotate: degrees(rot) })
      continue
    }
    const tw = font!.widthOfTextAtSize(text, size)
    const vx = horiz === 'left' ? margin : horiz === 'right' ? w - margin - tw : (w - tw) / 2
    const vy = vert === 'bottom' ? margin : h - margin - size
    drawVisual(page, font!, text, size, vx, vy, 0, ink, 1)
  }
  return doc.save({ useObjectStreams: true })
}
