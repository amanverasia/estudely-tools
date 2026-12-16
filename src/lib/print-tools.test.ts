import { Canvas } from '@napi-rs/canvas'
import { PDFDocument, PDFName, PDFNumber, degrees, rgb } from 'pdf-lib'
import { getDocument } from 'pdfjs-dist/legacy/build/pdf.mjs'
import { describe, expect, it } from 'vitest'
import { LEAK_MARKER, makePdf, pageTexts } from '../test/fixtures'
import { ValidationError } from './errors'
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
