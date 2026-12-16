import { readFileSync } from 'node:fs'
import { zlibSync } from 'fflate'
import { describe, expect, it } from 'vitest'
import { PDFDocument, PDFName, PDFNumber, type PDFRawStream, StandardFonts, concatTransformationMatrix, drawObject, popGraphicsState, pushGraphicsState, type PDFContext, type PDFDict, type PDFRef } from 'pdf-lib'
import { compressImages, targetSize, toRgba, unpredictPng, type ImageCodec, type SourceImage } from './pdf-compress'
import { encryptPdf, optimizePdf } from './qpdf-ops'
import { LEAK_MARKER, makePdf, pageTexts } from '../test/fixtures'
import { nodeQpdfFactory } from '../test/qpdf-node'

type LiteralObject = NonNullable<Parameters<PDFContext['flateStream']>[1]>

// A real 40 x 20 JPEG stands in for whatever the browser's encoder would write;
// the canvas codec itself is covered by e2e in real browsers.
const SMALL_JPEG = new Uint8Array(readFileSync(`${process.cwd()}/tests/fixtures/landscape-orient1.jpg`))
const ROTATED_JPEG = new Uint8Array(readFileSync(`${process.cwd()}/tests/fixtures/landscape-orient6.jpg`))

function fakeCodec(calls: { src: SourceImage; o: { quality: number; width: number; height: number } }[] = []): ImageCodec {
  return {
    async recode(src, o) {
      calls.push({ src, o })
      if (src.kind === 'rgba') expect(src.data.length).toBe(src.width * src.height * 4)
      return { jpeg: SMALL_JPEG, width: 40, height: 20 }
    },
  }
}

// Deterministic noisy gradient: compresses badly with Flate, like a photo.
function pixels(w: number, h: number, comps: 1 | 3): Uint8Array {
  const out = new Uint8Array(w * h * comps)
  let s = 12345
  for (let i = 0; i < out.length; i++) {
    s = (s * 1103515245 + 12345) >>> 0
    const px = Math.floor(i / comps)
    out[i] = (((px % w) * 255) / w + (s >>> 24) / 4) & 0xff
  }
  return out
}

interface ImgSpec { w: number; h: number; comps?: 1 | 3; extra?: LiteralObject; jpeg?: Uint8Array; smask?: boolean; icc?: string /* profile description text */ }

async function imagePdf(specs: ImgSpec[], o: { marker?: boolean } = {}): Promise<{ bytes: Uint8Array; refs: PDFRef[] }> {
  const doc = await PDFDocument.create()
  const font = await doc.embedFont(StandardFonts.Helvetica)
  const refs: PDFRef[] = []
  for (const [i, sp] of specs.entries()) {
    const page = doc.addPage([595, 842])
    page.drawText(`Page ${i + 1}${o.marker ? ` ${LEAK_MARKER}` : ''}`, { x: 50, y: 760, size: 24, font })
    const comps = sp.comps ?? 3
    const dict: LiteralObject = { Type: 'XObject', Subtype: 'Image', Width: sp.w, Height: sp.h, BitsPerComponent: 8, ColorSpace: comps === 3 ? 'DeviceRGB' : 'DeviceGray', ...sp.extra }
    if (sp.smask) {
      dict.SMask = doc.context.register(doc.context.flateStream(pixels(sp.w, sp.h, 1), { Type: 'XObject', Subtype: 'Image', Width: sp.w, Height: sp.h, BitsPerComponent: 8, ColorSpace: 'DeviceGray' }))
    }
    if (sp.icc) {
      const profile = doc.context.flateStream(new TextEncoder().encode(`\0\0\0\0 desc ${sp.icc}`), { N: comps })
      dict.ColorSpace = doc.context.obj([PDFName.of('ICCBased'), doc.context.register(profile)])
    }
    const stream = sp.jpeg
      ? doc.context.stream(sp.jpeg, { ...dict, Filter: 'DCTDecode' })
      : doc.context.flateStream(pixels(sp.w, sp.h, comps), dict)
    const ref = doc.context.register(stream)
    refs.push(ref)
    const name = page.node.newXObject('Im', ref)
    page.pushOperators(pushGraphicsState(), concatTransformationMatrix(400, 0, 0, 400, 50, 100), drawObject(name), popGraphicsState())
  }
  return { bytes: await doc.save(), refs }
}

const imageDict = async (bytes: Uint8Array, ref: PDFRef) => {
  const doc = await PDFDocument.load(bytes)
  return (doc.context.lookup(ref) as PDFRawStream).dict
}
const name = (d: PDFDict, k: string) => (d.lookup(PDFName.of(k)) as PDFName | undefined)?.decodeText()
const n = (d: PDFDict, k: string) => (d.lookup(PDFName.of(k)) as PDFNumber).asNumber()

