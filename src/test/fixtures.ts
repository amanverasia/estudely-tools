import { PDFArray, PDFDict, PDFDocument, PDFHexString, PDFName, PDFString, StandardFonts, degrees } from 'pdf-lib'
import { getDocument } from 'pdfjs-dist/legacy/build/pdf.mjs'

export const LEAK_MARKER = 'ESDY-LEAK-7f3a9c'

export async function makePdf(opts: { pages?: number; size?: [number, number]; rotations?: number[]; marker?: boolean } = {}): Promise<Uint8Array> {
  const { pages = 3, size = [595, 842], rotations = [], marker = false } = opts
  const doc = await PDFDocument.create()
  const font = await doc.embedFont(StandardFonts.Helvetica)
  for (let i = 0; i < pages; i++) {
    const p = doc.addPage(size)
    p.drawText(`Page ${i + 1}${marker ? ` ${LEAK_MARKER}` : ''}`, { x: 50, y: size[1] - 80, size: 24, font })
    if (rotations[i]) p.setRotation(degrees(rotations[i]!))
  }
  if (marker) { doc.setTitle(LEAK_MARKER); doc.setAuthor(LEAK_MARKER) }
  return doc.save()
}

// pageTexts reads each page's text with pdf.js, a separate implementation
// from the pdf-lib code under test (the spec's "independent viewer" check).
export async function pageTexts(bytes: Uint8Array): Promise<string[]> {
  const task = getDocument({ data: bytes.slice(), useSystemFonts: false })
  const pdf = await task.promise
  const out: string[] = []
  for (let i = 1; i <= pdf.numPages; i++) {
    const tc = await (await pdf.getPage(i)).getTextContent()
    out.push(tc.items.map(it => ('str' in it ? it.str : '')).join(' ').replace(/\s+/g, ' ').trim())
  }
  await task.destroy()
  return out
}

export async function pageRotations(bytes: Uint8Array): Promise<number[]> {
  const doc = await PDFDocument.load(bytes)
  return doc.getPages().map(p => p.getRotation().angle)
}

// ---------------------------------------------------------------- document-safety fixtures

export const NOTE_TEXT = 'Synthetic note'
export const LINK_URL = 'https://example.com/synthetic'

// Three pages with, on page 1: a text form field, a web link, a link that
// jumps to page 3, and a sticky-note annotation; plus an outline entry.
export async function makeRichPdf(): Promise<Uint8Array> {
  const doc = await PDFDocument.create()
  const font = await doc.embedFont(StandardFonts.Helvetica)
  const pages = [0, 1, 2].map(i => {
    const p = doc.addPage([300, 300])
    p.drawText(`Rich ${i + 1}`, { x: 20, y: 260, size: 18, font })
    return p
  })
  const tf = doc.getForm().createTextField('synthetic.field')
  tf.setText('filled')
  tf.addToPage(pages[0]!, { x: 20, y: 20, width: 120, height: 24 })
  const ctx = doc.context
  const web = ctx.register(ctx.obj({ Type: 'Annot', Subtype: 'Link', Rect: [20, 100, 120, 120], Border: [0, 0, 0], A: { Type: 'Action', S: 'URI', URI: PDFString.of(LINK_URL) } }))
  const jump = ctx.register(ctx.obj({ Type: 'Annot', Subtype: 'Link', Rect: [20, 130, 120, 150], Border: [0, 0, 0], Dest: [pages[2]!.ref, 'Fit'] }))
  const note = ctx.register(ctx.obj({ Type: 'Annot', Subtype: 'Text', Rect: [200, 200, 220, 220], Contents: PDFString.of(NOTE_TEXT) }))
  const annots = pages[0]!.node.lookup(PDFName.of('Annots'), PDFArray)
  for (const r of [web, jump, note]) annots.push(r)
  const item = ctx.register(ctx.obj({ Title: PDFString.of('Chapter'), Dest: [pages[1]!.ref, 'Fit'] }))
  const outlines = ctx.register(ctx.obj({ Type: 'Outlines', First: item, Last: item, Count: 1 }))
  ctx.lookup(item, PDFDict).set(PDFName.of('Parent'), outlines)
  doc.catalog.set(PDFName.of('Outlines'), outlines)
  return doc.save({ useObjectStreams: false })
}

// A one-page PDF with a signature field holding a /ByteRange value. The
// signature bytes are zeros: it is detectable, not cryptographically valid.
export async function makeSignedLikePdf(opts: { filled?: boolean } = {}): Promise<Uint8Array> {
  const { filled = true } = opts
  const doc = await PDFDocument.create()
  const page = doc.addPage([300, 300])
  const ctx = doc.context
  const sig = !filled ? undefined : ctx.register(ctx.obj({ Type: 'Sig', Filter: 'Adobe.PPKLite', SubFilter: 'adbe.pkcs7.detached', ByteRange: [0, 10, 20, 10], Contents: PDFHexString.of('00'.repeat(16)) }))
  const field = ctx.register(ctx.obj({ Type: 'Annot', Subtype: 'Widget', FT: 'Sig', T: PDFString.of('Signature1'), Rect: [20, 20, 120, 60], F: 4, P: page.ref, ...(sig ? { V: sig } : {}) }))
  page.node.set(PDFName.of('Annots'), ctx.obj([field]))
  doc.catalog.set(PDFName.of('AcroForm'), ctx.obj({ Fields: [field], SigFlags: 3 }))
  return doc.save({ useObjectStreams: false })
}

