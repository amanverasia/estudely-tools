import { describe, expect, it } from 'vitest'
import { PDFArray, PDFDict, PDFDocument, PDFName, PDFRawStream, type PDFRef, PDFString, decodePDFRawStream } from 'pdf-lib'
import { extractAttachments } from './document-tools'
import { inspectPdf, merge, rotatePages, selectPages, splitPdf } from './pdf-ops'
import { safetyNotices } from './safety-notices'
import { FEATURE_AUTHOR, FEATURE_TITLE, FIELD_PAGE_HEX, LEAK_MARKER, LINK_URL, NOTE_TEXT, makeFeaturePdf, makeMultiPageFieldPdf, makePdf, makeRichPdf, makeSignedLikePdf, pageTexts } from '../test/fixtures'

const N = PDFName.of
async function annotsOf(bytes: Uint8Array, page = 0) {
  const doc = await PDFDocument.load(bytes)
  const arr = doc.getPage(page).node.lookupMaybe(N('Annots'), PDFArray)
  const out: PDFDict[] = []
  for (let i = 0; i < (arr?.size() ?? 0); i++) out.push(arr!.lookup(i, PDFDict))
  return { doc, annots: out }
}
const sub = (d: PDFDict) => String(d.get(N('Subtype')))
const uri = (d: PDFDict) => (d.lookupMaybe(N('A'), PDFDict)?.lookup(N('URI')) as PDFString | undefined)?.decodeText()
const noteText = (d: PDFDict) => (d.lookup(N('Contents')) as PDFString).decodeText()
// Pages in the file's object table: a leaked orphan page would show up here.
const pageObjects = (doc: PDFDocument) => doc.context.enumerateIndirectObjects().filter(([, o]) => o instanceof PDFDict && String(o.get(N('Type'))) === '/Page').length

const NONE = { hasForm: false, internalLinks: 0, hasOutline: false, signed: false, hasScripts: false, hasAttachments: false, hasTags: false, hasLayers: false, hasXfa: false, hasPageLabels: false }

describe('inspectPdf', () => {
  it('finds the form, internal link, outline; no signature', async () => {
    expect(await inspectPdf(await makeRichPdf())).toEqual({ ...NONE, hasForm: true, internalLinks: 1, hasOutline: true })
  })
  it('plain PDF reports nothing', async () => {
    expect(await inspectPdf(await makePdf())).toEqual(NONE)
  })
  it('detects a filled signature (ByteRange) but not an empty signature field', async () => {
    expect((await inspectPdf(await makeSignedLikePdf())).signed).toBe(true)
    expect((await inspectPdf(await makeSignedLikePdf({ filled: false }))).signed).toBe(false)
  })
})

