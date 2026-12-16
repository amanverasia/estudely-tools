import { readFileSync } from 'node:fs'
import { Canvas } from '@napi-rs/canvas'
import { describe, expect, it } from 'vitest'
import { AnnotationFlags, PDFArray, PDFDict, PDFDocument, PDFName, PDFRawStream, PDFString, StandardFonts, degrees } from 'pdf-lib'
import { getDocument } from 'pdfjs-dist/legacy/build/pdf.mjs'
import { unzlibSync, zlibSync } from 'fflate'
import { assemblePageText, buildTextDocument } from './page-text'
import { commonSizeName, formatDocumentReport, formatPageNumbers, summarizePageSizes } from './document-report'
import {
  editMetadata,
  encodePng,
  extractAttachments,
  extractImages,
  fillForm,
  flattenForms,
  inspectDocument,
  mimeForName,
  readFormFields,
  readMetadata,
  sanitizeAttachmentName,
} from './document-tools'
import { makePdf, makeRichPdf, makeSignedLikePdf, pageTexts } from '../test/fixtures'
import { ValidationError } from './errors'

const N = (s: string) => PDFName.of(s)

// ---------------------------------------------------------------- metadata

async function metaPdf(): Promise<Uint8Array> {
  const doc = await PDFDocument.load(await makePdf({ pages: 1 }))
  doc.setTitle('Old title')
  doc.setAuthor('Old author')
  doc.setSubject('Old subject')
  doc.setKeywords(['alpha', 'beta'])
  doc.setCreator('Old creator')
  doc.setProducer('Old producer')
  const xmp = '<x:xmpmeta xmlns:x="adobe:ns:meta/"><rdf:RDF><rdf:Description rdf:about="" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:pdf="http://ns.adobe.com/pdf/1.3/" xmlns:xmp="http://ns.adobe.com/xap/1.0/">'
    + '<dc:title><rdf:Alt><rdf:li xml:lang="x-default">XMP &amp; title</rdf:li></rdf:Alt></dc:title>'
    + '<dc:creator><rdf:Seq><rdf:li>Ann</rdf:li><rdf:li>Bob</rdf:li></rdf:Seq></dc:creator>'
    + '<pdf:Producer>XMP producer</pdf:Producer><xmp:CreateDate>2020-01-02T03:04:05Z</xmp:CreateDate>'
    + '</rdf:Description></rdf:RDF></x:xmpmeta>'
  const stream = doc.context.flateStream(xmp)
  doc.catalog.set(N('Metadata'), doc.context.register(stream))
  return doc.save()
}

describe('metadata', () => {
  it('reads Info and XMP fields', async () => {
    const m = await readMetadata(await metaPdf())
    expect(m).toMatchObject({
      title: 'Old title', author: 'Old author', subject: 'Old subject', keywords: 'alpha beta',
      creator: 'Old creator', producer: 'Old producer', hasXmp: true,
    })
    expect(m.creationDate).toBeTruthy()
    expect(m.xmp).toMatchObject({ title: 'XMP & title', author: 'Ann, Bob', producer: 'XMP producer', createDate: '2020-01-02T03:04:05Z' })
  })

  it('edits fields, empty string removes, untouched fields and creation date survive', async () => {
    const source = await metaPdf()
    const before = await readMetadata(source)
    const out = await editMetadata(source, { title: 'New title', author: '', keywords: 'one' })
    const after = await readMetadata(out)
    expect(after.title).toBe('New title')
    expect(after.author).toBeUndefined()
    expect(after.keywords).toBe('one')
    expect(after.subject).toBe('Old subject')
    expect(after.producer).toBe('Old producer')
    expect(after.creationDate).toBe(before.creationDate)
    expect(after.modificationDate! >= before.modificationDate!).toBe(true)
    // XMP is documented as unchanged: viewers that prefer XMP still see the old title there.
    expect(after.xmp.title).toBe('XMP & title')
    expect(await pageTexts(out)).toEqual(['Page 1'])
  })

  it('rejects non-text values', async () => {
    await expect(editMetadata(await metaPdf(), { title: 7 as never })).rejects.toBeInstanceOf(ValidationError)
  })
})

// ------------------------------------------------------------------- forms

