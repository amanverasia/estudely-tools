import { PDFDocument, type PDFImage, PDFRawStream } from 'pdf-lib'
import { PRODUCER } from '../lib/pdf-ops'
import { maxOutput, mmToPt } from './personalise-model'
import type { Box, Size } from './pixels'

export type Stamp = Box & { png: ArrayBuffer }
export type Request =
  | { kind: 'start'; size: Size; jpeg: ArrayBuffer; combined: boolean }
  | { kind: 'row'; stamps: Stamp[] }
  | { kind: 'finish' }
export type Reply = { kind: 'ready' | 'limit' | 'failed' } | { kind: 'pdf'; bytes: Uint8Array }

// One writer per run. Individual recipients never share a PDF context, even
// if their names match. The combined document reuses the background stream.
export function pdfWriter() {
  let job: Extract<Request, { kind: 'start' }>
  let book: { doc: PDFDocument; background: PDFImage } | undefined
  async function create() {
    const doc = await PDFDocument.create({ updateMetadata: false })
    doc.setProducer(PRODUCER)
    const background = await doc.embedJpg(job.jpeg)
    await background.embed()
    return { doc, background }
  }
  async function save(doc: PDFDocument): Promise<Reply> {
    const bytes = await doc.save()
    return bytes.length > maxOutput ? { kind: 'limit' } : { kind: 'pdf', bytes }
  }
  return async (req: Request): Promise<Reply> => {
    if (req.kind === 'start') {
      job = req
      book = job.combined ? await create() : undefined
      return { kind: 'ready' }
    }
    if (req.kind === 'finish') return save(book!.doc)
    const { doc, background } = book ?? await create()
    const width = job.size.width * mmToPt, height = job.size.height * mmToPt
    const page = doc.addPage([width, height])
    page.drawImage(background, { x: 0, y: 0, width, height })
    for (const s of req.stamps) {
      const image = await doc.embedPng(s.png)
      // Release pdf-lib's decoded RGBA planes immediately rather than holding
      // every text image to the final save.
      await image.embed()
      page.drawImage(image, { x: s.x * mmToPt, y: height - (s.y + s.height) * mmToPt,
        width: s.width * mmToPt, height: s.height * mmToPt })
    }
    if (!book) return save(doc)
    let bytes = 0
    for (const [, obj] of doc.context.enumerateIndirectObjects()) {
      if (obj instanceof PDFRawStream) bytes += obj.getContentsSize()
    }
    return { kind: bytes > maxOutput ? 'limit' : 'ready' }
  }
}