describe('what survives page operations', () => {
  it.each(['document', 'annotation', 'both', 'catalog AF', 'page AF'])('omits %s attachments as announced, without changing other annotations', async origin => {
    const source = await PDFDocument.load(await makeRichPdf())
    const ctx = source.context, page = source.getPage(0)
    const file = ctx.register(ctx.stream(LEAK_MARKER, { Type: 'EmbeddedFile' }))
    const name = PDFString.of('sample.txt')
    const spec = ctx.register(ctx.obj({ Type: 'Filespec', F: name, EF: { F: file } }))
    if (origin === 'document' || origin === 'both') source.catalog.set(N('Names'), ctx.obj({ EmbeddedFiles: { Names: [name, spec] } }))
    if (origin === 'catalog AF') source.catalog.set(N('AF'), ctx.obj([spec]))
    if (origin === 'page AF') page.node.set(N('AF'), ctx.obj([spec]))
    if (origin === 'annotation' || origin === 'both') {
      const attachment = ctx.register(ctx.obj({ Type: 'Annot', Subtype: 'FileAttachment', Rect: [1, 1, 10, 10], FS: spec }))
      const popup = ctx.register(ctx.obj({ Type: 'Annot', Subtype: 'Popup', Rect: [1, 1, 20, 20], Parent: attachment }))
      const arr = page.node.Annots()!
      arr.insert(0, attachment)
      arr.insert(1, popup)
      arr.lookup(arr.size() - 1, PDFDict).set(N('IRT'), attachment)
      if (origin === 'both') {
        arr.lookup(arr.size() - 1, PDFDict).set(N('AF'), ctx.obj([spec]))
        arr.push(ctx.register(ctx.obj({ Type: 'Annot', Subtype: 'Link', Rect: [5, 5, 20, 20], A: { S: 'GoToE', F: spec, D: [0, 'Fit'] } })))
      }
      page.node.set(N('Annots'), ctx.register(arr))
    }
    const input = await source.save()
    expect((await extractAttachments(input)).map(f => f.name)).toEqual(['sample.txt'])
    const safety = await inspectPdf(input)
    expect(safetyNotices('extract', [{ name: 'test.pdf', safety }]).join(' ')).toMatch(/attached files .*not copied/)

    const output = await selectPages(input, [0, 2])
    await expect(extractAttachments(output)).rejects.toThrow(/no attached files/)
    expect((await inspectPdf(output)).hasAttachments).toBe(false)
    expect(Buffer.from(output).toString('latin1')).not.toContain(LEAK_MARKER)
    const { doc, annots } = await annotsOf(output)
    expect(annots.map(sub)).toEqual(['/Widget', '/Link', '/Link', '/Text', ...(origin === 'both' ? ['/Link'] : [])])
    if (origin === 'both') expect(annots[4]!.has(N('A'))).toBe(false)
    expect(uri(annots[1]!)).toBe(LINK_URL)
    expect(annots[2]!.lookup(N('Dest'), PDFArray).get(0)).toBe(doc.getPage(1).ref)
    expect(noteText(annots[3]!)).toBe(NOTE_TEXT)
  })

  it('extract keeping page 1: web link and note kept; link to dropped page and form fields inert; no orphan pages', async () => {
    const out = await selectPages(await makeRichPdf(), [0])
    const { doc, annots } = await annotsOf(out)
    expect(annots.map(sub).sort()).toEqual(['/Link', '/Link', '/Text', '/Widget'])
    expect(annots.filter(a => sub(a) === '/Link').map(a => uri(a) ?? 'no-uri').sort()).toEqual([LINK_URL, 'no-uri'])
    expect(annots.every(a => !a.has(N('Dest')))).toBe(true)
    expect(annots.filter(a => sub(a) === '/Text').map(noteText)).toEqual([NOTE_TEXT])
    expect(doc.catalog.has(N('AcroForm'))).toBe(false) // fields are no longer fillable
    expect(doc.catalog.has(N('Outlines'))).toBe(false)
    expect(doc.getPageCount()).toBe(1)
    expect(pageObjects(doc)).toBe(1)
    expect(await pageTexts(out)).toEqual(['Rich 1'])
  })

  it('delete page 3 keeps no trace of its content through the link to it', async () => {
    const out = await selectPages(await makeRichPdf(), [0, 1])
    expect(pageObjects(await PDFDocument.load(out))).toBe(2)
    expect(new TextDecoder('latin1').decode(out)).not.toContain('Rich 3')
  })

  it('a link survives when its target page is in the output', async () => {
    const out = await selectPages(await makeRichPdf(), [0, 2])
    const { doc, annots } = await annotsOf(out)
    const jump = annots.find(a => a.has(N('Dest')))!
    const target = (jump.lookup(N('Dest')) as PDFArray).get(0) as PDFRef
    expect(target).toBe(doc.getPage(1).ref)
    expect(pageObjects(doc)).toBe(2)
  })

  it('reorder (all pages, new order) keeps links valid', async () => {
    const out = await selectPages(await makeRichPdf(), [2, 1, 0])
    const { doc, annots } = await annotsOf(out, 2)
    const target = ((annots.find(a => a.has(N('Dest')))!).lookup(N('Dest')) as PDFArray).get(0) as PDFRef
    expect(target).toBe(doc.getPage(0).ref)
    expect(await pageTexts(out)).toEqual(['Rich 3', 'Rich 2', 'Rich 1'])
  })

  it('merge keeps web links and notes of every file; no orphan pages', async () => {
    const out = await merge([await makeRichPdf(), await makeRichPdf()])
    const second = await annotsOf(out, 3)
    expect(second.annots.map(sub).sort()).toEqual(['/Link', '/Link', '/Text', '/Widget'])
    expect(second.annots.some(a => uri(a) === LINK_URL)).toBe(true)
    expect(pageObjects(second.doc)).toBe(6)
  })

  it('split: every part keeps what applies, and the source is restored for later parts', async () => {
    const parts = await splitPdf(await makeRichPdf(), [[0], [0, 2], [1]])
    expect(parts).toHaveLength(3)
    for (const [i, expected] of [1, 2, 1].entries()) expect(pageObjects(await PDFDocument.load(parts[i]!))).toBe(expected)
    const second = await annotsOf(parts[1]!)
    expect(second.annots.some(a => a.has(N('Dest')))).toBe(true) // 2nd part contains page 3
    expect((await annotsOf(parts[0]!)).annots.some(a => a.has(N('Dest')))).toBe(false)
  })

  // A field with widgets on several pages: kept widget -> /Parent -> /Kids ->
  // removed page's widget -> /P -> removed page. Also /Next and /AA GoTo chains.
  // Every stream in the file, decoded: content streams are Flate-compressed.
  const streamText = (b: Uint8Array) => {
    const doc = PDFDocument.load(b)
    return doc.then(d => d.context.enumerateIndirectObjects()
      .map(([, o]) => (o instanceof PDFRawStream ? new TextDecoder('latin1').decode(decodePDFRawStream(o).decode()) : ''))
      .join('\n'))
  }
  it('multi-page form field: delete page 3 ships exactly 2 page objects and none of page 3', async () => {
    const out = await selectPages(await makeMultiPageFieldPdf(), [0, 1])
    const doc = await PDFDocument.load(out)
    expect(doc.getPageCount()).toBe(2)
    expect(pageObjects(doc)).toBe(2)
    expect(await streamText(out)).toContain(FIELD_PAGE_HEX(1))
    expect(await streamText(out)).not.toContain(FIELD_PAGE_HEX(3))
    expect(await pageTexts(out)).toEqual(['Field page 1', 'Field page 2'])
    const { annots } = await annotsOf(out)
    expect(annots.find(a => sub(a) === '/Link')!.lookupMaybe(N('A'), PDFDict)?.lookup(N('URI'))).toBeDefined()
  })

  it('multi-page form field: extract, reorder and split keep only their pages', async () => {
    const src = await makeMultiPageFieldPdf()
    const ext = await selectPages(src, [1])
    expect(pageObjects(await PDFDocument.load(ext))).toBe(1)
    for (const n of [1, 3]) expect(await streamText(ext)).not.toContain(FIELD_PAGE_HEX(n))
    const re = await selectPages(src, [2, 1, 0])
    expect(pageObjects(await PDFDocument.load(re))).toBe(3)
    const parts = await splitPdf(src, [[0], [1, 2]])
    expect(pageObjects(await PDFDocument.load(parts[0]!))).toBe(1)
    expect(pageObjects(await PDFDocument.load(parts[1]!))).toBe(2)
    expect(await streamText(parts[0]!)).not.toContain(FIELD_PAGE_HEX(2))
    expect(await streamText(parts[0]!)).not.toContain(FIELD_PAGE_HEX(3))
    expect(await streamText(parts[1]!)).not.toContain(FIELD_PAGE_HEX(1))
    // the source is restored between parts: the later part still has its widgets
    expect((await annotsOf(parts[1]!)).annots.map(sub)).toEqual(['/Widget'])
  })

  it('backstop: a reference chain the guard does not know about still cannot ship a removed page', async () => {
    const doc = await PDFDocument.load(await makeMultiPageFieldPdf())
    // a private key on page 1 pointing straight at page 3
    doc.getPage(0).node.set(N('XPrivateRef'), doc.getPage(2).ref)
    const out = await selectPages(await doc.save(), [0, 1])
    const res = await PDFDocument.load(out)
    expect(pageObjects(res)).toBe(2)
    expect(await streamText(out)).not.toContain(FIELD_PAGE_HEX(3))
    expect(await pageTexts(out)).toEqual(['Field page 1', 'Field page 2'])
  })

  it('merge of multi-page-field files has no orphan pages', async () => {
    const out = await merge([await makeMultiPageFieldPdf(), await makeMultiPageFieldPdf()])
    expect(pageObjects(await PDFDocument.load(out))).toBe(6)
  })

  it('rotate keeps everything (form, links, note, outline)', async () => {
    const out = await rotatePages(await makeRichPdf(), [0], 90)
    const { doc, annots } = await annotsOf(out)
    expect(annots).toHaveLength(4)
    expect(doc.catalog.has(N('AcroForm'))).toBe(true)
    expect(doc.catalog.has(N('Outlines'))).toBe(true)
    expect(await inspectPdf(out)).toMatchObject({ hasForm: true, internalLinks: 1, hasOutline: true })
  })

  it('a signature is not preserved as valid: it is still present as data but the notice says so', async () => {
    const out = await rotatePages(await makeSignedLikePdf(), [0], 90)
    expect((await inspectPdf(out)).signed).toBe(true) // bytes differ from the signed ones
    expect(out.length).not.toBe((await makeSignedLikePdf()).length)
  })
})

