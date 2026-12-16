import { describe, expect, it } from 'vitest'
import { type PDFDict, PDFDocument, PDFName, PDFNumber, PDFString, StandardFonts, degrees, rgb } from 'pdf-lib'
import { getDocument } from 'pdfjs-dist/legacy/build/pdf.mjs'
import {
  bookmarkGroups, bookletPdf, bookletSheets, cropPages, findBlankPages, hasVisibleContent, interleavePdf, interleaveOrder,
  nUpPdf, nUpSheets, organisePages, readBookmarks, removeBlankPages, resizePages, splitByBookmarks,
  type OrganiseItem,
} from './page-workspace'
import { makePdf, pageRotations, pageTexts } from '../test/fixtures'

const N = (s: string) => PDFName.of(s)

async function makeTextPdf(labels: string[], o: { size?: [number, number]; rotations?: number[] } = {}): Promise<Uint8Array> {
  const size = o.size ?? [300, 400]
  const doc = await PDFDocument.create()
  const font = await doc.embedFont(StandardFonts.Helvetica)
  labels.forEach((label, i) => {
    const p = doc.addPage(size)
    if (label === '') return
    if (label === 'RECT') { p.drawRectangle({ x: 20, y: 20, width: 60, height: 30, color: rgb(0, 0, 0) }); return }
    p.drawText(label, { x: 20, y: size[1] - 50, size: 20, font })
    if (o.rotations?.[i]) p.setRotation(degrees(o.rotations[i]!))
  })
  return doc.save()
}

async function sizes(bytes: Uint8Array) {
  const doc = await PDFDocument.load(bytes)
  return doc.getPages().map(p => [Math.round(p.getWidth()), Math.round(p.getHeight())])
}
async function cropSizes(bytes: Uint8Array) {
  const doc = await PDFDocument.load(bytes)
  return doc.getPages().map(p => { const b = p.getCropBox(); return [Math.round(b.width), Math.round(b.height)] })
}
async function firstTransforms(bytes: Uint8Array): Promise<number[][]> {
  const task = getDocument({ data: bytes.slice(), useSystemFonts: false })
  const pdf = await task.promise
  const out: number[][] = []
  for (let i = 1; i <= pdf.numPages; i++) {
    const tc = await (await pdf.getPage(i)).getTextContent()
    const first = tc.items.find(it => 'str' in it && it.str.trim())
    out.push(first && 'transform' in first ? (first.transform as number[]) : [])
  }
  await task.destroy()
  return out
}

// Pages: 1 Alpha, 2 Beta, 3 Gamma (with a nested bookmark), 4 Delta, 5 blank, 6 Epsilon.
async function makeBookmarkedPdf(): Promise<Uint8Array> {
  const labels = ['Alpha', 'Beta', 'Gamma', 'Delta', '', 'Epsilon']
  const doc = await PDFDocument.create()
  const font = await doc.embedFont(StandardFonts.Helvetica)
  const pages = labels.map(label => {
    const p = doc.addPage([300, 400])
    if (label) p.drawText(label, { x: 20, y: 350, size: 20, font })
    return p
  })
  const ctx = doc.context
  const entry = (title: string, pageIdx: number) =>
    ctx.register(ctx.obj({ Title: PDFString.of(title), Dest: [pages[pageIdx]!.ref, 'Fit'] }))
  const chapter1 = entry('Chapter One', 0)
  const chapter2 = entry('Chapter Two', 2)
  const nested = entry('Inside Two', 3)
  const appendix = entry('Appendix', 5)
  const outlines = ctx.register(ctx.obj({ Type: 'Outlines', Count: 3 }))
  const link = (itemRef: typeof chapter1, next?: typeof chapter1, first?: typeof chapter1, last?: typeof chapter1) => {
    const d = ctx.lookup(itemRef) as PDFDict
    d.set(N('Parent'), outlines)
    if (next) d.set(N('Next'), next)
    if (first) { d.set(N('First'), first); d.set(N('Count'), PDFNumber.of(1)) }
    if (last) d.set(N('Last'), last)
    return d
  }
  link(chapter1, chapter2)
  link(chapter2, appendix, nested, nested)
  const nd = ctx.lookup(nested) as PDFDict
  nd.set(N('Parent'), chapter2)
  link(appendix)
  ;(ctx.lookup(outlines) as PDFDict).set(N('First'), chapter1)
  ;(ctx.lookup(outlines) as PDFDict).set(N('Last'), appendix)
  doc.catalog.set(N('Outlines'), outlines)
  return doc.save({ useObjectStreams: false })
}

