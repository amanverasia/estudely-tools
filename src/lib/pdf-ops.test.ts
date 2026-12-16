import { describe, expect, it } from 'vitest'
import { PDFDocument, PDFName } from 'pdf-lib'
import { merge, pageCount, readPdf, rotatePages, selectPages, splitPdf, stripInfo } from './pdf-ops'
import { CorruptPdfError, EncryptedPdfError } from './errors'
import { makePdf, pageRotations, pageTexts } from '../test/fixtures'

// Minimal classic-xref PDF with an /Encrypt entry in the trailer. pdf-lib
// (which writes xref streams, so string-patching its output is unreliable)
// refuses to load it without ignoreEncryption.
function encryptedFixture(): Uint8Array {
  const objs = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 200 200] >>',
    '<< /Filter /Standard /V 1 /R 2 /O <0000000000000000000000000000000000000000000000000000000000000000> /U <0000000000000000000000000000000000000000000000000000000000000000> /P -4 >>',
  ]
  let s = '%PDF-1.4\n'
  const offsets: number[] = []
  objs.forEach((o, i) => { offsets.push(s.length); s += `${i + 1} 0 obj\n${o}\nendobj\n` })
  const xref = s.length
  s += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n`
  for (const off of offsets) s += `${String(off).padStart(10, '0')} 00000 n \n`
  s += `trailer\n<< /Size ${objs.length + 1} /Root 1 0 R /Encrypt 4 0 R /ID [<00000000000000000000000000000000> <00000000000000000000000000000000>] >>\nstartxref\n${xref}\n%%EOF\n`
  return new TextEncoder().encode(s)
}

describe('pdf-ops', () => {
  it('pageCount', async () => expect(await pageCount(await makePdf({ pages: 4 }))).toBe(4))

  it('merge keeps file order and page order', async () => {
    const out = await merge([await makePdf({ pages: 2 }), await makePdf({ pages: 1 })])
    expect(await pageTexts(out)).toEqual(['Page 1', 'Page 2', 'Page 1'])
  })

  it('selectPages extracts and reorders by index', async () => {
    const out = await selectPages(await makePdf({ pages: 4 }), [3, 0, 2])
    expect(await pageTexts(out)).toEqual(['Page 4', 'Page 1', 'Page 3'])
  })

  it('selectPages refuses an empty selection', async () => {
    await expect(selectPages(await makePdf(), [])).rejects.toThrow(/at least one page/i)
  })

  it('splitPdf returns one document per group', async () => {
    const parts = await splitPdf(await makePdf({ pages: 5 }), [[0, 1], [2], [3, 4]])
    expect(await Promise.all(parts.map(pageTexts))).toEqual([['Page 1', 'Page 2'], ['Page 3'], ['Page 4', 'Page 5']])
  })

  it('rotatePages adds to the existing rotation, mod 360, only on chosen pages', async () => {
    const out = await rotatePages(await makePdf({ pages: 3, rotations: [0, 90, 270] }), [1, 2], 90)
    expect(await pageRotations(out)).toEqual([0, 180, 0])
  })

  it('preserves page size', async () => {
    const out = await selectPages(await makePdf({ pages: 1, size: [300, 500] }), [0])
    const p = (await PDFDocument.load(out)).getPage(0)
    expect([p.getWidth(), p.getHeight()]).toEqual([300, 500])
  })

  it('fixture really is refused by pdf-lib as encrypted', async () => {
    await expect(PDFDocument.load(encryptedFixture())).rejects.toThrow(/encrypted/i)
  })

  it('throws EncryptedPdfError for encrypted input (Review Focus #1)', async () => {
    await expect(pageCount(encryptedFixture())).rejects.toBeInstanceOf(EncryptedPdfError)
  })

  it('throws CorruptPdfError for non-PDF bytes', async () => {
    await expect(pageCount(new TextEncoder().encode('hello, not a pdf'))).rejects.toBeInstanceOf(CorruptPdfError)
  })
})

describe('stripInfo', () => {
  it('drops title, author, producer and XMP, keeps every page', async () => {
    const doc = await PDFDocument.load(await makePdf({ pages: 2, marker: true }))
    doc.setProducer('Some Tool')
    const xmp = doc.context.stream('<x:xmpmeta>ESDY-XMP-MARK</x:xmpmeta>', { Type: 'Metadata', Subtype: 'XML' })
    doc.catalog.set(PDFName.of('Metadata'), doc.context.register(xmp))
    const input = await doc.save()
    expect(Buffer.from(input).toString('latin1')).toContain('ESDY-XMP-MARK')
    const out = await stripInfo(input)
    const back = await PDFDocument.load(out, { updateMetadata: false })
    expect(back.getTitle()).toBeUndefined()
    expect(back.getAuthor()).toBeUndefined()
    expect(back.getProducer()).toBeUndefined()
    expect(back.catalog.get(PDFName.of('Metadata'))).toBeUndefined()
    expect(Buffer.from(out).toString('latin1')).not.toContain('ESDY-XMP-MARK')
    expect(await pageTexts(out)).toHaveLength(2)
  })
})

describe('rotatePages range', () => {
  it('names a page the file does not have', async () => {
    await expect(rotatePages(await makePdf({ pages: 2 }), [2], 90)).rejects.toThrow(/Page 3 doesn't exist: this PDF has 2 pages/)
  })
})

describe('readPdf and progress', () => {
  it('reads the page count and the safety report in one parse and hands the bytes back', async () => {
    const bytes = await makePdf({ pages: 3 })
    const r = await readPdf(bytes)
    expect(r.pageCount).toBe(3)
    expect(r.safety.signed).toBe(false)
    expect(r.bytes).toBe(bytes)
  })
  it('merge and split report each finished file and part', async () => {
    const seen: number[][] = []
    await merge([await makePdf({ pages: 1 }), await makePdf({ pages: 2 }), await makePdf({ pages: 1 })], (d, t) => seen.push([d, t]))
    expect(seen).toEqual([[0, 3], [1, 3], [2, 3], [3, 3]])
    const parts: number[][] = []
    await splitPdf(await makePdf({ pages: 3 }), [[0], [1], [2]], (d, t) => parts.push([d, t]))
    expect(parts).toEqual([[1, 3], [2, 3], [3, 3]])
  })
})
