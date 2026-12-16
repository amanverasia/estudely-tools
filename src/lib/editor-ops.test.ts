import { describe, expect, it } from 'vitest'
import { PDFDocument, PDFName, PDFNumber } from 'pdf-lib'
import { getDocument, OPS, Util } from 'pdfjs-dist/legacy/build/pdf.mjs'
import { makePdf, pageTexts } from '../test/fixtures'
import { UnsupportedTextError, ValidationError } from './errors'
import { applyEditor, imageWatermark, type EditorElement } from './editor-ops'
import { comparePixels, diffLines, normalizeLines } from './comparison'

const PNG_1X1 = Uint8Array.from(atob('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg=='), c => c.charCodeAt(0))
const PNG_IMG = { bytes: PNG_1X1, type: 'image/png' as const }

const textEl = (over: Partial<EditorElement & { kind: 'text' }> = {}): EditorElement => ({
  id: 't1', kind: 'text', page: 0, x: 50, y: 50, width: 200, height: 22.5,
  text: 'Hello editor', fontSize: 18, bold: false, color: 'ink', opacity: 1, angle: 0, ...over,
})

// Where pdf.js says a text run appears on the displayed page (viewer coords,
// y down from the top), mirroring the helper in pdf-stamp.test.ts.
async function displayedText(bytes: Uint8Array, pageNo: number, needle: string) {
  const task = getDocument({ data: bytes.slice() })
  const page = await (await task.promise).getPage(pageNo)
  const vp = page.getViewport({ scale: 1 })
  const tc = await page.getTextContent()
  const it = tc.items.find(i => 'str' in i && i.str.includes(needle)) as { transform: number[]; width: number }
  const [a, b, , , e, f] = it.transform as [number, number, number, number, number, number]
  const [x0, y0] = vp.convertToViewportPoint(e, f)
  const [x1, y1] = vp.convertToViewportPoint(e + a * (it.width / Math.hypot(a, b)), f + b * (it.width / Math.hypot(a, b)))
  await task.destroy()
  return { x0, y0, angle: (Math.atan2(-(y1 - y0), x1 - x0) * 180) / Math.PI, w: vp.width, h: vp.height }
}