async function formPdf(): Promise<Uint8Array> {
  const doc = await PDFDocument.create()
  const font = await doc.embedFont(StandardFonts.Helvetica)
  const page = doc.addPage([400, 400])
  page.drawText('Form', { x: 20, y: 360, size: 18, font })
  const form = doc.getForm()
  const text = form.createTextField('person.name')
  text.setText('Ada')
  text.addToPage(page, { x: 20, y: 300, width: 160, height: 24 })
  const notes = form.createTextField('notes')
  notes.setText('line one')
  notes.enableMultiline()
  notes.addToPage(page, { x: 20, y: 260, width: 160, height: 24 })
  const agree = form.createCheckBox('agree')
  agree.check()
  agree.addToPage(page, { x: 20, y: 220, width: 20, height: 20 })
  const size = form.createRadioGroup('size')
  size.addOptionToPage('small', page, { x: 20, y: 180, width: 20, height: 20 })
  size.addOptionToPage('large', page, { x: 20, y: 150, width: 20, height: 20 })
  size.select('large')
  const color = form.createDropdown('color')
  color.addOptions(['red', 'blue'])
  color.select('red')
  color.addToPage(page, { x: 20, y: 120, width: 160, height: 24 })
  const tags = form.createOptionList('tags')
  tags.addOptions(['a', 'b', 'c'])
  tags.enableMultiselect()
  tags.select(['a', 'c'])
  tags.addToPage(page, { x: 20, y: 60, width: 160, height: 48 })
  const go = form.createButton('go')
  go.addToPage('Go', page, { x: 220, y: 300, width: 80, height: 24 })
  return doc.save()
}

describe('readFormFields / fillForm', () => {
  it('lists fields with types, values and options', async () => {
    const fields = await readFormFields(await formPdf())
    const byName = new Map(fields.map(f => [f.name, f]))
    expect(byName.get('person.name')).toMatchObject({ type: 'text', value: 'Ada' })
    expect(byName.get('notes')).toMatchObject({ type: 'text', multiline: true })
    expect(byName.get('agree')).toMatchObject({ type: 'checkbox', value: true })
    expect(byName.get('size')).toMatchObject({ type: 'radio', value: 'large', options: ['small', 'large'] })
    expect(byName.get('color')).toMatchObject({ type: 'dropdown', value: 'red', options: ['red', 'blue'] })
    expect(byName.get('tags')).toMatchObject({ type: 'option-list', value: ['a', 'c'], multiple: true })
    expect(byName.get('go')).toMatchObject({ type: 'button' })
  })

  it('fills text, checkbox, radio and dropdown, and the new value is drawn on the page', async () => {
    const { bytes, filled } = await fillForm(await formPdf(), { 'person.name': 'Grace', agree: false, size: 'small', color: 'blue' })
    expect(filled).toEqual(['person.name', 'agree', 'size', 'color'])
    const fields = new Map((await readFormFields(bytes)).map(f => [f.name, f]))
    expect(fields.get('person.name')!.value).toBe('Grace')
    expect(fields.get('agree')!.value).toBe(false)
    expect(fields.get('size')!.value).toBe('small')
    expect(fields.get('color')!.value).toBe('blue')
    expect(fields.get('tags')!.value).toEqual(['a', 'c']) // untouched
    // Flattening the filled form draws its appearances as page content,
    // which shows the new value really was rendered into the appearance.
    const flat = await flattenForms(bytes)
    expect((await pageTexts(flat.bytes))[0]).toContain('Grace')
  })

  it('draws choice labels but stores export values and the selected /Opt indices', async () => {
    const doc = await PDFDocument.create()
    const page = doc.addPage([300, 300])
    const form = doc.getForm()
    const region = form.createDropdown('Region')
    const pair = (value: string, label: string) => [PDFString.of(value), PDFString.of(label)]
    region.acroField.dict.set(N('Opt'), doc.context.obj([pair('N', 'North'), pair('S', 'South')]))
    region.select('North')
    region.addToPage(page, { x: 10, y: 240, width: 150, height: 30 })
    region.acroField.dict.set(N('V'), PDFString.of('N'))
    const colours = form.createOptionList('Colours')
    colours.enableMultiselect()
    colours.acroField.dict.set(N('Opt'), doc.context.obj([pair('R', 'Red'), PDFString.of('Blue'), pair('G', 'Green')]))
    colours.addToPage(page, { x: 10, y: 100, width: 150, height: 100 })
    const input = await doc.save({ updateFieldAppearances: false })
    await expect(fillForm(input, { Region: 'South' })).rejects.toThrow(/not one of the choices/)
    await expect(fillForm(input, { Colours: ['Green'] })).rejects.toThrow(/not one of the choices/)

    const { bytes } = await fillForm(input, { Region: 'S', Colours: ['Blue', 'G'] })
    const saved = (await PDFDocument.load(bytes)).getForm()
    expect(saved.getDropdown('Region').getSelected()).toEqual(['S'])
    expect(saved.getDropdown('Region').getOptions()).toEqual(['North', 'South'])
    expect(saved.getDropdown('Region').isEditable()).toBe(false)
    const list = saved.getOptionList('Colours')
    expect(list.getSelected()).toEqual(['Blue', 'G'])
    expect(list.acroField.dict.lookup(N('I'), PDFArray).asArray().map(String)).toEqual(['1', '2'])
    const [text] = await pageTexts((await flattenForms(bytes)).bytes)
    expect(text).toContain('South')
    expect(text).not.toContain('North')
    expect(text).toContain('Green')

    const cleared = await fillForm(bytes, { Colours: [] })
    const empty = (await PDFDocument.load(cleared.bytes)).getForm().getOptionList('Colours')
    expect(empty.getSelected()).toEqual([])
    expect(empty.acroField.dict.has(N('I'))).toBe(false)
  })

  it('does not try to create a missing appearance for an unrelated field', async () => {
    const doc = await PDFDocument.load(await formPdf())
    const paragraph = doc.getForm().getTextField('notes')
    paragraph.setText('α\rβ')
    paragraph.acroField.getWidgets()[0]!.dict.delete(N('AP'))
    const input = await doc.save({ updateFieldAppearances: false })
    const { bytes } = await fillForm(input, { 'person.name': 'Grace' })
    const saved = (await PDFDocument.load(bytes)).getForm().getTextField('notes')
    expect(saved.getText()).toBe('α\rβ')
    expect(saved.acroField.getWidgets()[0]!.dict.has(N('AP'))).toBe(false)
  })

  it('refuses unknown fields, wrong kinds and bad choices without leaking the value', async () => {
    const pdf = await formPdf()
    const marker = 'ESDY-LEAK-7f3a9c'
    await expect(fillForm(pdf, { [marker]: 'x' })).rejects.toThrow('A requested field does not exist in this PDF.')
    await expect(fillForm(pdf, { go: 'x' })).rejects.toThrow(/button/)
    await expect(fillForm(pdf, { 'person.name': true as never })).rejects.toThrow(/expects text/)
    await expect(fillForm(pdf, { size: marker })).rejects.toThrow('That is not one of the choices for this field.')
    await expect(fillForm(pdf, { color: ['red', 'blue'] })).rejects.toThrow(/single choice/)
  })

  it('refuses a PDF with no fields and an XFA form', async () => {
    await expect(fillForm(await makePdf({ pages: 1 }), { a: 'b' })).rejects.toThrow(/no form fields/)
    const doc = await PDFDocument.load(await formPdf())
    doc.catalog.lookupMaybe(N('AcroForm'), PDFDict)?.set(N('XFA'), PDFString.of('packet'))
    await expect(fillForm(await doc.save(), { 'person.name': 'x' })).rejects.toThrow(/XFA/)
  })
})