describe('safetyNotices', () => {
  const rich = { ...NONE, hasForm: true, internalLinks: 2, hasOutline: true }
  const signed = { ...NONE, signed: true }
  it('copying tools warn about forms, links and bookmarks', () => {
    const n = safetyNotices('extract', [{ name: 'a.pdf', safety: rich }])
    expect(n).toHaveLength(3)
    expect(n.join(' ')).toMatch(/cannot be filled in/)
    expect(n.join(' ')).toMatch(/bookmarks/)
  })
  it('in-place tools only warn about signatures', () => {
    expect(safetyNotices('rotate', [{ name: 'a.pdf', safety: rich }])).toEqual([])
    const n = safetyNotices('watermark', [{ name: 's.pdf', safety: signed }])
    expect(n).toHaveLength(1)
    expect(n[0]).toContain('s.pdf is signed')
    expect(n[0]).toContain('no longer be validly signed')
    expect(n[0]).toContain('cannot sign documents')
  })
  it('names several files compactly and ignores tools without a PDF output', () => {
    expect(safetyNotices('merge', [{ name: 'a.pdf', safety: signed }, { name: 'b.pdf', safety: signed }])[0]).toContain('a.pdf, b.pdf are signed')
    expect(safetyNotices('pdf-to-images', [{ name: 'a.pdf', safety: signed }])).toEqual([])
    expect(safetyNotices('merge', [{ name: 'a.pdf' }])).toEqual([])
  })
})