describe('applyEditor: text', () => {
  it('adds text on the chosen page only, at the placed position', async () => {
    const out = await applyEditor(await makePdf({ pages: 3 }), [textEl({ page: 1 })])
    const texts = await pageTexts(out)
    expect(texts[0]).toBe('Page 1')
    expect(texts[1]).toContain('Hello editor')
    expect(texts[2]).toBe('Page 3')
    const t = await displayedText(out, 2, 'Hello editor')
    expect(t.x0).toBeCloseTo(50, 0)
    expect(t.y0).toBeCloseTo(50 + 18, 0) // baseline a font size below the top of the box
  })
  it('keeps text upright on a 90-degree rotated page', async () => {
    const out = await applyEditor(await makePdf({ pages: 1, rotations: [90] }), [textEl()])
    const t = await displayedText(out, 1, 'Hello editor')
    expect(t.angle).toBeCloseTo(0, 1)
  })
  it('draws multi-line text', async () => {
    const out = await applyEditor(await makePdf({ pages: 1 }), [textEl({ text: 'One\nTwo' })])
    const texts = await pageTexts(out)
    expect(texts[0]).toContain('One')
    expect(texts[0]).toContain('Two')
  })
  it('rejects empty text, bad pages and bad opacity', async () => {
    const src = await makePdf({ pages: 2 })
    await expect(applyEditor(src, [])).rejects.toBeInstanceOf(ValidationError)
    await expect(applyEditor(src, [textEl({ text: '  ' })])).rejects.toBeInstanceOf(ValidationError)
    await expect(applyEditor(src, [textEl({ page: 5 })])).rejects.toBeInstanceOf(ValidationError)
    await expect(applyEditor(src, [textEl({ opacity: 1.5 })])).rejects.toBeInstanceOf(ValidationError)
    await expect(applyEditor(src, [textEl({ fontSize: 0 })])).rejects.toBeInstanceOf(ValidationError)
  })
  it('non-WinAnsi text without a picture throws UnsupportedTextError; with one it draws an image', async () => {
    const src = await makePdf({ pages: 1 })
    await expect(applyEditor(src, [textEl({ text: 'गोपनीय' })])).rejects.toBeInstanceOf(UnsupportedTextError)
    const out = await applyEditor(src, [textEl({ text: 'गोपनीय', textImage: { png: PNG_1X1, widthPt: 120, heightPt: 20 } })])
    expect(await pageTexts(out)).toEqual(['Page 1']) // picture only, no vector text
    const doc = await PDFDocument.load(out)
    const imgs = doc.context.enumerateIndirectObjects().filter(([, o]) => /\/Image/.test(String((o as { dict?: unknown }).dict ?? '')))
    expect(imgs.length).toBeGreaterThanOrEqual(1)
  })
  it('per-line pictures draw without vector text', async () => {
    const img = { png: PNG_1X1, widthPt: 80, heightPt: 18 }
    const out = await applyEditor(await makePdf({ pages: 1 }), [textEl({ text: 'एक\nदो', textImages: [img, img] })])
    expect(await pageTexts(out)).toEqual(['Page 1'])
  })
  it('places selectable lines, blank lines and padded picture lines around the same rotated baseline', async () => {
    const doc = await PDFDocument.load(await makePdf({ pages: 1, rotations: [270] }))
    doc.getPage(0).setCropBox(20, 30, 400, 600)
    doc.getPage(0).node.set(PDFName.of('UserUnit'), PDFNumber.of(2))
    const img = { png: PNG_1X1, widthPt: 80, heightPt: 28, originXPt: 4, baselinePt: 21 }
    const out = await applyEditor(await doc.save(), [
      textEl({ x: 120, y: 180, fontSize: 20, angle: 90, text: 'first\r\n\nनमस्ते\nlast', textImages: [undefined, undefined, img, undefined] }),
      { id: 'i', kind: 'image', page: 0, x: 250, y: 150, width: 80, height: 40, image: PNG_IMG, opacity: 1, angle: 90 },
    ])
    const first = await displayedText(out, 1, 'first')
    const last = await displayedText(out, 1, 'last')
    expect(first.angle).toBeCloseTo(90)
    expect(first.x0).toBeCloseTo(120)
    expect(first.y0).toBeCloseTo(200)
    expect(last.x0).toBeCloseTo(195)
    expect(last.y0).toBeCloseTo(200)

    // Replay the image transforms in the viewer's coordinate system.
    const task = getDocument({ data: out.slice() })
    const page = await (await task.promise).getPage(1)
    const list = await page.getOperatorList()
    let transform = page.getViewport({ scale: 1 }).transform
    const stack: number[][] = [], images: number[][] = []
    list.fnArray.forEach((op, i) => {
      if (op === OPS.save) stack.push(transform)
      else if (op === OPS.restore) transform = stack.pop()!
      else if (op === OPS.transform) transform = Util.transform(transform, list.argsArray[i])
      else if (op === OPS.paintImageXObject || op === OPS.paintInlineImageXObject) images.push(transform)
    })
    await task.destroy()
    expect(images.map(m => m.map(n => Math.round(n) || 0))).toEqual([
      [0, -80, -28, 0, 177, 204], // origin: (170,200), plus 7 points below and 4 left
      [0, -80, -40, 0, 310, 210], // image centre stays at (290,170)
    ])
  })
  it('rejects mismatched or invalid text pictures instead of silently dropping lines', async () => {
    const src = await makePdf({ pages: 1 })
    const img = { png: PNG_1X1, widthPt: 80, heightPt: 18 }
    await expect(applyEditor(src, [textEl({ text: '一\n二', textImages: [img] })])).rejects.toBeInstanceOf(ValidationError)
    await expect(applyEditor(src, [textEl({ text: '一\n二', textImages: [img, undefined] })])).rejects.toBeInstanceOf(UnsupportedTextError)
    await expect(applyEditor(src, [textEl({ text: '一', textImages: [{ ...img, baselinePt: NaN }] })])).rejects.toBeInstanceOf(ValidationError)
  })
})