describe('flattenForms', () => {
  it('flattens fields into page content and removes the form', async () => {
    const { bytes, flattened, signed } = await flattenForms(await formPdf())
    expect(flattened).toBe(7)
    expect(signed).toBe(false)
    expect(await readFormFields(bytes)).toEqual([])
    const texts = await pageTexts(bytes)
    expect(texts[0]).toContain('Ada')
  })

  it('paints only visible widgets, including when a field has both hidden and visible copies', async () => {
    const doc = await PDFDocument.create()
    const form = doc.getForm()
    const page = () => doc.addPage([220, 60])
    const box = { x: 10, y: 10, width: 200, height: 40, borderWidth: 0 }
    const hidden = form.createTextField('Hidden')
    hidden.setText('Omitted')
    hidden.addToPage(page(), { ...box, hidden: true })
    const visible = form.createTextField('Visible')
    visible.setText('Shown')
    visible.addToPage(page(), { ...box })
    const mixed = form.createTextField('Mixed')
    mixed.setText('Shared')
    mixed.addToPage(page(), { ...box, hidden: true })
    mixed.addToPage(page(), { ...box })
    for (const flag of [AnnotationFlags.NoView, AnnotationFlags.Invisible]) {
      mixed.addToPage(page(), { ...box })
      mixed.acroField.getWidgets().at(-1)!.setFlag(flag)
    }
    // Page lookup must also work without /P. A shared /Contents array must
    // never make a visible widget bleed onto the pages where it is hidden.
    mixed.acroField.getWidgets()[1]!.dict.delete(N('P'))
    const stream = doc.context.register(doc.context.stream('q Q\n'))
    const contents = doc.context.register(doc.context.obj([stream]))
    const resources = doc.context.register(doc.context.obj({}))
    for (const p of doc.getPages()) {
      p.node.set(N('Contents'), contents)
      p.node.set(N('Resources'), resources)
    }

    const { bytes, flattened } = await flattenForms(await doc.save())
    expect(flattened).toBe(3)
    expect((await inspectDocument(bytes)).safety?.hasForm).toBe(false)
    expect(await pageTexts(bytes)).toEqual(['', 'Shown', '', 'Shared', '', ''])
    const task = getDocument({
      data: bytes.slice(), useSystemFonts: false, standardFontDataUrl: `${process.cwd()}/node_modules/pdfjs-dist/standard_fonts/`,
    })
    try {
      const pdf = await task.promise
      const ink = []
      for (let i = 1; i <= pdf.numPages; i++) {
        const p = await pdf.getPage(i)
        const viewport = p.getViewport({ scale: 1 })
        const canvas = new Canvas(viewport.width, viewport.height)
        await p.render({ canvas: canvas as unknown as HTMLCanvasElement, viewport }).promise
        const pixels = canvas.getContext('2d').getImageData(0, 0, canvas.width, canvas.height)
        ink.push(pixels.data.some(c => c < 128))
      }
      expect(ink).toEqual([false, true, false, true, false, false])
    } finally { await task.destroy() }
  })

  it('drops a hidden merged field/widget without an appearance and keeps unrelated annotations', async () => {
    const doc = await PDFDocument.create()
    const page = doc.addPage()
    const ctx = doc.context
    const field = ctx.register(ctx.obj({
      Type: 'Annot', Subtype: 'Widget', FT: 'Tx', T: PDFString.of('Hidden'), V: PDFString.of('Omitted'),
      Rect: [10, 10, 150, 50], F: AnnotationFlags.Hidden,
    }))
    const note = ctx.register(ctx.obj({ Type: 'Annot', Subtype: 'Text', Rect: [10, 80, 30, 100], Contents: PDFString.of('Note') }))
    page.node.set(N('Annots'), ctx.obj([field, note]))
    doc.catalog.set(N('AcroForm'), ctx.obj({ Fields: [field] }))
    const { bytes } = await flattenForms(await doc.save())
    expect(await pageTexts(bytes)).toEqual([''])
    const annots = (await PDFDocument.load(bytes)).getPage(0).node.Annots()!
    expect(annots.size()).toBe(1)
    expect(annots.lookup(0, PDFDict).get(N('Subtype'))).toBe(N('Text'))
  })

  it('stops when flattening would discard conditional field visibility', async () => {
    const doc = await PDFDocument.load(await formPdf())
    doc.getForm().getTextField('notes').acroField.getWidgets()[0]!.setFlag(AnnotationFlags.ToggleNoView)
    await expect(flattenForms(await doc.save())).rejects.toThrow(/visibility/)
  })

  it('refuses PDFs with no fields or with XFA', async () => {
    await expect(flattenForms(await makePdf({ pages: 1 }))).rejects.toThrow(/no form fields/)
    const doc = await PDFDocument.load(await formPdf())
    doc.catalog.lookupMaybe(N('AcroForm'), PDFDict)?.set(N('XFA'), PDFString.of('packet'))
    await expect(flattenForms(await doc.save())).rejects.toThrow(/XFA/)
  })

  it('reports a signed-looking PDF as signed', async () => {
    const res = await flattenForms(await makeSignedLikePdf()).catch((e: unknown) => e as Error)
    // pdf-lib may refuse an appearance-less signature widget; either outcome
    // is acceptable as long as it never claims "not signed".
    if (res instanceof Error) expect(res).toBeInstanceOf(ValidationError)
    else expect(res.signed).toBe(true)
  })
})

