import { describe, expect, it } from 'vitest'
import { addPageNumbers, watermark } from './pdf-stamp'
import { applyEditor, imageWatermark } from './editor-ops'
import { addTextLayer } from './pdf-ocr'
import { UnsupportedTextError, ValidationError } from './errors'
import { getDocument, OPS } from 'pdfjs-dist/legacy/build/pdf.mjs'
import { makePdf, pageTexts } from '../test/fixtures'
import { PDFArray, PDFDict, PDFDocument, PDFName, PDFNumber, degrees, type PDFPage } from 'pdf-lib'

const wm = { text: 'DRAFT', fontSize: 48, opacity: 0.2, angle: 45, color: 'gray' as const }
const pn = { position: 'bottom-center' as const, start: 1, format: 'n-of-total' as const, fontSize: 10 }

describe('watermark', () => {
  it('adds the text to every page', async () => {
    const texts = await pageTexts(await watermark(await makePdf({ pages: 2 }), wm))
    for (const t of texts) expect(t).toContain('DRAFT')
  })
  it('rejects empty text', async () => {
    await expect(watermark(await makePdf(), { ...wm, text: '  ' })).rejects.toBeInstanceOf(ValidationError)
  })
  it('without a textImage, non-WinAnsi text still throws UnsupportedTextError (the lib API stays safe)', async () => {
    for (const text of ['गोपनीय', 'CONFIDENTIAL 🔒', '机密', 'ДОКУМЕНТ', 'a\nb']) {
      await expect(watermark(await makePdf(), { ...wm, text })).rejects.toBeInstanceOf(UnsupportedTextError)
    }
  })
})

// A 1x1 RGBA PNG standing in for the canvas-rendered text.
const PNG_1X1 = Uint8Array.from(atob('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg=='), c => c.charCodeAt(0))
const IMG = { png: PNG_1X1, widthPt: 200, heightPt: 40 }
const hi = { ...wm, text: 'गोपनीय', textImage: IMG }

async function drawing(sharedArray = true) {
  const doc = await PDFDocument.create()
  const ctx = doc.context
  const stream = ctx.register(ctx.stream('q 0 0 20 20 re f Q\n'))
  const contents = ctx.register(ctx.obj([stream]))
  const emptyMap = () => ctx.register(ctx.obj({}))
  const resources = ctx.register(ctx.obj({ Font: emptyMap(), XObject: emptyMap(), ExtGState: emptyMap() }))
  for (let i = 0; i < 2; i++) {
    const page = doc.addPage([400, 500])
    page.node.set(PDFName.Contents, sharedArray ? contents : ctx.obj([stream]))
    page.node.set(PDFName.Resources, resources)
  }
  return doc.save()
}

describe('overlays on pages sharing source streams', () => {
  it.each([true, false])('isolates selected and repeated stamps and per-page numbers (shared array: %s)', async shared => {
    const src = await drawing(shared)
    const first = await watermark(src, { ...wm, pages: [0] })
    expect(await pageTexts(first)).toEqual(['DRAFT', ''])
    const saved = await PDFDocument.load(first)
    const other = saved.getPage(1).node
    const original = other.lookup(PDFName.Contents, PDFArray)
    expect(original.size()).toBe(1)
    expect(saved.getPage(0).node.lookup(PDFName.Contents, PDFArray).asArray()).toContain(original.get(0))
    for (const key of [PDFName.Font, PDFName.ExtGState]) expect(other.Resources()!.lookup(key, PDFDict).keys()).toEqual([])

    const second = await watermark(first, { ...wm, text: 'REVIEW', pages: [1] })
    expect(await pageTexts(second)).toEqual(['DRAFT', 'REVIEW'])
    expect(await pageTexts(await addPageNumbers(src, { ...pn, format: 'n' }))).toEqual(['1', '2'])
  })

  it('keeps picture stamps and their resource entries on the selected page', async () => {
    const input = await drawing()
    const image = await imageWatermark(input, { type: 'image/png', bytes: PNG_1X1 },
      { placement: 'center', widthPct: 20, margin: 0, angle: 0, opacity: 1, pages: [0] })
    for (const out of [image, await watermark(input, { ...hi, pages: [0] })]) {
      expect(await paintedImages(out, 1)).toHaveLength(1)
      expect(await paintedImages(out, 2)).toHaveLength(0)
      const doc = await PDFDocument.load(out)
      expect(doc.getPage(1).node.Resources()!.lookup(PDFName.XObject, PDFDict).keys()).toEqual([])
    }
  })

  it('keeps editor additions and invisible OCR words on their own pages', async () => {
    const marked = await applyEditor(await drawing(), [{
      id: 't1', kind: 'text', page: 1, text: 'EDITOR', fontSize: 16, bold: false, color: 'ink',
      x: 20, y: 40, width: 100, height: 20, angle: 0, opacity: 1,
    }])
    expect(await pageTexts(marked)).toEqual(['', 'EDITOR'])
    const text = await addTextLayer(await drawing(), [{
      index: 0, imageWidth: 400, imageHeight: 500, lines: [{ top: 50, baseline: 70, words: [{ text: 'SCAN', x0: 40, x1: 90 }] }],
    }])
    expect(await pageTexts(text)).toEqual(['SCAN', ''])
  })
})

