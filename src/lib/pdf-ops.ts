import { PDFDocument, PDFName, degrees } from 'pdf-lib'
import { dropOrphanPages, inspectDoc, neutraliseForCopy, pageObjectRefs, pruneUnreachable, type SafetyReport } from './pdf-safety'
import { CorruptPdfError, EncryptedPdfError, ValidationError } from './errors'

// All operations take and return bytes so they run unchanged in the worker
// and in Node tests. Inputs are never mutated.
export async function loadPdf(input: Uint8Array): Promise<PDFDocument> {
  try {
    return await PDFDocument.load(input, { updateMetadata: false })
  } catch (e) {
    const name = (e as Error)?.constructor?.name ?? ''
    if (name === 'EncryptedPDFError' || /encrypted/i.test((e as Error)?.message ?? '')) throw new EncryptedPdfError('encrypted')
    throw new CorruptPdfError('unreadable')
  }
}

// The copy tools build a new document. pdf-lib would stamp it with its own name and URL and
// drop the original's title and author, so the Info entries are set here on purpose: the
// descriptive ones are kept when every source agrees, and the Producer is ours.
export const PRODUCER = 'Estudely Tools'
interface Info { title?: string; author?: string; subject?: string; keywords?: string; created?: Date }
export const infoOf = (d: PDFDocument): Info => ({ title: d.getTitle(), author: d.getAuthor(), subject: d.getSubject(), keywords: d.getKeywords(), created: d.getCreationDate() })
function newCopy(): Promise<PDFDocument> { return PDFDocument.create({ updateMetadata: false }) }
export function applyInfo(out: PDFDocument, infos: Info[]) {
  const same = <K extends 'title' | 'author' | 'subject' | 'keywords'>(k: K) => infos.length > 0 && infos.every(i => i[k] && i[k] === infos[0]![k]) ? infos[0]![k] : undefined
  const t = same('title'), a = same('author'), s = same('subject'), k = same('keywords')
  if (t) out.setTitle(t)
  if (a) out.setAuthor(a)
  if (s) out.setSubject(s)
  if (k) out.setKeywords([k])
  out.setProducer(PRODUCER)
  out.setCreationDate(infos.length === 1 && infos[0]!.created ? infos[0]!.created : new Date())
  out.setModificationDate(new Date())
}

const save = (doc: PDFDocument) => doc.save({ useObjectStreams: true })

// Documents built by copying pages: after the guard, the output holds exactly
// the pages it should (dropOrphanPages) and nothing unreachable (pruneUnreachable),
// so no removed page or its content can ship as a hidden object.
export async function saveCopy(doc: PDFDocument) {
  await doc.flush()
  pruneUnreachable(doc)
  return save(doc)
}

export async function copyKept(out: PDFDocument, src: PDFDocument, indices: number[]) {
  const before = pageObjectRefs(out)
  const guard = neutraliseForCopy(src, indices)
  try {
    const copied = await out.copyPages(src, indices)
    guard.relink(copied)
    dropOrphanPages(out, before, copied)
    return copied
  } finally { guard.restore() }
}

// Removes the document information (title, author, subject, keywords, creator, producer, dates)
// and the XMP metadata stream. The page content is untouched. Not secure erasure of the original file.
export async function stripInfo(input: Uint8Array): Promise<Uint8Array> {
  const doc = await loadPdf(input)
  delete doc.context.trailerInfo.Info
  doc.catalog.delete(PDFName.of('Metadata'))
  await doc.flush()
  pruneUnreachable(doc)
  return save(doc)
}

export async function inspectPdf(input: Uint8Array): Promise<SafetyReport> {
  return inspectDoc(await loadPdf(input))
}

// Reported by the worker while a long job runs (files merged, parts written, images re-saved).
export type Report = (done: number, total: number) => void

// Page count and safety report from one parse. `bytes` is the input handed back: the page lends the
// buffer to the worker for this call (no copy) and gets it again with the answer.
export async function readPdf(input: Uint8Array): Promise<{ pageCount: number; safety: SafetyReport; bytes: Uint8Array }> {
  const doc = await loadPdf(input)
  return { pageCount: doc.getPageCount(), safety: inspectDoc(doc), bytes: input }
}

export async function pageCount(input: Uint8Array): Promise<number> {
  return (await loadPdf(input)).getPageCount()
}

export async function merge(inputs: Uint8Array[], report?: Report): Promise<Uint8Array> {
  if (inputs.length < 2) throw new ValidationError('Select at least two PDFs to merge.')
  const out = await newCopy()
  const infos: Info[] = []
  report?.(0, inputs.length)
  for (const bytes of inputs) {
    const src = await loadPdf(bytes)
    infos.push(infoOf(src))
    for (const p of await copyKept(out, src, src.getPageIndices())) out.addPage(p)
    report?.(infos.length, inputs.length)
  }
  applyInfo(out, infos)
  return saveCopy(out)
}

export async function selectPages(input: Uint8Array, indices: number[]): Promise<Uint8Array> {
  if (indices.length === 0) throw new ValidationError('Choose at least one page.')
  const src = await loadPdf(input)
  const out = await newCopy()
  for (const p of await copyKept(out, src, indices)) out.addPage(p)
  applyInfo(out, [infoOf(src)])
  return saveCopy(out)
}

export async function splitPdf(input: Uint8Array, groups: number[][], report?: Report): Promise<Uint8Array[]> {
  const src = await loadPdf(input)
  const parts: Uint8Array[] = []
  for (const g of groups) {
    const out = await newCopy()
    for (const p of await copyKept(out, src, g)) out.addPage(p)
    applyInfo(out, [infoOf(src)])
    parts.push(await saveCopy(out))
    report?.(parts.length, groups.length)
  }
  return parts
}

export async function rotatePages(input: Uint8Array, indices: number[], by: 90 | 180 | 270): Promise<Uint8Array> {
  if (indices.length === 0) throw new ValidationError('Choose at least one page to rotate.')
  const doc = await loadPdf(input)
  const missing = indices.find(i => !Number.isInteger(i) || i < 0 || i >= doc.getPageCount())
  if (missing !== undefined) throw new ValidationError(`Page ${missing + 1} doesn't exist: this PDF has ${doc.getPageCount()} pages.`)
  for (const i of indices) {
    const p = doc.getPage(i)
    p.setRotation(degrees((((p.getRotation().angle + by) % 360) + 360) % 360))
  }
  return save(doc)
}