// -------------------------------------------------------------- attachments

async function attachmentPdf(): Promise<Uint8Array> {
  const doc = await PDFDocument.create()
  const font = await doc.embedFont(StandardFonts.Helvetica)
  const page = doc.addPage([300, 300])
  page.drawText('Attached', { x: 20, y: 260, size: 18, font })
  const ctx = doc.context
  const payload = new TextEncoder().encode('synthetic attachment bytes')
  const stream = ctx.register(ctx.flateStream(payload))
  const spec = ctx.register(ctx.obj({
    Type: 'Filespec',
    F: PDFString.of('reports/q1 notes.txt'),
    UF: PDFString.of('reports/q1 notes.txt'),
    Desc: PDFString.of('Quarterly notes'),
    EF: { F: stream, UF: stream },
  }))
  const tree = ctx.register(ctx.obj({ Names: [PDFString.of('reports/q1 notes.txt'), spec] }))
  doc.catalog.set(N('Names'), ctx.obj({ EmbeddedFiles: tree }))
  // The same filespec is also referenced by a file-attachment annotation.
  const annot = ctx.register(ctx.obj({ Type: 'Annot', Subtype: 'FileAttachment', Rect: [20, 20, 60, 60], FS: spec, Contents: PDFString.of('q1 notes.txt') }))
  page.node.set(N('Annots'), ctx.obj([annot]))
  return doc.save()
}

