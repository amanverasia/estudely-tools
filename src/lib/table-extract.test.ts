import { degrees, PDFDocument, PDFName, PDFNumber, StandardFonts } from 'pdf-lib'
import { getDocument } from 'pdfjs-dist/legacy/build/pdf.mjs'
import { describe, expect, it, vi } from 'vitest'
import { makePdf } from '../test/fixtures'
import { CancelledError, ValidationError } from './errors'
import { extractTable, readTableText, tableCsv, type TableText, WHOLE_PAGE } from './table-extract'

async function read(bytes: Uint8Array) {
  const task = getDocument({ data: bytes, useSystemFonts: false, standardFontDataUrl: `${process.cwd()}/node_modules/pdfjs-dist/standard_fonts/` })
  try {
    const page = await (await task.promise).getPage(1)
    return await readTableText(page, new AbortController().signal)
  } finally { await task.destroy() }
}

describe('table extraction from pdf.js text', () => {
  it('reads one ordinary text run, including its space, and lets the user divide it', async () => {
    const page = await read(await makePdf({ pages: 1 }))
    expect(extractTable(page, WHOLE_PAGE).rows).toEqual([['Page 1']])
    expect(extractTable(page, WHOLE_PAGE, [18]).rows).toEqual([['Page', '1']])
    expect(extractTable(page, { ...WHOLE_PAGE, top: 20 }).rows).toEqual([])
  })

  it('uses page positions rather than source order and leaves a hole for a missing value', async () => {
    const doc = await PDFDocument.create()
    const font = await doc.embedFont(StandardFonts.Helvetica)
    const p = doc.addPage([400, 500])
    const draw = (str: string, x: number, y: number) => p.drawText(str, { x, y, font, size: 12 })
    draw('Outside', 30, 460)
    draw('2.00', 315, 340)
    draw('Item name', 30, 400)
    draw('7', 201, 371)
    draw('Tea', 30, 340)
    draw('Quantity', 160, 400)
    draw('Total', 310, 400)
    draw('Tea, black', 30, 370)
    draw('13.00', 308, 370)
    const page = await read(await doc.save())
    const area = { left: 5, top: 12, right: 90, bottom: 40 }
    const { rows, dividers } = extractTable(page, area)
    expect(rows).toEqual([['Item name', 'Quantity', 'Total'], ['Tea, black', '7', '13.00'], ['Tea', '', '2.00']])
    expect(extractTable(page, area, dividers).rows).toEqual(rows)
    expect(extractTable(page, area, [60]).rows[1]).toEqual(['Tea, black 7', '13.00'])
    expect(extractTable(page, area, []).rows[0]).toEqual(['Item name Quantity Total'])
  })

  it('selects the displayed area on a cropped and rotated page with non-default units', async () => {
    const doc = await PDFDocument.create()
    const p = doc.addPage([400, 500])
    p.setCropBox(20, 30, 300, 400)
    p.setRotation(degrees(90))
    p.node.set(PDFName.of('UserUnit'), PDFNumber.of(2))
    p.drawText('Left', { x: 115, y: 55, size: 14, rotate: degrees(90) })
    p.drawText('Right', { x: 115, y: 260, size: 14, rotate: degrees(90) })
    p.drawText('Below', { x: 165, y: 55, size: 14, rotate: degrees(90) })
    const page = await read(await doc.save())
    expect(extractTable(page, WHOLE_PAGE).rows).toEqual([['Left', 'Right'], ['Below', '']])
    expect(extractTable(page, { left: 4, top: 26, right: 18, bottom: 33 }).rows).toEqual([['Left']])
  })

  it('rejects a collapsed box, crossed dividers and an oversized preview before allocating a grid', () => {
    const page: TableText = {
      width: 100, height: 1000,
      words: Array.from({ length: 51 }, (_, i) => ({ text: 'a', left: 1, right: 2, y: 10 * i, size: 8, space: false })),
    }
    expect(() => extractTable(page, { ...WHOLE_PAGE, right: 0 })).toThrow(ValidationError)
    expect(() => extractTable(page, WHOLE_PAGE, [40, 20])).toThrow(/divider/)
    expect(() => extractTable(page, WHOLE_PAGE, Array.from({ length: 39 }, (_, i) => i + 1))).toThrow(/2,000 cells/)
    expect(extractTable(page, { ...WHOLE_PAGE, bottom: 1 }).rows).toHaveLength(2)
  })

  it('cancels a pending stream and stops reading oversized pages without returning partial data', async () => {
    const cancel = vi.fn()
    const pending = new ReadableStream({ cancel })
    const ac = new AbortController()
    const page = (stream: ReadableStream) => ({ getViewport: () => ({} as never), streamTextContent: () => stream })
    const result = readTableText(page(pending), ac.signal)
    ac.abort()
    await expect(result).rejects.toBeInstanceOf(CancelledError)
    expect(cancel).toHaveBeenCalledOnce()
    expect(pending.locked).toBe(false)
    const huge = new ReadableStream({ start: c => c.enqueue({ items: [{ str: 'x'.repeat(500_001) }] }), cancel })
    await expect(readTableText(page(huge), new AbortController().signal)).rejects.toThrow(/too much text/)
    expect(cancel).toHaveBeenCalledTimes(2)
    expect(huge.locked).toBe(false)
  })
})

describe('table CSV', () => {
  it('quotes delimiters, line breaks, empty cells and quotes while preserving Unicode', () => {
    expect(tableCsv([['A, B', '2" pipe', ''], ['£5', 'a\r\nb', '你好']]))
      .toBe('"A, B","2"" pipe",""\r\n"£5","a\r\nb","你好"\r\n')
  })
  it('guards formula prefixes by default, including after whitespace and format characters', () => {
    const cells = ['=2+3', ' +x', '-42', '\uFEFF@foo', '\ttext', '\ntext', '\rtext', '＝x', '＠x']
    expect(tableCsv([cells])).toBe(`${cells.map(s => `"'${s}"`).join(',')}\r\n`)
    expect(tableCsv([['-42', '=2+3']], false)).toBe('"-42","=2+3"\r\n')
    expect(tableCsv([['A=B', "'-42"]])).toBe('"A=B","\'-42"\r\n')
  })
  it('never writes an empty or truncated table', () => {
    expect(() => tableCsv([['  ', '']])).toThrow(ValidationError)
    expect(() => tableCsv([['a'.repeat(4097)]])).toThrow(/per cell/)
  })
})