// Replays page `pageNo`'s operator list, returning the displayed (viewer-space)
// centre, width-edge angle and drawn size of each image paint.
async function paintedImages(bytes: Uint8Array, pageNo: number) {
  const task = getDocument({ data: bytes.slice() })
  const page = await (await task.promise).getPage(pageNo)
  const vp = page.getViewport({ scale: 1 })
  const list = await page.getOperatorList()
  type M = [number, number, number, number, number, number]
  const mul = (m: M, n: M): M => [ // PDF `cm`: the new matrix is applied first, then the old CTM n
    n[0] * m[0] + n[2] * m[1], n[1] * m[0] + n[3] * m[1],
    n[0] * m[2] + n[2] * m[3], n[1] * m[2] + n[3] * m[3],
    n[0] * m[4] + n[2] * m[5] + n[4], n[1] * m[4] + n[3] * m[5] + n[5]]
  let ctm: M = [1, 0, 0, 1, 0, 0]
  const stack: M[] = []
  const out: { cx: number; cy: number; angle: number; w: number; h: number; w_vp: number; h_vp: number }[] = []
  list.fnArray.forEach((fn, i) => {
    if (fn === OPS.save) stack.push(ctm)
    else if (fn === OPS.restore) ctm = stack.pop() ?? ctm
    else if (fn === OPS.transform) ctm = mul(list.argsArray[i] as M, ctm)
    else if (fn === OPS.paintImageXObject || fn === OPS.paintInlineImageXObject) {
      const [a, b, c, d, e, f] = ctm
      const [cx, cy] = vp.convertToViewportPoint(a / 2 + c / 2 + e, b / 2 + d / 2 + f)
      const [x1, y1] = vp.convertToViewportPoint(a + e, b + f)
      const [x0, y0] = vp.convertToViewportPoint(e, f)
      out.push({ cx, cy, angle: (Math.atan2(-(y1 - y0), x1 - x0) * 180) / Math.PI, w: Math.hypot(a, b), h: Math.hypot(c, d), w_vp: vp.width, h_vp: vp.height })
    }
  })
  await task.destroy()
  return out
}