describe('safetyNotices for Images to PDF (#46)', () => {
  const imgs = (n: number, type = 'image/jpeg') => Array.from({ length: n }, (_, i) => ({ name: `i${i}.jpg`, type }))
  it('is quiet for a normal drop', () => { expect(safetyNotices('images-to-pdf', imgs(5))).toEqual([]) })
  it('warns above 50 images and says Run is refused above 300', () => {
    expect(safetyNotices('images-to-pdf', imgs(51))[0]).toMatch(/51 images will be read into memory/)
    expect(safetyNotices('images-to-pdf', imgs(301))[0]).toMatch(/301 images is more than the limit of 300/)
  })
  it('mentions animation only for GIF and WebP', () => {
    expect(safetyNotices('images-to-pdf', imgs(1, 'image/gif'))).toEqual(['If a GIF or WebP image is animated, only its first frame is used.'])
    expect(safetyNotices('images-to-pdf', imgs(1, 'image/webp'))).toHaveLength(1)
  })
})

describe('named destinations, scripts and the new-document metadata (#63, #64, #66)', () => {
  const linkInfo = async (bytes: Uint8Array) => {
    const { annots } = await annotsOf(bytes)
    return annots.map(a => {
      const dest = a.lookupMaybe(N('Dest'), PDFArray) ?? a.lookupMaybe(N('A'), PDFDict)?.lookupMaybe(N('D'), PDFArray)
      return { dest: dest ? (dest.get(0) as PDFRef).toString() : null, s: String(a.lookupMaybe(N('A'), PDFDict)?.get(N('S')) ?? '') }
    })
  }

  it('inspectPdf reports scripts, tags, page labels, attachments and layers', async () => {
    expect(await inspectPdf(await makeFeaturePdf())).toMatchObject({ internalLinks: 3, hasScripts: true, hasAttachments: true, hasTags: true, hasLayers: true, hasPageLabels: true, hasXfa: false })
  })

  it('a link by name, by string and by GoTo name follows its page into the copy; the script is gone', async () => {
    const src = await makeFeaturePdf()
    const out = await selectPages(src, [0, 1, 2])
    const doc = await PDFDocument.load(out)
    const [, p2, p3] = doc.getPages().map(p => p.ref.toString())
    const info = await linkInfo(out)
    expect(info.slice(0, 3).map(i => i.dest)).toEqual([p2, p3, p2])
    expect(info).toHaveLength(4)
    expect(info[3]).toEqual({ dest: null, s: '' }) // the JavaScript action was removed with its /A
    const raw = Buffer.from(out).toString('latin1')
    expect(raw).not.toMatch(/JavaScript/)
  })

  it('a named link to a page that is not kept leaves no destination and no bytes of that page', async () => {
    const out = await selectPages(await makeFeaturePdf(), [0, 1]) // page 3 dropped: "p3" has no target
    const doc = await PDFDocument.load(out)
    expect(pageObjects(doc)).toBe(2)
    const info = await linkInfo(out)
    expect(info.map(i => i.dest)).toEqual([doc.getPage(1).ref.toString(), null, doc.getPage(1).ref.toString(), null])
    expect(await pageTexts(out)).toEqual(['Feature page 1', 'Feature page 2'])
  })

  it('copy tools keep title/author of one source, and say Estudely Tools, not pdf-lib', async () => {
    for (const out of [await selectPages(await makeFeaturePdf(), [0]), (await splitPdf(await makeFeaturePdf(), [[0], [1]]))[1]!]) {
      const doc = await PDFDocument.load(out, { updateMetadata: false })
      expect(doc.getTitle()).toBe(FEATURE_TITLE)
      expect(doc.getAuthor()).toBe(FEATURE_AUTHOR)
      expect(doc.getProducer()).toBe('Estudely Tools')
      expect(doc.getCreator()).toBeUndefined()
      expect(Buffer.from(out).toString('latin1')).not.toContain('github.com/Hopding')
    }
  })

  it('merge keeps title/author only when every file agrees', async () => {
    const same = await PDFDocument.load(await merge([await makeFeaturePdf(), await makeFeaturePdf()]), { updateMetadata: false })
    expect(same.getTitle()).toBe(FEATURE_TITLE)
    const other = await PDFDocument.load(await makeFeaturePdf())
    other.setTitle('Different')
    const mixed = await PDFDocument.load(await merge([await makeFeaturePdf(), await other.save()]), { updateMetadata: false })
    expect(mixed.getTitle()).toBeUndefined()
    expect(mixed.getAuthor()).toBe(FEATURE_AUTHOR)
  })

  it('notices: copy tools list what is not copied; in-place tools say scripts are kept; Remove password says signatures break', async () => {
    const safety = await inspectPdf(await makeFeaturePdf())
    const copy = safetyNotices('extract', [{ name: 'f.pdf', safety }])
    expect(copy.join(' ')).toMatch(/accessibility tags, page labels, attached files, layers in f\.pdf are not copied/)
    expect(copy.join(' ')).toMatch(/JavaScript or launch actions\. They are removed/)
    expect(safetyNotices('rotate', [{ name: 'f.pdf', safety }])).toEqual(['f.pdf has JavaScript or launch actions. They are kept in the output and are not run here.'])
    expect(safetyNotices('unlock', [{ name: 'x.pdf' }])[0]).toMatch(/signature will no longer be valid/)
    const many = ['a', 'b', 'c', 'd', 'e'].map(n => ({ name: `${n}.pdf`, safety: { ...NONE, signed: true } }))
    expect(safetyNotices('merge', many)[0]).toContain('a.pdf, b.pdf, c.pdf and 2 more are signed')
  })
})
