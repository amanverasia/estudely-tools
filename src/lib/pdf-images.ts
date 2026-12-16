import { PDFDocument, degrees } from 'pdf-lib'
import { jpegOrientation } from './jpeg'
import { ValidationError } from './errors'
import { PRODUCER } from './pdf-ops'

// dpi: the print size stored in the file, when there is one (see image-density.ts).
export interface ImageInput { bytes: Uint8Array; type: 'image/jpeg' | 'image/png'; dpi?: number }
export interface ImagesToPdfOptions { pageSize: 'fit' | 'a4' | 'letter'; margin: number }

const PAPER = { a4: [595.28, 841.89], letter: [612, 792] } as const
const PX_TO_PT = 72 / 96

// EXIF orientation → clockwise rotation needed to show the image upright.
// Mirrored variants (2,4,5,7) are normally redrawn upright by normalizeImage()
// (image.ts) before they get here; this table is only the fallback for a browser
// that cannot decode them, which keeps the nearest rotation (and the caller warns).
// So there is no double rotation: redrawn images are PNG and are not looked up here.
const ROT: Record<number, 0 | 90 | 180 | 270> = { 1: 0, 2: 0, 3: 180, 4: 180, 5: 90, 6: 90, 7: 270, 8: 270 }

export async function imagesToPdf(images: ImageInput[], o: ImagesToPdfOptions): Promise<Uint8Array> {
  if (images.length === 0) throw new ValidationError('Select at least one image.')
  const doc = await PDFDocument.create({ updateMetadata: false })
  doc.setProducer(PRODUCER)
  doc.setCreationDate(new Date())
  doc.setModificationDate(new Date())
  for (const im of images) {
    const img = im.type === 'image/png' ? await doc.embedPng(im.bytes) : await doc.embedJpg(im.bytes)
    const rot = im.type === 'image/jpeg' ? ROT[jpegOrientation(im.bytes)] ?? 0 : 0
    const sideways = rot === 90 || rot === 270
    // Upright (as-viewed) size in points.
    const toPt = im.dpi ? 72 / im.dpi : PX_TO_PT
    const vw = (sideways ? img.height : img.width) * toPt
    const vh = (sideways ? img.width : img.height) * toPt
    let pw: number, ph: number
    if (o.pageSize === 'fit') { pw = vw + 2 * o.margin; ph = vh + 2 * o.margin }
    else {
      const [a, b] = PAPER[o.pageSize]
      ;[pw, ph] = vw > vh ? [b, a] : [a, b]
    }
    const scale = Math.min((pw - 2 * o.margin) / vw, (ph - 2 * o.margin) / vh, o.pageSize === 'fit' ? 1 : Infinity)
    const dw = vw * scale, dh = vh * scale
    const x0 = (pw - dw) / 2, y0 = (ph - dh) / 2
    const page = doc.addPage([pw, ph])
    // drawImage rotates counter-clockwise about (x, y); place the anchor so
    // the rotated image fills the box [x0, y0, dw, dh].
    const w = sideways ? dh : dw, h = sideways ? dw : dh
    const at = { 0: [x0, y0], 90: [x0, y0 + dh], 180: [x0 + dw, y0 + dh], 270: [x0 + dw, y0] }[rot] as [number, number]
    page.drawImage(img, { x: at[0], y: at[1], width: w, height: h, rotate: degrees(-rot) })
  }
  return doc.save({ useObjectStreams: true })
}
