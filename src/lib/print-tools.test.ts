import { Canvas } from '@napi-rs/canvas'
import { PDFDocument, PDFName, PDFNumber, degrees, rgb } from 'pdf-lib'
import { getDocument } from 'pdfjs-dist/legacy/build/pdf.mjs'
import { describe, expect, it } from 'vitest'
import { LEAK_MARKER, makePdf, pageTexts } from '../test/fixtures'
import { ValidationError } from './errors'
import { bookletPdf, findBlankPages, nUpPdf, removeBlankPages, resizePages } from './page-workspace'
import { pageObjectRefs } from './pdf-safety'
import { contactSheet, splitBySize, splitSpreads } from './print-tools'

describe('splitBySize', () => {
  it('checks each actual PDF, including its shared resources, and covers the source exactly once in order', async () => {
    const input = await makePdf({ pages: 20, marker: true })
    const progress: number[][] = []
    const parts = await splitBySize(input, { maxKB: 2 }, (done, total) => progress.push([done, total]))
    expect(parts.length).toBeGreaterThan(1)
    expect(parts.length).toBeLessThan(20)
    const expected = await pageTexts(input)
    let start = 0
    for (const { bytes, from, to } of parts) {
      expect(bytes.byteLength).toBeLessThanOrEqual(2048)
      expect(from).toBe(start)
      expect(await pageTexts(bytes)).toEqual(expected.slice(from, to + 1))
      expect((await PDFDocument.load(bytes)).getTitle()).toBe(LEAK_MARKER)
      start = to + 1
    }
    expect(start).toBe(20)
    expect(progress[0]).toEqual([0, 20])
    expect(progress.at(-1)).toEqual([20, 20])
    expect(progress.every(([done, total], i) => total === 20 && done! >= (progress[i - 1]?.[0] ?? 0))).toBe(true)
  })

  it('can return one part and rejects non-positive, unsafe or fractional KB limits', async () => {
    const input = await makePdf()
    const [part] = await splitBySize(input, { maxKB: 100 })
    expect(await pageTexts(part!.bytes)).toEqual(['Page 1', 'Page 2', 'Page 3'])
    for (const maxKB of [0, -1, NaN, 1.5, Number.MAX_SAFE_INTEGER]) {
      await expect(splitBySize(input, { maxKB })).rejects.toThrow(ValidationError)
    }
  })

  it('stops at a page that cannot fit, without skipping it or returning a file over the limit', async () => {
    const doc = await PDFDocument.load(await makePdf({ marker: true }))
    const large = doc.context.stream(`% ${LEAK_MARKER.repeat(300)}\n`)
    doc.getPage(1).node.addContentStream(doc.context.register(large))
    await expect(splitBySize(await doc.save(), { maxKB: 2 })).rejects.toMatchObject({
      name: 'ValidationError', message: expect.stringMatching(/^Page 2 .*on its own/),
    })
  })

  it('refuses more than 500 parts even when each page fits by itself', async () => {
    const doc = await PDFDocument.create()
    for (let i = 0; i < 501; i++) {
      const comment = doc.context.stream(`% ${'a'.repeat(315)}\n`)
      doc.addPage().node.addContentStream(doc.context.register(comment))
    }
    await expect(splitBySize(await doc.save(), { maxKB: 1 })).rejects.toThrow(/500 files/)
  })
})

// Independent viewer check: four quarters of the visible square are distinct.
// The CropBox extends past the media edge, with a non-zero origin on both axes.
async function fourCorners() {
  const doc = await PDFDocument.create()
  for (const angle of [0, 90, 180, 270]) {
    const p = doc.addPage([220, 240])
    p.setMediaBox(10, 20, 220, 240)
    p.setCropBox(30, 50, 240, 200)
    p.setRotation(degrees(angle))
    p.node.set(PDFName.of('UserUnit'), PDFNumber.of(2))
    for (const [i, color] of [rgb(1, 0, 0), rgb(0, 1, 0), rgb(0, 0, 1), rgb(1, 1, 0)].entries()) {
      p.drawRectangle({ x: 30 + i % 2 * 100, y: i < 2 ? 150 : 50, width: 100, height: 100, color })
    }
  }
  return doc.save()
}

async function rendered(bytes: Uint8Array, index: number) {
  const task = getDocument({ data: bytes.slice(), useSystemFonts: true })
  try {
    const page = await (await task.promise).getPage(index + 1)
    const viewport = page.getViewport({ scale: 1 })
    const canvas = new Canvas(Math.round(viewport.width), Math.round(viewport.height))
    await page.render({ canvas: canvas as unknown as HTMLCanvasElement, viewport }).promise
    return {
      width: canvas.width, height: canvas.height,
      pixel: (x: number, y: number) => [...canvas.getContext('2d').getImageData(x, y, 1, 1).data.slice(0, 3)],
    }
  } finally { await task.destroy() }
}