describe('attachments', () => {
  it('extracts the embedded bytes once, with a download-safe name', async () => {
    const files = await extractAttachments(await attachmentPdf())
    expect(files).toHaveLength(1)
    expect(files[0]!.name).toBe('q1 notes.txt')
    expect(files[0]!.type).toBe('text/plain')
    expect(new TextDecoder().decode(files[0]!.bytes)).toBe('synthetic attachment bytes')
  })

  it('inspect lists the attachment once', async () => {
    const report = await inspectDocument(await attachmentPdf())
    expect(report.attachments).toHaveLength(1)
    expect(report.attachments[0]).toMatchObject({ name: 'reports/q1 notes.txt', description: 'Quarterly notes', from: 'library' })
    expect(report.attachments[0]!.size).toBe('synthetic attachment bytes'.length)
  })

  it('refuses a PDF with no attachments', async () => {
    await expect(extractAttachments(await makePdf({ pages: 1 }))).rejects.toThrow(/no attached files/)
  })

  it('sanitises names and guesses types', () => {
    expect(sanitizeAttachmentName('a/b\\c:d?.txt', 'x')).toBe('c_d_.txt')
    expect(sanitizeAttachmentName('...', 'fallback')).toBe('fallback')
    expect(sanitizeAttachmentName('', 'fallback-2')).toBe('fallback-2')
    expect(mimeForName('photo.JPG')).toBe('image/jpeg')
    expect(mimeForName('data.bin')).toBe('application/octet-stream')
    expect(mimeForName('noext')).toBe('application/octet-stream')
  })

  it('round-trips doc.attach files', async () => {
    const doc = await PDFDocument.create()
    doc.addPage([200, 200])
    await doc.attach(new TextEncoder().encode('hello'), 'greeting.txt', { mimeType: 'text/plain' })
    const files = await extractAttachments(await doc.save())
    expect(files.map(f => f.name)).toEqual(['greeting.txt'])
    expect(new TextDecoder().decode(files[0]!.bytes)).toBe('hello')
  })

  it('keeps markup attachments byte-for-byte but offers them as downloads, not web pages', async () => {
    const doc = await PDFDocument.create()
    doc.addPage()
    const names = ['index.HTML', 'example.htm', 'drawing.svg', 'notes.xml']
    const data = new TextEncoder().encode('<title>Example</title>')
    for (const name of names) await doc.attach(data, name)
    const files = await extractAttachments(await doc.save())
    expect(files.map(f => f.name).sort()).toEqual(names.sort())
    for (const file of files) {
      expect(file.type).toBe('application/octet-stream')
      expect(file.bytes).toEqual(data)
    }
  })
})

// -------------------------------------------------------------------- fonts

async function mixedPdf(): Promise<Uint8Array> {
  const doc = await PDFDocument.create()
  const helv = await doc.embedFont(StandardFonts.Helvetica)
  const times = await doc.embedFont(StandardFonts.TimesRoman)
  const p1 = doc.addPage([595.28, 841.89])
  p1.drawText('One', { x: 20, y: 800, size: 18, font: helv })
  const p2 = doc.addPage([612, 792])
  p2.drawText('Two', { x: 20, y: 760, size: 18, font: times })
  p2.setRotation(degrees(90))
  const p3 = doc.addPage([595.28, 841.89])
  p3.drawText('Three', { x: 20, y: 800, size: 18, font: helv })
  doc.setTitle('Mixed')
  return doc.save()
}

