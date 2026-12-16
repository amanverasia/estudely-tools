import { PDFDocument } from 'pdf-lib'
import { ValidationError } from './errors'
import { applyInfo, copyKept, infoOf, loadPdf, saveCopy } from './pdf-ops'

// Builds a new PDF from an existing one, swapping the listed pages for
// pictures (the straightened scans from Deskew). Pages that are not listed
// are copied across untouched, rotation and all; a replaced page is sized
// from its picture and the resolution it was rendered at. Runs wherever
// pdf-lib runs; the Deskew tool calls it in the ops worker.

export interface PageReplacement {
  index: number
  bytes: Uint8Array
  type: 'image/jpeg' | 'image/png'
  widthPx: number
  heightPx: number
  dpi: number
}

export async function rebuildWithPageImages(input: Uint8Array, replacements: PageReplacement[]): Promise<Uint8Array> {
  const src = await loadPdf(input)
  const count = src.getPageCount()
  const byIndex = new Map<number, PageReplacement>()
  for (const r of replacements) {
    if (!Number.isInteger(r.index) || r.index < 0 || r.index >= count) throw new ValidationError(`Page ${r.index + 1} doesn't exist: this PDF has ${count} pages.`)
    if (byIndex.has(r.index)) throw new ValidationError(`Page ${r.index + 1} was given twice.`)
    byIndex.set(r.index, r)
  }
  const out = await PDFDocument.create({ updateMetadata: false })
  applyInfo(out, [infoOf(src)])
  const kept = Array.from({ length: count }, (_, i) => i).filter(i => !byIndex.has(i))
  const copied = new Map(kept.map((srcIdx, k) => [srcIdx, k]))
  const pages = kept.length ? await copyKept(out, src, kept) : []
  for (let i = 0; i < count; i++) {
    const r = byIndex.get(i)
    if (!r) {
      out.addPage(pages[copied.get(i)!]!)
      continue
    }
    const embedded = r.type === 'image/png' ? await out.embedPng(r.bytes) : await out.embedJpg(r.bytes)
    const w = (r.widthPx * 72) / r.dpi, h = (r.heightPx * 72) / r.dpi
    const page = out.addPage([w, h])
    page.drawImage(embedded, { x: 0, y: 0, width: w, height: h })
  }
  return saveCopy(out)
}