const red = [255, 0, 0], green = [0, 255, 0], blue = [0, 0, 255], yellow = [255, 255, 0]
const split = { position: 50, gutterMm: 0, order: 'ltr' } as const
describe('splitSpreads', () => {
  it('makes individual physical pages in displayed left-to-right order for every quarter turn', async () => {
    const bytes = await splitSpreads(await fourCorners(), split)
    const top = []
    for (let i = 0; i < 8; i++) {
      const page = await rendered(bytes, i)
      expect([page.width, page.height]).toEqual([200, 400])
      top.push(page.pixel(100, 60))
    }
    expect(top).toEqual([red, green, blue, red, yellow, blue, green, yellow])
  })

  it('centres a physical gutter at an off-centre split, reverses each pair and keeps other pages whole', async () => {
    const bytes = await splitSpreads(await fourCorners(), { indices: [1], position: 40, gutterMm: 25.4, order: 'rtl' })
    const doc = await PDFDocument.load(bytes)
    expect(doc.getPages().map(p => p.getRotation().angle)).toEqual([0, 90, 90, 180, 270])
    // Physical width 400pt; the hidden strip spans 124..196pt, or 62..98 user units.
    expect(doc.getPage(1).getMediaBox()).toEqual({ x: 30, y: 148, width: 200, height: 102 })
    expect(doc.getPage(2).getCropBox()).toEqual({ x: 30, y: 50, width: 200, height: expect.closeTo(62, 8) })
    expect((await rendered(bytes, 1)).width).toBe(204)
    expect((await rendered(bytes, 2)).width).toBe(124)
    expect((await rendered(bytes, 3)).width).toBe(400)
  })

  it('refuses empty selections, impossible cuts and a gutter that consumes one side of any selected spread', async () => {
    const doc = await PDFDocument.create()
    doc.addPage([500, 300])
    doc.addPage([50, 300])
    const input = await doc.save()
    for (const options of [{ indices: [] }, { indices: [2] }, { position: 0 }, { position: NaN }, { gutterMm: -1 }]) {
      await expect(splitSpreads(input, { ...split, ...options })).rejects.toThrow(ValidationError)
    }
    await expect(splitSpreads(input, { ...split, gutterMm: 25.4 })).rejects.toThrow(/page 2/i)
  })
})

const sheet = { cols: 2, rows: 2, paper: 'letter', orientation: 'portrait' } as const

type Encoding = 'Flate' | 'NUL' | 'PNG Sub' | 'TIFF' | 'split PNG Sub'

function addRectangle(doc: PDFDocument, encoding: Encoding) {
  const page = doc.addPage([100, 100])
  const ctx = doc.context
  const split = encoding === 'split PNG Sub'
  const operators = new TextEncoder().encode(split ? 'e f\n' : encoding === 'NUL' ? '0 0 100 100 re\0f\n' : '0 0 100 100 re f\n')
  if (encoding === 'Flate' || encoding === 'NUL') {
    page.node.set(PDFName.Contents, ctx.register(ctx.flateStream(operators)))
    return
  }
  const tiff = encoding === 'TIFF'
  const params = ctx.obj({ Predictor: tiff ? 2 : 15, Columns: operators.length, Colors: 1, BitsPerComponent: 8 })
  const differences = operators.map((v, i) => v - (operators[i - 1] ?? 0))
  const stream = ctx.flateStream(tiff ? differences : Uint8Array.of(1, ...differences), { DecodeParms: params })
  if (split) {
    // Split an operator itself between two streams; exercise indirect parameters as well.
    stream.dict.set(PDFName.of('Filter'), ctx.obj(['FlateDecode']))
    stream.dict.set(PDFName.of('DecodeParms'), ctx.obj([ctx.register(params)]))
    page.node.set(PDFName.Contents, ctx.obj([ctx.register(ctx.stream('0 0 100 100 r')), ctx.register(stream)]))
  } else page.node.set(PDFName.Contents, ctx.register(stream))
}

const landscape = { width: 400, height: 200, margin: 0, gap: 0 }
const layouts = [
  { name: 'Resize', run: (src: Uint8Array) => resizePages(src, { width: 200, height: 150 }), inside: [100, 75], outside: [10, 75] },
  { name: 'N-up', run: (src: Uint8Array) => nUpPdf(src, { ...landscape, cols: 2, rows: 1 }), inside: [100, 100], outside: [300, 100] },
  { name: 'Booklet', run: (src: Uint8Array) => bookletPdf(src, landscape), inside: [300, 100], outside: [100, 100] },
  { name: 'Contact sheet', run: (src: Uint8Array) => contactSheet(src, sheet), inside: [160, 180], outside: [450, 180] },
] as const