describe('watermark as an image (non-Latin text)', () => {
  it('draws an image XObject on every page and no vector text; no UnsupportedTextError', async () => {
    const out = await watermark(await makePdf({ pages: 3 }), hi)
    for (let n = 1; n <= 3; n++) expect((await paintedImages(out, n))).toHaveLength(1)
  })
  it('is embedded once and shared by every page', async () => {
    const out = await watermark(await makePdf({ pages: 3 }), hi)
    const doc = await PDFDocument.load(out)
    const imgs = doc.context.enumerateIndirectObjects().filter(([, o]) => /Subtype\s*\/Image|\/Image/.test(String((o as { dict?: unknown }).dict ?? '')))
    expect(imgs.length).toBeGreaterThanOrEqual(1)
    expect(imgs.length).toBeLessThanOrEqual(2) // the image + its soft mask
  })
  it('centres on the displayed page centre at the requested angle, for every rotation and angle', async () => {
    for (const angle of [0, 45]) {
      const out = await watermark(await makePdf({ pages: 4, rotations: [0, 90, 180, 270] }), { ...hi, angle })
      for (let p = 1; p <= 4; p++) {
        const [im] = await paintedImages(out, p)
        expect(im!.cx).toBeCloseTo(im!.w_vp / 2, 1)
        expect(im!.cy).toBeCloseTo(im!.h_vp / 2, 1)
        expect(im!.angle).toBeCloseTo(angle, 1)
        expect(im!.w).toBeCloseTo(200, 3)
        expect(im!.h).toBeCloseTo(40, 3)
      }
    }
  })
  it('divides the size by /UserUnit and still centres', async () => {
    const out = await watermark(await customPdf(withUnit(10), [60, 40]), { ...hi, angle: 45 })
    const [im] = await paintedImages(out, 1)
    expect(im!.w).toBeCloseTo(20, 3)
    expect(im!.h).toBeCloseTo(4, 3)
    expect(im!.cx).toBeCloseTo(im!.w_vp / 2, 1)
    expect(im!.cy).toBeCloseTo(im!.h_vp / 2, 1)
  })
  it('centres on the visible CropBox (clipped to MediaBox), with rotation', async () => {
    for (const rot of [0, 90, 270]) {
      const out = await watermark(await customPdf(p => { p.setCropBox(20, 10, 160, 60); p.setRotation(degrees(rot)) }, [300, 300]), { ...hi, angle: 30 })
      const [im] = await paintedImages(out, 1)
      expect(im!.cx).toBeCloseTo(im!.w_vp / 2, 1)
      expect(im!.cy).toBeCloseTo(im!.h_vp / 2, 1)
    }
  })
  it('rejects a corrupt image with a ValidationError', async () => {
    await expect(watermark(await makePdf(), { ...hi, textImage: { ...IMG, png: new Uint8Array([1, 2, 3]) } })).rejects.toBeInstanceOf(ValidationError)
  })
  it('Latin text with no image is unchanged (vector text)', async () => {
    const out = await watermark(await makePdf({ pages: 1 }), wm)
    expect(await paintedImages(out, 1)).toHaveLength(0)
  })
  it('empty text still fails first, even with an image', async () => {
    await expect(watermark(await makePdf(), { ...hi, text: ' ' })).rejects.toBeInstanceOf(ValidationError)
  })
})

describe('addPageNumbers', () => {
  it('writes "n of N" starting at start', async () => {
    const texts = await pageTexts(await addPageNumbers(await makePdf({ pages: 3 }), { ...pn, start: 5 }))
    expect(texts[0]).toContain('5 of 7')
    expect(texts[2]).toContain('7 of 7')
  })
  it('works on rotated pages without throwing', async () => {
    const texts = await pageTexts(await addPageNumbers(await makePdf({ pages: 2, rotations: [90, 270] }), { ...pn, format: 'page-n' }))
    expect(texts[1]).toContain('Page 2')
  })
})

// Where pdf.js says a text run appears on the *displayed* page: viewer
// coordinates (origin top-left, y down), plus the on-screen baseline angle
// in degrees (0 = left-to-right, positive = counter-clockwise as seen).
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
  return { x0, y0, x1, y1, w: vp.width, h: vp.height, angle: (Math.atan2(-(y1 - y0), x1 - x0) * 180) / Math.PI }
}

describe('stamp placement on rotated pages (checked with pdf.js, /Rotate is clockwise)', () => {
  const rotations = [0, 90, 180, 270]
  it('page numbers: bottom-center sits at the displayed bottom, centred and upright', async () => {
    const out = await addPageNumbers(await makePdf({ pages: 4, rotations }), { ...pn, start: 100, format: 'n-of-total', fontSize: 10 })
    for (let p = 1; p <= 4; p++) {
      const t = await displayedText(out, p, `${99 + p} of 103`)
      expect(t.angle).toBeCloseTo(0, 1)
      expect(t.y0).toBeCloseTo(t.h - 28, 0)
      expect((t.x0 + t.x1) / 2).toBeCloseTo(t.w / 2, 0)
    }
  })
  it('page numbers: top-left sits at the displayed top-left', async () => {
    const out = await addPageNumbers(await makePdf({ pages: 4, rotations }), { ...pn, position: 'top-left', start: 100, format: 'n-of-total', fontSize: 10 })
    for (let p = 1; p <= 4; p++) {
      const t = await displayedText(out, p, `${99 + p} of 103`)
      expect(t.angle).toBeCloseTo(0, 1)
      expect(t.x0).toBeCloseTo(28, 0)
      expect(t.y0).toBeCloseTo(28 + 10, 0) // baseline is one font size below the top margin
    }
  })
  it('watermark: centred on the displayed page at the requested angle, for every rotation', async () => {
    const out = await watermark(await makePdf({ pages: 4, rotations }), { ...wm, angle: 45 })
    for (let p = 1; p <= 4; p++) {
      const t = await displayedText(out, p, 'DRAFT')
      expect(t.angle).toBeCloseTo(45, 1)
      // pdf.js reports the baseline; the visual centre is ~fontSize/3 above it, perpendicular to the text.
      const a = (45 * Math.PI) / 180, lift = wm.fontSize / 3
      expect((t.x0 + t.x1) / 2 - lift * Math.sin(a)).toBeCloseTo(t.w / 2, 0)
      expect((t.y0 + t.y1) / 2 - lift * Math.cos(a)).toBeCloseTo(t.h / 2, 0)
    }
  })
})

