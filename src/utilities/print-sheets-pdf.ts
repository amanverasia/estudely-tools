import { PDFDocument, StandardFonts, grayscale } from 'pdf-lib'
import { PRODUCER } from '../lib/pdf-ops'
import type { SheetPlan } from './print-sheets-layout'

export interface SheetJob { plan: SheetPlan; photos: ArrayBuffer[] }

const pt = (mm: number) => mm * 72 / 25.4

// Printed size comes from the PDF geometry, never from bitmap DPI or the
// preview resolution. One JPEG stream per input is shared by all its copies.
export async function sheetPdf({ plan, photos }: SheetJob) {
  const doc = await PDFDocument.create({ updateMetadata: false })
  doc.setProducer(PRODUCER)
  const images = await Promise.all(photos.map(bytes => doc.embedJpg(bytes)))
  const fonts = plan.frame ? [] : [
    doc.embedStandardFont(StandardFonts.Helvetica),
    doc.embedStandardFont(StandardFonts.HelveticaBold),
  ]
  for (const sheet of plan.pages) {
    const page = doc.addPage([pt(plan.width), pt(plan.height)])
    for (const m of sheet.marks) {
      const x = pt(m.x), y = pt(plan.height - m.y)
      switch (m.kind) {
        case 'photo':
          page.drawImage(images[m.index]!, { x, y: y - pt(m.height), width: pt(m.width), height: pt(m.height) })
          break
        case 'text': {
          const size = pt(m.size), font = fonts[m.bold ? 1 : 0]!
          const shift = m.align === 'left' ? 0 : font.widthOfTextAtSize(m.value, size) / (m.align === 'center' ? 2 : 1)
          page.drawText(m.value, { x: x - shift, y, font, size })
          break
        }
        case 'line':
          page.drawLine({ start: { x, y }, end: { x: pt(m.end), y }, thickness: pt(m.stroke), color: grayscale(m.grey) })
          break
        case 'bubble':
          page.drawCircle({ x, y, size: pt(m.radius), borderWidth: pt(m.stroke), borderColor: grayscale(m.grey) })
          break
        case 'box':
          page.drawRectangle({ x, y: y - pt(m.height), width: pt(m.width), height: pt(m.height),
            borderWidth: pt(m.stroke), borderColor: grayscale(m.grey) })
          break
      }
    }
  }
  return doc.save()
}