describe('encoded page drawings', () => {
  const encodings: Encoding[] = ['Flate', 'NUL', 'PNG Sub', 'TIFF', 'split PNG Sub']
  it.each(encodings)('protects a painted %s page in both blank-page checks', async encoding => {
    const doc = await PDFDocument.create()
    addRectangle(doc, encoding)
    doc.addPage([100, 100]).node.set(PDFName.Contents, doc.context.register(doc.context.flateStream('q Q\n')))
    const src = await doc.save()
    expect((await rendered(src, 0)).pixel(50, 50)).toEqual([0, 0, 0])
    expect(await findBlankPages(src)).toEqual([1])
    const explicit = await removeBlankPages(src, { indices: [0] })
    expect(explicit.removed).toEqual([])
    expect(explicit.bytes).toEqual(src)
    const { bytes, removed, kept } = await removeBlankPages(src)
    expect({ removed, kept }).toEqual({ removed: [2], kept: 1 })
    expect((await rendered(bytes, 0)).pixel(50, 50)).toEqual([0, 0, 0])
  })

  it.each(encodings)('renders %s inside the intended cell, away from borders and captions', async encoding => {
    const doc = await PDFDocument.create()
    addRectangle(doc, encoding)
    const src = await doc.save()
    for (const { name, run, inside, outside } of layouts) {
      const page = await rendered(await run(src), 0)
      expect(page.pixel(inside[0], inside[1]), name).toEqual([0, 0, 0])
      expect(page.pixel(outside[0], outside[1]), name).toEqual([255, 255, 255])
    }
  })

  it('can still identify a truly blank predicted stream', async () => {
    const doc = await PDFDocument.create()
    addRectangle(doc, 'PNG Sub')
    // Two PNG Up rows encoding "q\nQ\n".
    const stream = doc.context.flateStream(Uint8Array.of(2, 113, 10, 2, 224, 0), { DecodeParms: { Predictor: 12, Columns: 2 } })
    doc.addPage().node.set(PDFName.Contents, doc.context.register(stream))
    expect(await findBlankPages(await doc.save())).toEqual([1])
  })

  it.each([false, true])('keeps undecodable pages and refuses a partial layout (multiple streams: %s)', async multiple => {
    const doc = await PDFDocument.create()
    const ctx = doc.context
    const badChecksum = ctx.flateStream('q Q\n')
    badChecksum.contents[badChecksum.contents.length - 1] = 0
    const invalid = [
      ctx.flateStream(Uint8Array.of(0, 113, 32, 81, 10, 1), { DecodeParms: { Predictor: 15, Columns: 4 } }),
      ctx.flateStream('q Q\n', { DecodeParms: { Predictor: 9 } }),
      ctx.stream('q Q\n', { Filter: 'Unsupported' }),
      badChecksum,
    ]
    for (const stream of invalid) {
      const page = doc.addPage()
      const ref = ctx.register(stream)
      page.node.set(PDFName.Contents, multiple ? ctx.obj([ctx.register(ctx.stream('q\n')), ref]) : ref)
    }
    doc.addPage()
    const src = await doc.save()
    expect(await findBlankPages(src)).toEqual([invalid.length])
    expect((await removeBlankPages(src)).removed).toEqual([invalid.length + 1])
    for (const { run } of layouts) await expect(run(src)).rejects.toThrow(/could not be decoded completely/)
  })
})

describe('contactSheet', () => {
  it('fits cropped pages into a grid as displayed, with captions identifying the original pages', async () => {
    const bytes = await contactSheet(await fourCorners(), sheet)
    const page = await rendered(bytes, 0)
    expect([page.width, page.height]).toEqual([612, 792])
    expect([page.pixel(95, 100), page.pixel(390, 100), page.pixel(95, 500), page.pixel(390, 500)])
      .toEqual([red, blue, yellow, green])
    expect(await pageTexts(bytes)).toEqual(['Page 1 Page 2 Page 3 Page 4'])
  })

  it('numbers blank pages too, keeps selected page order, and leaves unused cells empty on a partial sheet', async () => {
    const doc = await PDFDocument.create()
    for (let i = 0; i < 5; i++) doc.addPage([200, 100])
    doc.getPage(1).drawText('Omitted')
    doc.getPage(4).drawText('Included', { x: 20, y: 50, size: 16 })
    const bytes = await contactSheet(await doc.save(), { ...sheet, indices: [4, 0, 3], rows: 1, paper: 'a4', orientation: 'landscape' })
    const out = await PDFDocument.load(bytes)
    expect(pageObjectRefs(out).size).toBe(2)
    expect(Math.round(out.getPage(0).getWidth())).toBe(842)
    expect(await pageTexts(bytes)).toEqual(['Included Page 5 Page 1', 'Page 4'])
  })

  it('requires a valid grid and at least one page', async () => {
    const input = await makePdf()
    for (const options of [{ indices: [] }, { rows: 0 }, { cols: 11 }, { rows: 2.5 }]) {
      await expect(contactSheet(input, { ...sheet, ...options })).rejects.toThrow(ValidationError)
    }
  })
})