// Raw user-space text run (font size, baseline origin) straight from pdf.js.
async function rawText(bytes: Uint8Array, needle: string) {
  const task = getDocument({ data: bytes.slice() })
  const page = await (await task.promise).getPage(1)
  const tc = await page.getTextContent()
  const it = tc.items.find(i => 'str' in i && i.str.includes(needle)) as { transform: number[] }
  await task.destroy()
  return { size: Math.hypot(it.transform[0]!, it.transform[1]!), x: it.transform[4]!, y: it.transform[5]! }
}

async function customPdf(setup: (page: PDFPage) => void, size: [number, number] = [100, 100]) {
  const doc = await PDFDocument.create()
  const page = doc.addPage(size)
  setup(page)
  return doc.save()
}
const withUnit = (v: PDFNumber | PDFName | number) => (page: PDFPage) =>
  page.node.set(PDFName.of('UserUnit'), typeof v === 'number' ? PDFNumber.of(v) : v)

describe('/UserUnit', () => {
  const opts = { ...pn, format: 'n' as const, fontSize: 10 }
  it('page numbers keep their physical size: on a UserUnit=10 page, units are 10x bigger so font and margin are 1/10 in units', async () => {
    const base = await rawText(await addPageNumbers(await customPdf(() => {}), opts), '1')
    const big = await rawText(await addPageNumbers(await customPdf(withUnit(10)), opts), '1')
    expect(big.size).toBeCloseTo(base.size / 10, 3)
    expect(big.y).toBeCloseTo(base.y / 10, 3) // bottom margin is the baseline height
  })
  it('watermark font size keeps its physical size under UserUnit', async () => {
    const base = await rawText(await watermark(await customPdf(() => {}, [600, 600]), wm), 'DRAFT')
    const big = await rawText(await watermark(await customPdf(withUnit(4), [600, 600]), wm), 'DRAFT')
    expect(big.size).toBeCloseTo(base.size / 4, 3)
  })
  it('invalid UserUnit (0, negative, a name) behaves as 1', async () => {
    const base = await rawText(await addPageNumbers(await customPdf(() => {}), opts), '1')
    for (const bad of [0, -3, PDFName.of('Ten')]) {
      const t = await rawText(await addPageNumbers(await customPdf(withUnit(bad)), opts), '1')
      expect(t.size).toBeCloseTo(base.size, 3)
      expect(t.x).toBeCloseTo(base.x, 3)
      expect(t.y).toBeCloseTo(base.y, 3)
    }
  })
})

describe('CropBox is clipped to MediaBox', () => {
  const opts = { ...pn, format: 'n' as const, position: 'bottom-left' as const, fontSize: 10 }
  it('a CropBox larger than MediaBox places the stamp inside the MediaBox', async () => {
    const out = await addPageNumbers(await customPdf(p => p.setCropBox(-50, -50, 300, 300)), opts)
    const t = await rawText(out, '1')
    expect(t.x).toBeCloseTo(28, 3)
    expect(t.y).toBeCloseTo(28, 3)
  })
  it('a CropBox partly outside is intersected', async () => {
    const out = await addPageNumbers(await customPdf(p => p.setCropBox(20, 10, 200, 200)), opts)
    const t = await rawText(out, '1')
    expect(t.x).toBeCloseTo(20 + 28, 3)
    expect(t.y).toBeCloseTo(10 + 28, 3)
  })
  it('a CropBox entirely outside falls back to the MediaBox', async () => {
    const out = await addPageNumbers(await customPdf(p => p.setCropBox(500, 500, 10, 10)), opts)
    const t = await rawText(out, '1')
    expect(t.x).toBeCloseTo(28, 3)
    expect(t.y).toBeCloseTo(28, 3)
  })
})