describe('compressImages', () => {
  it('re-encodes an image-heavy PDF: smaller, opens in pdf.js, same pages and text', async () => {
    const { bytes, refs } = await imagePdf([{ w: 300, h: 300 }, { w: 300, h: 200 }, { w: 200, h: 300 }], { marker: true })
    const before = await pageTexts(bytes)
    const r = await compressImages(bytes, { quality: 0.7, maxDpi: 150 }, fakeCodec())
    expect(r.replaced).toBe(3)
    expect(r.bytes.length).toBeLessThan(bytes.length / 4)
    expect(await pageTexts(r.bytes)).toEqual(before)
    expect(before).toEqual([`Page 1 ${LEAK_MARKER}`, `Page 2 ${LEAK_MARKER}`, `Page 3 ${LEAK_MARKER}`])
    const out = await PDFDocument.load(r.bytes)
    expect(out.getPageCount()).toBe(3)
    const d = await imageDict(r.bytes, refs[0]!)
    expect(name(d, 'Filter')).toBe('DCTDecode')
    expect(d.has(PDFName.of('DecodeParms'))).toBe(false)
    expect([n(d, 'Width'), n(d, 'Height')]).toEqual([40, 20])
    // The input is not modified.
    expect(name(await imageDict(bytes, refs[0]!), 'Filter')).toBe('FlateDecode')
  })

  it('passes JPEG images to the codec as JPEG, and gray images as RGBA, switching them to DeviceRGB', async () => {
    const calls: Parameters<typeof fakeCodec>[0] = []
    const big = new Uint8Array(4096); big.set(SMALL_JPEG) // a JPEG stream big enough to be worth trying
    const { bytes, refs } = await imagePdf([{ w: 40, h: 20, jpeg: big }, { w: 100, h: 100, comps: 1 }])
    const r = await compressImages(bytes, { quality: 0.5, maxDpi: 0 }, fakeCodec(calls))
    expect(calls.map(c => c.src.kind)).toEqual(['jpeg', 'rgba'])
    expect(calls[0]!.o).toEqual({ quality: 0.5, width: 40, height: 20 })
    expect(r.replaced).toBe(2)
    expect(name(await imageDict(r.bytes, refs[1]!), 'ColorSpace')).toBe('DeviceRGB')
  })

  it('scales images down to a full page at the chosen dpi', async () => {
    const calls: Parameters<typeof fakeCodec>[0] = []
    const { bytes } = await imagePdf([{ w: 1000, h: 500 }])
    await compressImages(bytes, { quality: 0.7, maxDpi: 72 }, fakeCodec(calls))
    // Largest page side 842 pt = 842 px at 72 dpi.
    expect(calls[0]!.o).toMatchObject({ width: 842, height: 421 })
    expect(targetSize(1000, 500, 842, 0)).toEqual({ width: 1000, height: 500 })
    expect(targetSize(500, 400, 842, 150)).toEqual({ width: 500, height: 400 })
  })

  it('passes a custom full-page cap, quality and grayscale to the encoder together', async () => {
    const calls: Parameters<typeof fakeCodec>[0] = []
    const { bytes } = await imagePdf([{ w: 1200, h: 600 }])
    const r = await compressImages(bytes, { quality: 0.63, maxDpi: 96, grayscale: true }, fakeCodec(calls))
    expect(calls[0]!.o).toEqual({ width: 1123, height: 562, quality: 0.63, grayscale: true })
    expect(r.stats.scaledTo).toBe(96)
  })

  it('skips oversized Flate images before decoding, and preserves profiled images', async () => {
    const { bytes, refs } = await imagePdf([{ w: 64, h: 64 }, { w: 64, h: 64, icc: 'Adobe RGB (1998)' }])
    const doc = await PDFDocument.load(bytes)
    const d = (doc.context.lookup(refs[0]!) as PDFRawStream).dict
    d.set(PDFName.of('Width'), PDFNumber.of(7000))
    d.set(PDFName.of('Height'), PDFNumber.of(6000))
    const calls: Parameters<typeof fakeCodec>[0] = []
    const r = await compressImages(await doc.save(), { quality: 0.7, maxDpi: 150, grayscale: true }, fakeCodec(calls))
    expect(calls).toHaveLength(0)
    expect(r.stats).toMatchObject({ tooLarge: 1, unsupported: 1, notSmaller: 0, replaced: 0 })
  })

  it('re-saves a phone photo with an EXIF orientation tag and hands the codec the orientation', async () => {
    const calls: Parameters<typeof fakeCodec>[0] = []
    const rotated = new Uint8Array(4096); rotated.set(ROTATED_JPEG)
    const { bytes } = await imagePdf([{ w: 40, h: 20, jpeg: rotated }])
    const r = await compressImages(bytes, { quality: 0.7, maxDpi: 150 }, fakeCodec(calls))
    expect(calls).toHaveLength(1)
    expect(calls[0]!.src).toMatchObject({ kind: 'jpeg', width: 40, height: 20, orientation: 6 })
    expect(r.stats).toMatchObject({ images: 1, replaced: 1 })
  })

  it('leaves a photo with a colour profile other than sRGB alone, and re-saves one tagged sRGB', async () => {
    const calls: Parameters<typeof fakeCodec>[0] = []
    const jpeg = new Uint8Array(4096); jpeg.set(SMALL_JPEG)
    const { bytes } = await imagePdf([{ w: 40, h: 20, jpeg, icc: 'Adobe RGB (1998)' }, { w: 40, h: 20, jpeg, icc: 'sRGB IEC61966-2.1' }])
    const r = await compressImages(bytes, { quality: 0.7, maxDpi: 150 }, fakeCodec(calls))
    expect(calls).toHaveLength(1)
    expect(r.stats).toMatchObject({ images: 2, unsupported: 1, replaced: 1 })
  })

  it('a photo over 16.7 MP is re-saved when the chosen resolution brings it under the limit, and counted otherwise', async () => {
    const jpeg = new Uint8Array(4096); jpeg.set(SMALL_JPEG)
    const { bytes } = await imagePdf([{ w: 6000, h: 4000, jpeg }])
    const calls: Parameters<typeof fakeCodec>[0] = []
    const scaled = await compressImages(bytes, { quality: 0.7, maxDpi: 150 }, fakeCodec(calls))
    expect(calls).toHaveLength(1)
    expect(calls[0]!.o.width * calls[0]!.o.height).toBeLessThanOrEqual(4096 * 4096)
    expect(scaled.stats).toMatchObject({ replaced: 1, tooLarge: 0 })
    const kept = await compressImages(bytes, { quality: 0.7, maxDpi: 0 }, fakeCodec())
    expect(kept.stats).toMatchObject({ replaced: 0, tooLarge: 1, notSmaller: 0 })
    const huge = await imagePdf([{ w: 12000, h: 9000, jpeg }])
    expect((await compressImages(huge.bytes, { quality: 0.7, maxDpi: 150 }, fakeCodec())).stats).toMatchObject({ replaced: 0, tooLarge: 1 })
  })

  it('leaves masks, Decode arrays and non-8-bit images alone', async () => {
    const calls: Parameters<typeof fakeCodec>[0] = []
    const { bytes, refs } = await imagePdf([
      { w: 100, h: 100, smask: true },
      { w: 100, h: 100, extra: { Decode: [1, 0, 1, 0, 1, 0] } },
      { w: 100, h: 100, extra: { ImageMask: true } },
    ])
    const r = await compressImages(bytes, { quality: 0.7, maxDpi: 150 }, fakeCodec(calls))
    // The image with a soft mask is left alone too: the mask would no longer match its size (#47).
    expect(calls).toHaveLength(0)
    expect(r.replaced).toBe(0)
    expect(r.stats).toMatchObject({ images: 3, masked: 1, unsupported: 2, replaced: 0 })
    const base = await imageDict(r.bytes, refs[0]!)
    expect(n(base, 'Width')).toBe(100)
    expect(name(base, 'Filter')).toBe('FlateDecode')
    const smask = (await PDFDocument.load(r.bytes)).context.lookup(base.get(PDFName.of('SMask'))) as PDFRawStream
    expect(n(smask.dict, 'Width')).toBe(100)
  })

  it('reports why images were left, and the dpi cap that applied', async () => {
    const { bytes } = await imagePdf([{ w: 300, h: 300 }, { w: 100, h: 100, smask: true }])
    const r = await compressImages(bytes, { quality: 0.7, maxDpi: 72 }, fakeCodec())
    expect(r.stats).toMatchObject({ images: 2, replaced: 1, masked: 1, notSmaller: 0 })
    expect(r.stats.scaledTo).toBe(72)
  })

  it('the dpi cap honours /UserUnit: a UserUnit 2 page is twice as big, so the cap is twice as large', async () => {
    const { bytes } = await imagePdf([{ w: 1000, h: 500 }])
    const doc = await PDFDocument.load(bytes)
    doc.getPage(0).node.set(PDFName.of('UserUnit'), PDFNumber.of(2))
    const calls: Parameters<typeof fakeCodec>[0] = []
    await compressImages(await doc.save(), { quality: 0.7, maxDpi: 72 }, fakeCodec(calls))
    expect(calls[0]!.o).toMatchObject({ width: 1000, height: 500 }) // the cap is 1684 px, not 842
  })

  it('keeps an image when the new JPEG is not smaller, and returns the input unchanged when nothing changed', async () => {
    const { bytes } = await imagePdf([{ w: 40, h: 20, jpeg: SMALL_JPEG.slice() }])
    const r = await compressImages(bytes, { quality: 0.7, maxDpi: 150 }, fakeCodec())
    expect(r.replaced).toBe(0)
    expect(r.bytes).toEqual(bytes)
    const none = await compressImages(bytes, { quality: 0.7, maxDpi: 150 }, null)
    expect(none).toMatchObject({ replaced: 0, candidates: 0 })
  })

  it('skips an image whose codec fails', async () => {
    const { bytes } = await imagePdf([{ w: 100, h: 100 }])
    const r = await compressImages(bytes, { quality: 0.7, maxDpi: 150 }, { recode: async () => { throw new Error('decode') } })
    expect(r.replaced).toBe(0)
    expect(r.stats).toMatchObject({ unsupported: 1, notSmaller: 0 })
  })

  it('refuses password-protected PDFs', async () => {
    const enc = await encryptPdf(nodeQpdfFactory, await makePdf(), { userPassword: 'x', ownerPassword: 'x' })
    await expect(compressImages(enc, { quality: 0.7, maxDpi: 150 }, fakeCodec())).rejects.toMatchObject({ name: 'EncryptedPdfError' })
  })
})