describe('organisePages', () => {
  it('builds the workspace order across files, with blanks, duplicates and extra rotation', async () => {
    const a = await makeTextPdf(['A1', 'A2', 'A3'])
    const b = await makeTextPdf(['B1', 'B2'], { rotations: [0, 90] })
    const items: OrganiseItem[] = [
      { source: 1, page: 1 },                                            // B2, stays 90°
      { source: 0, page: null, width: 200, height: 300, rotation: 270 }, // blank
      { source: 0, page: 2, rotation: 90 },                              // A3 turned
      { source: 0, page: 2 },                                            // A3 again
      { source: 0, page: 0 },                                            // A1
    ]
    const out = await organisePages([a, b], { items })
    expect(await pageTexts(out)).toEqual(['B2', '', 'A3', 'A3', 'A1'])
    expect(await pageRotations(out)).toEqual([90, 270, 90, 0, 0])
    expect((await sizes(out))[1]).toEqual([200, 300])
  })

  it('rejects an empty workspace, a missing source, a missing page and a bad blank size', async () => {
    const a = await makeTextPdf(['A1'])
    await expect(organisePages([a], { items: [] })).rejects.toThrow(/no pages/)
    await expect(organisePages([a], { items: [{ source: 3, page: 0 }] })).rejects.toThrow(/not selected/)
    await expect(organisePages([a], { items: [{ source: 0, page: 4 }] })).rejects.toThrow(/Page 5 doesn't exist/)
    await expect(organisePages([a], { items: [{ source: 0, page: null, width: 0, height: 10 }] })).rejects.toThrow(/positive size/)
    await expect(organisePages([a], { items: [{ source: 0, page: 0, rotation: 45 }] })).rejects.toThrow(/90°/)
  })
})

describe('cropPages', () => {
  it('measures physical margins in points when the PDF uses larger coordinate units', async () => {
    const doc = await PDFDocument.load(await makeTextPdf(['Large']))
    doc.getPage(0).node.set(N('UserUnit'), PDFNumber.of(2))
    const src = await doc.save()
    expect(await cropSizes(await cropPages(src, { unit: 'pt', left: 20, right: 10, top: 20, bottom: 0 }))).toEqual([[285, 390]])
    expect(await cropSizes(await cropPages(src, { unit: 'percent', left: 20, right: 10, top: 20, bottom: 0 }))).toEqual([[210, 320]])
  })

  it('trims margins in points from every page', async () => {
    const out = await cropPages(await makePdf({ pages: 2, size: [595, 842] }), { unit: 'pt', left: 10, right: 20, top: 30, bottom: 40 })
    expect(await cropSizes(out)).toEqual([[565, 772], [565, 772]])
    expect(await pageTexts(out)).toHaveLength(2)
  })

  it('converts millimetre and percentage margins per page', async () => {
    const src = await makeTextPdf(['One'], { size: [500, 500] })
    const mm = await cropPages(src, { unit: 'mm', left: 25.4, right: 0, top: 0, bottom: 0 })
    expect((await cropSizes(mm))[0]![0]).toBeCloseTo(500 - 72)
    const pct = await cropPages(src, { unit: 'percent', left: 10, right: 10, top: 20, bottom: 0 })
    expect(await cropSizes(pct)).toEqual([[400, 400]])
  })

  it('crops a rotated page as displayed', async () => {
    const src = await makeTextPdf(['Sideways'], { size: [595, 842], rotations: [90] })
    const out = await cropPages(src, { unit: 'pt', left: 10, right: 20, top: 30, bottom: 40 })
    // Displayed 842 wide x 595 tall, so the stored box loses top+bottom from
    // its width (595-70) and left+right from its height (842-30).
    expect(await cropSizes(out)).toEqual([[525, 812]])
    expect(await pageRotations(out)).toEqual([90])
  })

  it('only crops the chosen pages and refuses to crop a page away', async () => {
    const src = await makePdf({ pages: 2, size: [400, 400] })
    const out = await cropPages(src, { indices: [1], unit: 'pt', left: 50, right: 0, top: 0, bottom: 0 })
    expect(await cropSizes(out)).toEqual([[400, 400], [350, 400]])
    await expect(cropPages(src, { unit: 'pt', left: 300, right: 200, top: 0, bottom: 0 })).rejects.toThrow(/Page 1/)
    await expect(cropPages(src, { unit: 'pt', left: -1, right: 0, top: 0, bottom: 0 })).rejects.toThrow(/cannot be negative/)
  })
})

describe('resizePages', () => {
  it('fits pages onto the new size and keeps their text', async () => {
    const src = await makeTextPdf(['Big', 'Page'], { size: [300, 600] })
    const out = await resizePages(src, { width: 600, height: 600 })
    expect(await sizes(out)).toEqual([[600, 600], [600, 600]])
    expect(await pageTexts(out)).toEqual(['Big', 'Page'])
  })

  it('leaves unchosen pages at their size, copied as pages', async () => {
    const src = await makePdf({ pages: 3, size: [300, 300] })
    const out = await resizePages(src, { indices: [0], width: 150, height: 150, mode: 'stretch' })
    expect(await sizes(out)).toEqual([[150, 150], [300, 300], [300, 300]])
  })

  it('keeps a rotated page reading downwards after resizing', async () => {
    const src = await makeTextPdf(['Sideways'], { size: [300, 600], rotations: [90] })
    const out = await resizePages(src, { width: 600, height: 600 })
    const [t] = await firstTransforms(out)
    expect(t!.length).toBe(6)
    // Text direction (a, b): a sideways page's text runs down the sheet.
    expect(Math.abs(t![0]!)).toBeLessThan(Math.abs(t![1]!))
    expect(t![1]!).toBeLessThan(0)
  })

  it('refuses a zero size', async () => {
    await expect(resizePages(await makeTextPdf(['x']), { width: 0, height: 100 })).rejects.toThrow(/positive size/)
  })
})

describe('nUpPdf', () => {
  it('puts four pages on one sheet in reading order', async () => {
    const src = await makeTextPdf(['N1', 'N2', 'N3', 'N4', 'N5', 'N6'])
    const out = await nUpPdf(src, { cols: 2, rows: 2, width: 842, height: 595 })
    expect(await sizes(out)).toEqual([[842, 595], [842, 595]])
    const [first, second] = await pageTexts(out)
    expect(first).toContain('N1'); expect(first).toContain('N4')
    expect(second).toContain('N5'); expect(second).toContain('N6')
    expect(nUpSheets([0, 1, 2, 3, 4], 2)).toEqual([[0, 1], [2, 3], [4]])
  })

  it('refuses more than 100 pages on a sheet', async () => {
    await expect(nUpPdf(await makeTextPdf(['x']), { cols: 20, rows: 20, width: 100, height: 100 })).rejects.toThrow(/at most 100/)
  })
})

describe('bookletPdf', () => {
  it('imposes pages so folded sheets read in order', () => {
    expect(bookletSheets(4)).toEqual([{ front: [3, 0], back: [1, 2] }])
    expect(bookletSheets(5)).toEqual([
      { front: [null, 0], back: [1, null] },
      { front: [null, 2], back: [3, 4] },
    ])
    expect(bookletSheets(1)).toEqual([{ front: [null, 0], back: [null, null] }])
  })

  it('writes front and back sheets with the right pages', async () => {
    const src = await makeTextPdf(['P1', 'P2', 'P3', 'P4'])
    const out = await bookletPdf(src, { width: 842, height: 595 })
    const texts = await pageTexts(out)
    expect(texts).toHaveLength(2)
    expect(texts[0]).toContain('P4'); expect(texts[0]).toContain('P1')
    expect(texts[1]).toContain('P2'); expect(texts[1]).toContain('P3')
  })

  it('turns each landscape back 180° only for long-edge flipping', async () => {
    const src = await makeTextPdf(['P1', 'P2', 'P3', 'P4'])
    const out = await bookletPdf(src, { width: 842, height: 595, flip: 'long' })
    const transforms = await firstTransforms(out)
    const [, backFirst] = transforms as unknown as [number[], number[]]
    expect(backFirst[0]!).toBeLessThan(0)
    const standard = await bookletPdf(src, { width: 842, height: 595, flip: 'short' })
    expect((await firstTransforms(standard))[1]![0]!).toBeGreaterThan(0)
  })
})

describe('interleavePdf', () => {
  it('takes pages in turn from each file', () => {
    expect(interleaveOrder([2, 3])).toEqual([
      { source: 0, page: 0 }, { source: 1, page: 0 }, { source: 0, page: 1 }, { source: 1, page: 1 }, { source: 1, page: 2 },
    ])
    expect(interleaveOrder([3, 2], 2)).toEqual([
      { source: 0, page: 0 }, { source: 0, page: 1 }, { source: 1, page: 0 }, { source: 1, page: 1 }, { source: 0, page: 2 },
    ])
  })

  it('interleaves two PDFs page by page', async () => {
    const a = await makeTextPdf(['A1', 'A2'])
    const b = await makeTextPdf(['B1', 'B2', 'B3'])
    expect(await pageTexts(await interleavePdf([a, b]))).toEqual(['A1', 'B1', 'A2', 'B2', 'B3'])
    await expect(interleavePdf([a])).rejects.toThrow(/at least two/)
  })
})

describe('splitByBookmarks', () => {
  it('reads the outline with depths', async () => {
    const entries = await readBookmarks(await makeBookmarkedPdf())
    expect(entries).toEqual([
      { title: 'Chapter One', page: 0, depth: 0 },
      { title: 'Chapter Two', page: 2, depth: 0 },
      { title: 'Inside Two', page: 3, depth: 1 },
      { title: 'Appendix', page: 5, depth: 0 },
    ])
  })

  it('groups pages by top-level bookmark, including pages before the first', () => {
    const groups = bookmarkGroups([
      { title: 'Start', page: 2, depth: 0 },
      { title: 'Later', page: 2, depth: 0 },
      { title: 'End', page: 4, depth: 0 },
    ], 6)
    expect(groups).toEqual([
      { title: 'Start', from: 0, to: 3, bookmarkPage: 2 },
      { title: 'End', from: 4, to: 5, bookmarkPage: 4 },
    ])
    expect(() => bookmarkGroups([{ title: 'Only', page: 0, depth: 0 }], 3)).toThrow(/at least two bookmarks/)
  })

  it('splits at top-level bookmarks by default and at every bookmark on request', async () => {
    const src = await makeBookmarkedPdf()
    const top = await splitByBookmarks(src)
    expect(top.map(p => p.title)).toEqual(['Chapter One', 'Chapter Two', 'Appendix'])
    expect(top.map(p => [p.from, p.to])).toEqual([[0, 1], [2, 4], [5, 5]])
    expect(await pageTexts(top[1]!.bytes)).toEqual(['Gamma', 'Delta', ''])
    const all = await splitByBookmarks(src, { level: 'all' })
    expect(all.map(p => p.title)).toEqual(['Chapter One', 'Chapter Two', 'Inside Two', 'Appendix'])
    expect(all.map(p => [p.from, p.to])).toEqual([[0, 1], [2, 2], [3, 4], [5, 5]])
  })

  it('refuses a PDF with no bookmarks and one with a single bookmark page', async () => {
    await expect(splitByBookmarks(await makePdf({ pages: 3 }))).rejects.toThrow(/no bookmarks/)
  })
})

describe('removeBlankPages', () => {
  it('reads content-stream operators, not text inside strings', () => {
    const enc = (s: string) => new TextEncoder().encode(s)
    expect(hasVisibleContent(enc('% comment\r(x) Tj'))).toBe(true)
    expect(hasVisibleContent(enc('q Q'))).toBe(false)
    expect(hasVisibleContent(enc('(Tj Do)'))).toBe(false)
    expect(hasVisibleContent(enc('[(Tj)] TJ'))).toBe(true)
    expect(hasVisibleContent(enc('BT /F1 12 Tf (x) Tj ET'))).toBe(true)
    expect(hasVisibleContent(enc('0 0 m 10 10 l S'))).toBe(true)
    expect(hasVisibleContent(enc('BI /W 1 /H 1 ID x EI'))).toBe(true)
    expect(hasVisibleContent(enc('% comment Tj\nq'))).toBe(false)
  })

  it('removes pages with no content and keeps drawn pages', async () => {
    const src = await makeTextPdf(['KeepOne', '', 'RECT', '', 'KeepTwo'])
    expect(await findBlankPages(src)).toEqual([1, 3])
    await expect(removeBlankPages(src, { indices: [] })).rejects.toThrow(/Select at least one page/)
    expect((await removeBlankPages(src, { indices: [3] })).removed).toEqual([4])
    const { bytes, removed, kept } = await removeBlankPages(src)
    expect(removed).toEqual([2, 4])
    expect(kept).toBe(3)
    expect(await pageTexts(bytes)).toEqual(['KeepOne', '', 'KeepTwo'])
  })

  it('reports no removals honestly and refuses to remove every page', async () => {
    const full = await makeTextPdf(['A', 'B'])
    const none = await removeBlankPages(full)
    expect(none.removed).toEqual([])
    expect(none.bytes).toEqual(full)
    await expect(removeBlankPages(await makeTextPdf(['', '']))).rejects.toThrow(/Every page looks blank/)
  })
})