// Three pages ("Field page 1..3") and ONE text field with a widget on every
// page, so a kept widget reaches the other pages' widgets through its /Parent
// field's /Kids. Page 1 also has a web link whose /Next action jumps to page
// 3, a widget-style /AA GoTo to page 3, and a page-open /AA GoTo to page 3.
export const FIELD_PAGE_HEX = (n: number) => Array.from(`Field page ${n}`, c => c.charCodeAt(0).toString(16).toUpperCase().padStart(2, '0')).join('')
export async function makeMultiPageFieldPdf(): Promise<Uint8Array> {
  const doc = await PDFDocument.create()
  const font = await doc.embedFont(StandardFonts.Helvetica)
  const pages = [0, 1, 2].map(i => {
    const p = doc.addPage([300, 300])
    p.drawText(`Field page ${i + 1}`, { x: 20, y: 260, size: 18, font })
    return p
  })
  const tf = doc.getForm().createTextField('synthetic.everywhere')
  tf.setText('same value')
  for (const p of pages) tf.addToPage(p, { x: 20, y: 20, width: 120, height: 24 })
  const ctx = doc.context
  const goto3 = () => ctx.obj({ Type: 'Action', S: 'GoTo', D: [pages[2]!.ref, 'Fit'] })
  const web = ctx.register(ctx.obj({
    Type: 'Annot', Subtype: 'Link', Rect: [20, 100, 120, 120], Border: [0, 0, 0],
    A: { Type: 'Action', S: 'URI', URI: PDFString.of(LINK_URL), Next: goto3() },
    AA: { E: goto3() },
  }))
  pages[0]!.node.lookup(PDFName.of('Annots'), PDFArray).push(web)
  pages[0]!.node.set(PDFName.of('AA'), ctx.obj({ O: goto3() }))
  return doc.save({ useObjectStreams: false })
}

// ---------------------------------------------------------------- named destinations, scripts, catalog features
export const FEATURE_TITLE = 'Synthetic title'
export const FEATURE_AUTHOR = 'Synthetic author'
// Three pages ("Feature page 1..3"). Page 1 has four links: /Dest = name "p2" (old /Dests
// dictionary), /Dest = string "p3" (/Names /Dests tree), a GoTo action with /D = name "p2",
// and a JavaScript action. The catalog also has tags, page labels, an attachment name tree,
// layers and an /OpenAction script; the Info dict has a title and an author.
export async function makeFeaturePdf(): Promise<Uint8Array> {
  const doc = await PDFDocument.create()
  const font = await doc.embedFont(StandardFonts.Helvetica)
  const pages = [0, 1, 2].map(i => {
    const p = doc.addPage([300, 300])
    p.drawText(`Feature page ${i + 1}`, { x: 20, y: 260, size: 18, font })
    return p
  })
  const ctx = doc.context
  const link = (rect: number[], extra: object) => ctx.register(ctx.obj({ Type: 'Annot', Subtype: 'Link', Rect: rect, Border: [0, 0, 0], ...extra }))
  const annots = ctx.obj([
    link([20, 100, 120, 120], { Dest: PDFName.of('p2') }),
    link([20, 130, 120, 150], { Dest: PDFString.of('p3') }),
    link([20, 160, 120, 180], { A: { Type: 'Action', S: 'GoTo', D: PDFName.of('p2') } }),
    link([20, 190, 120, 210], { A: { Type: 'Action', S: 'JavaScript', JS: PDFString.of('app.alert("hi")') } }),
  ])
  pages[0]!.node.set(PDFName.of('Annots'), annots)
  const cat = doc.catalog
  cat.set(PDFName.of('Dests'), ctx.obj({ p2: [pages[1]!.ref, 'Fit'] }))
  const tree = ctx.register(ctx.obj({ Names: [PDFString.of('p3'), ctx.register(ctx.obj({ D: [pages[2]!.ref, 'Fit'] }))] }))
  cat.set(PDFName.of('Names'), ctx.obj({ Dests: tree, EmbeddedFiles: ctx.obj({ Names: [] }) }))
  cat.set(PDFName.of('StructTreeRoot'), ctx.obj({ Type: 'StructTreeRoot' }))
  cat.set(PDFName.of('PageLabels'), ctx.obj({ Nums: [0, { S: 'r' }] }))
  cat.set(PDFName.of('OCProperties'), ctx.obj({ OCGs: [] }))
  cat.set(PDFName.of('OpenAction'), ctx.obj({ Type: 'Action', S: 'JavaScript', JS: PDFString.of('app.alert("open")') }))
  doc.setTitle(FEATURE_TITLE)
  doc.setAuthor(FEATURE_AUTHOR)
  return doc.save({ useObjectStreams: false })
}