describe('Flate image decoding', () => {
  it('reverses PNG predictors (None, Sub, Up, Average, Paeth)', async () => {
    const w = 5, comps = 3, h = 5
    const img = pixels(w, h, comps)
    const row = w * comps
    const enc = new Uint8Array((row + 1) * h)
    for (let y = 0; y < h; y++) {
      const type = y % 5
      enc[y * (row + 1)] = type
      for (let x = 0; x < row; x++) {
        const v = img[y * row + x]!
        const a = x >= comps ? img[y * row + x - comps]! : 0
        const b = y > 0 ? img[(y - 1) * row + x]! : 0
        const c = x >= comps && y > 0 ? img[(y - 1) * row + x - comps]! : 0
        const q = a + b - c, pa = Math.abs(q - a), pb = Math.abs(q - b), pc = Math.abs(q - c)
        const p = [0, a, b, (a + b) >> 1, pa <= pb && pa <= pc ? a : pb <= pc ? b : c][type]!
        enc[y * (row + 1) + 1 + x] = (v - p) & 0xff
      }
    }
    expect(unpredictPng(enc, w, comps, h)).toEqual(img)
    expect(unpredictPng(enc.subarray(0, 10), w, comps, h)).toBeNull()
  })

  it('decodes a predictor-encoded Flate image for the codec', async () => {
    const w = 64, h = 64
    const img = pixels(w, h, 3)
    const filtered = new Uint8Array((w * 3 + 1) * h)
    for (let y = 0; y < h; y++) filtered.set(img.subarray(y * w * 3, (y + 1) * w * 3), y * (w * 3 + 1) + 1) // filter type 0
    const doc = await PDFDocument.create()
    const page = doc.addPage([200, 200])
    const ref = doc.context.register(doc.context.stream(zlibSync(filtered), {
      Type: 'XObject', Subtype: 'Image', Width: w, Height: h, BitsPerComponent: 8, ColorSpace: 'DeviceRGB',
      Filter: 'FlateDecode', DecodeParms: { Predictor: 15, Colors: 3, BitsPerComponent: 8, Columns: w },
    }))
    page.pushOperators(pushGraphicsState(), concatTransformationMatrix(100, 0, 0, 100, 0, 0), drawObject(page.node.newXObject('Im', ref)), popGraphicsState())
    const calls: Parameters<typeof fakeCodec>[0] = []
    await compressImages(await doc.save(), { quality: 0.7, maxDpi: 0 }, fakeCodec(calls))
    expect(calls).toHaveLength(1)
    const src = calls[0]!.src as Extract<SourceImage, { kind: 'rgba' }>
    expect(src.data).toEqual(toRgba(img, w, h, 3))
  })

  it('expands gray samples to opaque RGBA', () => {
    expect([...toRgba(new Uint8Array([7, 9]), 2, 1, 1)]).toEqual([7, 7, 7, 255, 9, 9, 9, 255])
  })
})

describe('optimizePdf (qpdf rewrite)', () => {
  it('keeps pages and text', async () => {
    const input = await makePdf({ pages: 3, marker: true })
    const out = await optimizePdf(nodeQpdfFactory, input)
    expect(await pageTexts(out)).toEqual(await pageTexts(input))
  })
  it('refuses password-protected PDFs', async () => {
    const enc = await encryptPdf(nodeQpdfFactory, await makePdf(), { userPassword: 'x', ownerPassword: 'x' })
    await expect(optimizePdf(nodeQpdfFactory, enc)).rejects.toMatchObject({ name: 'EncryptedPdfError' })
  })
})