describe('applyEditor: shapes, drawing, highlight, images', () => {
  const els: EditorElement[] = [
    { id: 's1', kind: 'shape', page: 0, x: 40, y: 40, width: 120, height: 60, shape: 'rect', stroke: 'red', fill: null, strokeWidth: 2, opacity: 1, angle: 0 },
    { id: 's2', kind: 'shape', page: 0, x: 40, y: 140, width: 100, height: 50, shape: 'ellipse', stroke: 'blue', fill: 'blue', strokeWidth: 1, opacity: 0.8, angle: 0 },
    { id: 's3', kind: 'shape', page: 0, x: 40, y: 220, width: 120, height: 40, shape: 'arrow', stroke: 'ink', fill: null, strokeWidth: 2, opacity: 1, angle: 0 },
    { id: 'f1', kind: 'freehand', page: 0, points: [{ x: 200, y: 300 }, { x: 260, y: 340 }, { x: 320, y: 310 }], stroke: 'green', strokeWidth: 3, opacity: 1 },
    { id: 'h1', kind: 'highlight', page: 0, x: 40, y: 380, width: 150, height: 24, color: 'yellow', opacity: 0.35 },
    { id: 'i1', kind: 'image', page: 0, x: 400, y: 40, width: 60, height: 60, image: PNG_IMG, opacity: 0.9, angle: 0 },
  ]
  it('draws all element kinds and keeps the original text', async () => {
    const src = await makePdf({ pages: 2 })
    const out = await applyEditor(src, els)
    const doc = await PDFDocument.load(out)
    expect(doc.getPageCount()).toBe(2)
    expect((await pageTexts(out))[0]).toContain('Page 1')
    // An image XObject exists on page 1.
    const { PDFName } = await import('pdf-lib')
    const xo = doc.getPage(0).node.Resources()?.lookup(PDFName.of('XObject')) as { keys(): unknown[] } | undefined
    expect(xo?.keys().length ?? 0).toBeGreaterThanOrEqual(1)
  })
  it('works on rotated pages', async () => {
    const out = await applyEditor(await makePdf({ pages: 4, rotations: [0, 90, 180, 270] }),
      els.map(e => ({ ...e, page: 3 })).concat([{ ...textEl(), page: 1 }]))
    const texts = await pageTexts(out)
    expect(texts[1]).toContain('Hello editor')
    expect(texts.length).toBe(4)
  })
  it('rejects a corrupt image and a zero-size rect', async () => {
    const src = await makePdf({ pages: 1 })
    await expect(applyEditor(src, [{ id: 'i', kind: 'image', page: 0, x: 0, y: 0, width: 10, height: 10, image: { bytes: new Uint8Array([1, 2, 3]), type: 'image/png' }, opacity: 1, angle: 0 }])).rejects.toBeInstanceOf(ValidationError)
    await expect(applyEditor(src, [{ id: 's', kind: 'shape', page: 0, x: 0, y: 0, width: 0, height: 10, shape: 'rect', stroke: 'ink', fill: null, strokeWidth: 1, opacity: 1, angle: 0 }])).rejects.toBeInstanceOf(ValidationError)
  })
})