describe('inspectDocument', () => {
  it('reports pages, sizes, rotation and fonts', async () => {
    const report = await inspectDocument(await mixedPdf())
    expect(report.pageCount).toBe(3)
    expect(report.encrypted).toBe(false)
    expect(report.permissions.print).toBe(true)
    expect(report.pdfVersion).toBe('1.7')
    expect(report.pages[1]).toMatchObject({ rotation: 90, width: 612, height: 792 })
    const sizes = summarizePageSizes(report.pages)
    // Page 2 is Letter rotated to landscape display; A4 appears twice.
    expect(sizes[0]).toMatchObject({ name: 'A4', count: 2 })
    expect(sizes[1]).toMatchObject({ name: 'Letter', count: 1, width: 792, height: 612 })
    const fonts = new Map(report.fonts.map(f => [f.baseFont, f]))
    expect(fonts.get('Helvetica')).toMatchObject({ subtype: 'Type1', embedded: false, pages: [1, 3] })
    expect(fonts.get('Times-Roman')).toMatchObject({ pages: [2] })
    expect(report.metadata.title).toBe('Mixed')
  })

  it('reads safety flags from the rich fixture', async () => {
    const report = await inspectDocument(await makeRichPdf())
    expect(report.safety).toMatchObject({ hasForm: true, hasOutline: true, internalLinks: 1 })
    expect(report.forms).toContainEqual(expect.objectContaining({ name: 'synthetic.field', type: 'text', value: 'filled' }))
  })

  it('formats a readable report', async () => {
    const text = formatDocumentReport(await inspectDocument(await mixedPdf()), 'mixed.pdf')
    expect(text).toContain('Report for mixed.pdf')
    expect(text).toContain('A4 — 595.28 × 841.89 pt — 2 pages (1, 3)')
    expect(text).toContain('Helvetica (Type1) — not embedded — 1, 3')
    expect(text).toContain('Rotated 90°: pages 2')
    expect(text).toContain('No encryption found')
    expect(text).toContain('Title: Mixed')
  })

  it('reads permission bits from an encrypted file structure without decrypting', async () => {
    // Minimal classic-xref PDF whose trailer carries an /Encrypt dict with
    // /P -8 (print bit clear, the rest set) and /R 3.
    const objs = [
      '<< /Type /Catalog /Pages 2 0 R >>',
      '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
      '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 200 200] >>',
      '<< /Filter /Standard /V 2 /R 3 /Length 128 /O <00> /U <00> /P -8 >>',
    ]
    let s = '%PDF-1.4\n'
    const offsets: number[] = []
    objs.forEach((o, i) => { offsets.push(s.length); s += `${i + 1} 0 obj\n${o}\nendobj\n` })
    const xref = s.length
    s += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n`
    for (const off of offsets) s += `${String(off).padStart(10, '0')} 00000 n \n`
    s += `trailer\n<< /Size ${objs.length + 1} /Root 1 0 R /Encrypt 4 0 R /ID [<0000> <0000>] >>\nstartxref\n${xref}\n%%EOF\n`
    const report = await inspectDocument(new TextEncoder().encode(s))
    expect(report.encrypted).toBe(true)
    expect(report.pageCount).toBe(1)
    expect(report.pages[0]).toMatchObject({ width: 200, height: 200 })
    expect(report.permissions).toMatchObject({ encrypted: true, revision: 3, print: false, copy: true, modify: true })
    expect(report.forms).toEqual([])
    expect(formatDocumentReport(report)).toContain('password-protected')
  })
})

// ------------------------------------------------------------------- images

const fx = (n: string) => new Uint8Array(readFileSync(`${process.cwd()}/tests/fixtures/${n}`))

function parsePng(bytes: Uint8Array): { width: number; height: number; colorType: number; pixels: Uint8Array } {
  expect([...bytes.subarray(0, 8)]).toEqual([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])
  let at = 8
  let width = 0, height = 0, colorType = -1
  const idat: Uint8Array[] = []
  while (at < bytes.length) {
    const len = new DataView(bytes.buffer, at).getUint32(0)
    const type = new TextDecoder().decode(bytes.subarray(at + 4, at + 8))
    const data = bytes.subarray(at + 8, at + 8 + len)
    if (type === 'IHDR') { const v = new DataView(data.buffer, data.byteOffset); width = v.getUint32(0); height = v.getUint32(4); colorType = data[9]! }
    if (type === 'IDAT') idat.push(data)
    at += 12 + len
  }
  const channels = colorType === 6 ? 4 : colorType === 2 ? 3 : 1
  const raw = unzlibSync(Uint8Array.from(idat.flatMap(d => [...d])))
  const pixels = new Uint8Array(width * height * channels)
  for (let y = 0; y < height; y++) {
    expect(raw[y * (width * channels + 1)]).toBe(0)
    pixels.set(raw.subarray(y * (width * channels + 1) + 1, (y + 1) * (width * channels + 1)), y * width * channels)
  }
  return { width, height, colorType, pixels }
}

// Adds a raw image XObject with the given dict entries and (encoded) stream
// bytes to a one-page document, referenced from the page resources.
async function rawImagePdf(dict: Record<string, unknown>, bytes: Uint8Array): Promise<Uint8Array> {
  const doc = await PDFDocument.create()
  const page = doc.addPage([200, 200])
  const ctx = doc.context
  const stream = ctx.register(PDFRawStream.of(ctx.obj({ Type: 'XObject', Subtype: 'Image', ...dict }) as PDFDict, bytes))
  page.node.set(N('Resources'), ctx.obj({ XObject: { Im1: stream } }))
  return doc.save({ useObjectStreams: false })
}

describe('extractImages', () => {
  it('saves a JPEG with its original bytes', async () => {
    const jpeg = fx('landscape-orient1.jpg')
    const doc = await PDFDocument.create()
    const page = doc.addPage([300, 200])
    const img = await doc.embedJpg(jpeg)
    page.drawImage(img, { x: 0, y: 0, width: 300, height: 200 })
    const { files, skipped } = await extractImages(await doc.save())
    expect(skipped).toBe(0)
    expect(files).toHaveLength(1)
    expect(files[0]).toMatchObject({ name: 'image-01.jpg', type: 'image/jpeg' })
    expect(files[0]!.bytes).toEqual(jpeg)
  })

  it('saves a Flate RGB image as PNG pixels', async () => {
    const rgb = Uint8Array.from([255, 0, 0, 0, 255, 0, 0, 0, 255, 255, 255, 255])
    const bytes = await rawImagePdf(
      { Width: 2, Height: 2, ColorSpace: 'DeviceRGB', BitsPerComponent: 8, Filter: 'FlateDecode' },
      zlibSync(rgb),
    )
    const { files } = await extractImages(bytes)
    expect(files).toHaveLength(1)
    const png = parsePng(files[0]!.bytes)
    expect(png).toMatchObject({ width: 2, height: 2, colorType: 2 })
    expect(png.pixels).toEqual(rgb)
  })

  it('undoes PNG row predictors in Flate images', async () => {
    // Filter type 1 (Sub) per row for a 2x1 RGB image: second pixel stored
    // as its difference from the first.
    const predicted = Uint8Array.from([1, 100, 110, 120, 10, 10, 10])
    const bytes = await rawImagePdf(
      { Width: 2, Height: 1, ColorSpace: 'DeviceRGB', BitsPerComponent: 8, Filter: 'FlateDecode', DecodeParms: { Predictor: 12, Colors: 3, BitsPerComponent: 8, Columns: 2 } },
      zlibSync(predicted),
    )
    const { files } = await extractImages(bytes)
    expect(parsePng(files[0]!.bytes).pixels).toEqual(Uint8Array.from([100, 110, 120, 110, 120, 130]))
  })

  it('expands 1-bit gray rows byte-wise, and image masks paint black', async () => {
    const gray = await rawImagePdf(
      { Width: 8, Height: 1, ColorSpace: 'DeviceGray', BitsPerComponent: 1, Filter: 'FlateDecode' },
      zlibSync(Uint8Array.from([0b01010101])),
    )
    expect(parsePng((await extractImages(gray)).files[0]!.bytes).pixels)
      .toEqual(Uint8Array.from([0, 255, 0, 255, 0, 255, 0, 255]))
    const mask = await rawImagePdf(
      { Width: 4, Height: 1, BitsPerComponent: 1, ImageMask: true, Filter: 'FlateDecode' },
      zlibSync(Uint8Array.from([0b10100000])),
    )
    expect(parsePng((await extractImages(mask)).files[0]!.bytes).pixels)
      .toEqual(Uint8Array.from([0, 255, 0, 255]))
  })

  it('expands indexed colours through the palette', async () => {
    const doc = await PDFDocument.create()
    const page = doc.addPage([200, 200])
    const ctx = doc.context
    const palette = ctx.register(ctx.flateStream(Uint8Array.from([10, 20, 30, 200, 210, 220])))
    const stream = ctx.register(PDFRawStream.of(
      ctx.obj({ Type: 'XObject', Subtype: 'Image', Width: 2, Height: 1, BitsPerComponent: 8, Filter: 'FlateDecode', ColorSpace: ['Indexed', 'DeviceRGB', 1, palette] }) as PDFDict,
      zlibSync(Uint8Array.from([0, 1])),
    ))
    page.node.set(N('Resources'), ctx.obj({ XObject: { Im1: stream } }))
    const { files } = await extractImages(await doc.save({ useObjectStreams: false }))
    expect(parsePng(files[0]!.bytes).pixels).toEqual(Uint8Array.from([10, 20, 30, 200, 210, 220]))
  })

  it('applies a soft mask as alpha', async () => {
    const doc = await PDFDocument.create()
    const page = doc.addPage([200, 200])
    const ctx = doc.context
    const smask = ctx.register(PDFRawStream.of(
      ctx.obj({ Type: 'XObject', Subtype: 'Image', Width: 2, Height: 1, ColorSpace: 'DeviceGray', BitsPerComponent: 8, Filter: 'FlateDecode' }) as PDFDict,
      zlibSync(Uint8Array.from([128, 255])),
    ))
    const stream = ctx.register(PDFRawStream.of(
      ctx.obj({ Type: 'XObject', Subtype: 'Image', Width: 2, Height: 1, ColorSpace: 'DeviceRGB', BitsPerComponent: 8, Filter: 'FlateDecode', SMask: smask }) as PDFDict,
      zlibSync(Uint8Array.from([255, 0, 0, 0, 255, 0])),
    ))
    page.node.set(N('Resources'), ctx.obj({ XObject: { Im1: stream } }))
    const res = await extractImages(await doc.save({ useObjectStreams: false }))
    expect(res.masked).toBe(0)
    const png = parsePng(res.files[0]!.bytes)
    expect(png.colorType).toBe(6)
    expect(png.pixels).toEqual(Uint8Array.from([255, 0, 0, 128, 0, 255, 0, 255]))
  })

  it('converts CMYK samples to RGB', async () => {
    const bytes = await rawImagePdf(
      { Width: 2, Height: 1, ColorSpace: 'DeviceCMYK', BitsPerComponent: 8, Filter: 'FlateDecode' },
      zlibSync(Uint8Array.from([0, 0, 0, 0, 255, 0, 0, 0])),
    )
    expect(parsePng((await extractImages(bytes)).files[0]!.bytes).pixels)
      .toEqual(Uint8Array.from([255, 255, 255, 0, 255, 255]))
  })

  it('saves JPX codestreams as .jp2 and counts CCITT as skipped', async () => {
    const jpx = await rawImagePdf(
      { Width: 1, Height: 1, ColorSpace: 'DeviceRGB', BitsPerComponent: 8, Filter: 'JPXDecode' },
      Uint8Array.from([0, 0, 0, 12, 106, 80, 64, 2]),
    )
    const one = await extractImages(jpx)
    expect(one.files[0]).toMatchObject({ name: 'image-01.jp2', type: 'image/jp2' })
    expect(one.files[0]!.bytes).toEqual(Uint8Array.from([0, 0, 0, 12, 106, 80, 64, 2]))
    const ccitt = await rawImagePdf(
      { Width: 8, Height: 1, ColorSpace: 'DeviceGray', BitsPerComponent: 1, Filter: 'CCITTFaxDecode' },
      Uint8Array.from([0xff]),
    )
    const two = await extractImages(ccitt)
    expect(two.files).toEqual([])
    expect(two.skipped).toBe(1)
  })

  it('finds nothing in a text-only PDF', async () => {
    const res = await extractImages(await makePdf({ pages: 1 }))
    expect(res).toMatchObject({ files: [], skipped: 0 })
  })

  it('encodePng writes a decodable PNG', () => {
    const png = encodePng(Uint8Array.from([9, 8, 7]), 1, 1, 2)
    const parsed = parsePng(png)
    expect(parsed.width).toBe(1)
    expect(parsed.pixels).toEqual(Uint8Array.from([9, 8, 7]))
  })
})

// --------------------------------------------------------------------- text

describe('text assembly', () => {
  const item = (str: string, x: number, y: number, eol = false, size = 12) => ({ str, transform: [size, 0, 0, size, x, y], width: str.length * size * 0.6, hasEOL: eol })

  it('groups by baseline, inserts spaces for gaps, honours EOL', () => {
    // Deliberately out of order.
    const text = assemblePageText([
      item('world', 95, 700),
      item('Hello', 50, 700),
      item('again', 50, 680, true),
      item('next', 50, 640),
    ])
    expect(text).toBe('Hello world\nagain\n\nnext')
  })

  it('falls back to plain joining without transforms', () => {
    expect(assemblePageText([{ str: 'a' }, { str: 'b', hasEOL: true }, { str: 'c' }])).toBe('ab\nc')
  })

  it('keeps OCR words in displayed reading order on a quarter-turned page', () => {
    const word = (str: string, x: number, y: number) => ({ str, transform: [0, 12, -12, 0, x, y], width: 30 })
    expect(assemblePageText([word('one', 100, 10), word('two', 99, 50), word('three', 115, 10)], 90))
      .toBe('one two\nthree')
  })

  it('builds a document with or without page markers', () => {
    expect(buildTextDocument([{ index: 0, text: 'one' }, { index: 2, text: 'three' }], true))
      .toBe('--- Page 1 ---\none\n\n--- Page 3 ---\nthree\n')
    expect(buildTextDocument([{ index: 0, text: 'one' }], false)).toBe('one\n')
  })

  it('formats page ranges and names common sizes', () => {
    expect(formatPageNumbers([1, 2, 3, 5, 7, 8])).toBe('1–3, 5, 7–8')
    expect(commonSizeName(595.28, 841.89)).toBe('A4')
    expect(commonSizeName(841.89, 595.28)).toBe('A4')
    expect(commonSizeName(300, 300)).toBeUndefined()
  })
})