describe('page numbers as pictures (non-Latin digits / words)', () => {
  const png = (n: number) => ({ png: new Uint8Array(PNG_1X1), widthPt: 20 + n, heightPt: 12 })
  const imageNames = async (bytes: Uint8Array) => {
    const doc = await PDFDocument.load(bytes)
    return doc.getPages().map(p => (p.node.Resources()?.lookup(PDFName.of('XObject')) as { keys(): unknown[] } | undefined)?.keys().length ?? 0)
  }
  it('without pictures, non-Latin digits throw (the lib API stays safe)', async () => {
    await expect(addPageNumbers(await makePdf({ pages: 2 }), { ...pn, digits: 'devanagari' })).rejects.toBeInstanceOf(UnsupportedTextError)
  })
  it('draws one picture per page and adds no vector text', async () => {
    const out = await addPageNumbers(await makePdf({ pages: 3 }), { ...pn, format: 'n', digits: 'devanagari', textImages: [png(0), png(1), png(2)] })
    expect(await imageNames(out)).toEqual([1, 1, 1])
    expect(await pageTexts(out)).toEqual(['Page 1', 'Page 2', 'Page 3'])
  })
  it('rejects a picture list of the wrong length', async () => {
    await expect(addPageNumbers(await makePdf({ pages: 3 }), { ...pn, textImages: [png(0)] })).rejects.toBeInstanceOf(ValidationError)
  })
  it('lands on the displayed page for every rotation and position', async () => {
    const rotations = [0, 90, 180, 270]
    for (const position of ['bottom-center', 'top-right'] as const) {
      const img = png(0)
      const out = await addPageNumbers(await makePdf({ pages: 4, rotations }), { ...pn, position, format: 'n', textImages: [img, img, img, img] })
      for (let p = 1; p <= 4; p++) {
        const [im] = await paintedImages(out, p)
        expect(im!.w).toBeCloseTo(20); expect(im!.h).toBeCloseTo(12)
        if (position === 'bottom-center') { expect(im!.cx).toBeCloseTo(im!.w_vp / 2, 0); expect(im!.cy).toBeGreaterThan(im!.h_vp - 50) }
        else { expect(im!.cx).toBeGreaterThan(im!.w_vp - 60); expect(im!.cy).toBeLessThan(50) }
      }
    }
  })
  it('equal picture objects are embedded once and shared by every page', async () => {
    const img = png(0)
    const out = await addPageNumbers(await makePdf({ pages: 5 }), { ...pn, format: 'n', textImages: [img, img, img, img, img] })
    const doc = await PDFDocument.load(out)
    const refs = new Set(doc.getPages().map(p => (p.node.Resources()!.lookup(PDFName.of('XObject')) as unknown as { values(): unknown[] }).values()[0]))
    expect(refs.size).toBe(1)
  })
})

describe('watermark image XObject sharing (#6)', () => {
  it('embeds the picture once for all pages', async () => {
    const out = await watermark(await makePdf({ pages: 20 }), hi)
    const doc = await PDFDocument.load(out)
    // Every page points at the same image object (its soft mask is a second, shared stream).
    const refs = new Set(doc.getPages().map(p => String((p.node.Resources()!.lookup(PDFName.of('XObject')) as unknown as { values(): unknown[] }).values()[0])))
    expect(doc.getPageCount()).toBe(20)
    expect(refs.size).toBe(1)
    const images = doc.context.enumerateIndirectObjects().filter(([, o]) => (o as { dict?: { get(n: unknown): unknown } }).dict?.get(PDFName.of('Subtype')) === PDFName.of('Image'))
    expect(images.length).toBeLessThanOrEqual(2)
  })
})

describe('page number margin', () => {
  it('moves the number away from the edge by the requested distance', async () => {
    const yOf = async (margin?: number) => {
      const out = await addPageNumbers(await makePdf({ pages: 1 }), { ...pn, format: 'n', margin })
      const page = await (await getDocument({ data: out.slice() }).promise).getPage(1)
      const tc = await page.getTextContent()
      const item = tc.items.find(i => 'str' in i && i.str === '1') as { transform: number[] }
      return item.transform[5]!
    }
    expect(Math.round(await yOf())).toBe(28)
    expect(Math.round(await yOf(60))).toBe(60)
  })
})