describe('imageWatermark', () => {
  const wm = { placement: 'center' as const, widthPct: 40, margin: 36, opacity: 0.3, angle: 0 }
  const imageCount = async (bytes: Uint8Array, pageNo: number) => {
    const doc = await PDFDocument.load(bytes)
    const { PDFName } = await import('pdf-lib')
    const xo = doc.getPage(pageNo - 1).node.Resources()?.lookup(PDFName.of('XObject')) as { keys(): unknown[] } | undefined
    return xo?.keys().length ?? 0
  }
  it('draws the image on every page by default, chosen pages only when listed', async () => {
    const src = await makePdf({ pages: 3 })
    const all = await imageWatermark(src, PNG_IMG, wm)
    expect(await pageTexts(all)).toEqual(['Page 1', 'Page 2', 'Page 3'])
    for (let p = 1; p <= 3; p++) expect(await imageCount(all, p)).toBeGreaterThanOrEqual(1)
    const some = await imageWatermark(src, PNG_IMG, { ...wm, pages: [1] })
    expect([await imageCount(some, 1), await imageCount(some, 2), await imageCount(some, 3)]).toEqual([0, 1, 0])
  })
  it('corner placement keeps the image on the page on rotated pages', async () => {
    const src = await makePdf({ pages: 2, rotations: [90, 270] })
    const out = await imageWatermark(src, PNG_IMG, { ...wm, placement: 'top-right', angle: 45 })
    const doc = await PDFDocument.load(out)
    expect(doc.getPageCount()).toBe(2)
    for (let p = 1; p <= 2; p++) expect(await imageCount(out, p)).toBeGreaterThanOrEqual(1)
  })
  it('validates opacity, width and image', async () => {
    const src = await makePdf()
    await expect(imageWatermark(src, PNG_IMG, { ...wm, opacity: 0 })).rejects.toBeInstanceOf(ValidationError)
    await expect(imageWatermark(src, PNG_IMG, { ...wm, opacity: 2 })).rejects.toBeInstanceOf(ValidationError)
    await expect(imageWatermark(src, PNG_IMG, { ...wm, widthPct: 0 })).rejects.toBeInstanceOf(ValidationError)
    await expect(imageWatermark(src, { bytes: new Uint8Array([9, 9]), type: 'image/png' }, wm)).rejects.toBeInstanceOf(ValidationError)
    await expect(imageWatermark(src, PNG_IMG, { ...wm, pages: [9] })).rejects.toBeInstanceOf(ValidationError)
  })
})

describe('comparison helpers', () => {
  it('normalizeLines trims trailing space and trailing blank lines', () => {
    expect(normalizeLines('a  \r\nb\n\n\n')).toEqual(['a', 'b'])
    expect(normalizeLines('')).toEqual([])
  })
  it('diffLines reports equal, removed and added lines', () => {
    expect(diffLines(['a', 'b', 'c'], ['a', 'x', 'c', 'd'])).toEqual([
      { type: 'equal', text: 'a' }, { type: 'removed', text: 'b' }, { type: 'added', text: 'x' },
      { type: 'equal', text: 'c' }, { type: 'added', text: 'd' },
    ])
    expect(diffLines([], [])).toEqual([])
    expect(diffLines(['a'], ['a'])).toEqual([{ type: 'equal', text: 'a' }])
  })
  const px = (v: number, n: number) => new Uint8ClampedArray(Array.from({ length: n }, () => [v, v, v, 255]).flat())
  it('comparePixels: identical, threshold, and size differences', () => {
    const a = px(100, 4)
    expect(comparePixels(a, 2, 2, px(100, 4), 2, 2, 0)).toMatchObject({ differentPixels: 0, fraction: 0 })
    expect(comparePixels(a, 2, 2, px(110, 4), 2, 2, 24).differentPixels).toBe(0)
    expect(comparePixels(a, 2, 2, px(110, 4), 2, 2, 8).differentPixels).toBe(4)
    // 2x1 vs 2x2: union 2x2, bottom row missing in b.
    expect(comparePixels(px(0, 2), 2, 1, px(0, 4), 2, 2, 0)).toMatchObject({ width: 2, height: 2, differentPixels: 2 })
    expect(() => comparePixels(a, 2, 2, a, 2, 2, 999)).toThrow(ValidationError)
  })
  it('paints differences red and matches grey', () => {
    const a = new Uint8ClampedArray([0, 0, 0, 255, 90, 90, 90, 255])
    const b = new Uint8ClampedArray([0, 0, 0, 255, 200, 200, 200, 255])
    const o = comparePixels(a, 2, 1, b, 2, 1, 8, true)
    expect(o.width).toBe(2)
    expect([...o.data!.slice(4, 8)]).toEqual([255, 0, 0, 255])
    expect(o.data![3]).toBe(255)
    expect(o.data![0]).toBe(o.data![1])
  })
})
