import { describe, expect, it } from 'vitest'
import { PDFArray, PDFDocument, PDFName, type PDFRawStream, type PDFRef, degrees, rgb } from 'pdf-lib'
import { getDocument, OPS } from 'pdfjs-dist/legacy/build/pdf.mjs'
import { addTextLayer, encodableText, type OcrPage } from './pdf-ocr'
import { linesFromBlocks, type TessBlock } from './ocr-lines'
import { EncryptedPdfError, ValidationError } from './errors'
import { encryptPdf } from './qpdf-ops'
import { makePdf, pageTexts } from '../test/fixtures'
import { nodeQpdfFactory } from '../test/qpdf-node'

// A page with no text at all (like a scan): one filled rectangle.
async function scanLike(o: { size?: [number, number]; rotate?: number; crop?: [number, number, number, number]; pages?: number } = {}): Promise<Uint8Array> {
  const doc = await PDFDocument.create()
  for (let i = 0; i < (o.pages ?? 1); i++) {
    const p = doc.addPage(o.size ?? [600, 800])
    p.drawRectangle({ x: 10, y: 10, width: 100, height: 50, color: rgb(0.2, 0.2, 0.2) })
    if (o.rotate) p.setRotation(degrees(o.rotate))
    if (o.crop) p.setCropBox(...o.crop)
  }
  return doc.save()
}

// Image coordinates (pixels from the top-left of the page as displayed).
const LINE = { top: 100, baseline: 140, words: [{ text: 'Hello', x0: 100, x1: 300 }, { text: 'world', x0: 340, x1: 540 }] }
const page0 = (lines = [LINE], index = 0): OcrPage => ({ index, imageWidth: 1200, imageHeight: 1600, lines })

interface Item { str: string; transform: number[]; width: number }
async function items(bytes: Uint8Array, pageNo = 1, includeSpaces = false): Promise<Item[]> {
  const task = getDocument({ data: bytes.slice(), useSystemFonts: false })
  const pdf = await task.promise
  const tc = await (await pdf.getPage(pageNo)).getTextContent()
  const out = tc.items.filter((it): it is Item & typeof it => 'str' in it && (includeSpaces || it.str.trim() !== '')).map(it => ({ str: it.str, transform: it.transform as number[], width: it.width }))
  await task.destroy()
  return out
}

async function renderModes(bytes: Uint8Array): Promise<number[]> {
  const task = getDocument({ data: bytes.slice(), useSystemFonts: false })
  const list = await (await (await task.promise).getPage(1)).getOperatorList()
  const modes = list.fnArray.flatMap((fn, i) => (fn === OPS.setTextRenderingMode ? [list.argsArray[i]![0] as number] : []))
  await task.destroy()
  return modes
}

const contentRefs = async (bytes: Uint8Array, i = 0): Promise<string[]> => {
  const c = (await PDFDocument.load(bytes)).getPage(i).node.get(PDFName.of('Contents'))
  return (c instanceof PDFArray ? c.asArray() : [c]).map(r => String(r))
}

describe('addTextLayer', () => {
  it('makes the recognised words extractable, in reading order', async () => {
    const out = await addTextLayer(await scanLike(), [page0()])
    expect(await pageTexts(out)).toEqual(['Hello world'])
  })

  it('round-trips Indic words in logical order, including marks, conjuncts, joiners and mixed text, through pdf.js', async () => {
    const lines = [
      ['हिन्दी', 'परीक्षा', 'क्षेत्र', 'क्\u200dष', '२०२६।'],
      ['ગુજરાતી', 'વિદ્યાર્થી', 'શિક્ષણ', 'ક્\u200cષ', '૨૦૨૬'],
      ['Invoice', '₹१२३', 'ગુજરાત', '漢字', '📚'],
    ]
    const pages = lines.map((words, index) => page0([{
      top: 100, baseline: 140, words: words.map((text, i) => ({ text, x0: 50 + i * 220, x1: 250 + i * 220 })),
    }], index))
    const out = await addTextLayer(await scanLike({ pages: pages.length }), pages)
    for (const [i, words] of lines.entries()) {
      expect((await items(out, i + 1, true)).map(item => item.str).join('')).toBe(words.join(' '))
    }
    expect(await renderModes(out)).toEqual([3])
    const first = await items(out)
    const last = first.at(-1)!
    expect(last.transform[4]! + last.width).toBeCloseTo((250 + 4 * 220) / 2, 1)
  })

  it('maps more than one CMap block of distinct characters without dropping the last words', async () => {
    const text = Array.from({ length: 220 }, (_, i) => String.fromCodePoint(0x4e00 + i)).join('')
    const out = await addTextLayer(await scanLike(), [page0([{ top: 100, baseline: 110, words: [{ text, x0: 0, x1: 1100 }] }])])
    expect(await pageTexts(out)).toEqual([text])
  })

  it('draws the text invisibly (render mode 3)', async () => {
    const out = await addTextLayer(await scanLike(), [page0()])
    expect(await renderModes(out)).toEqual([3])
  })

  it('keeps the original content streams byte for byte and only appends', async () => {
    const input = await scanLike()
    const src = await PDFDocument.load(input)
    const c = src.getPage(0).node.get(PDFName.of('Contents'))
    const ref = (c instanceof PDFArray ? c.get(0) : c) as PDFRef
    const before = (src.context.lookup(ref) as PDFRawStream).contents
    const out = await addTextLayer(input, [page0()])
    const doc = await PDFDocument.load(out)
    const refs = await contentRefs(out)
    // pdf-lib wraps the original in q ... Q streams, then the layer comes last.
    expect(refs).toContain(String(ref))
    expect(refs.indexOf(String(ref))).toBeLessThan(refs.length - 1)
    expect((doc.context.lookup(ref) as PDFRawStream).contents).toEqual(before)
  })

  it('places words where they were seen (scale, origin at the visible box)', async () => {
    const out = await addTextLayer(await scanLike(), [page0()])
    // pdf.js joins the two words of the line into one text item.
    const its = await items(out)
    expect(its.map(i => i.str)).toEqual(['Hello world'])
    const line = its[0]!
    // 1200 px wide image of a 600 pt page: 0.5 pt per px. Baseline 140 px from the top.
    expect(line.transform[4]).toBeCloseTo(50, 3)
    expect(line.transform[5]).toBeCloseTo(800 - 70, 3)
    // "Hello " is stretched to the next word and "world" to its own box, so the
    // line ends where "world" ends: 540 px = 270 pt.
    expect(line.transform[4]! + line.width).toBeCloseTo(270, 0)
    // Font size: (140 - 100) px * 0.5 for the glyphless font's 1 em cap height.
    expect(line.transform[3]).toBeCloseTo(20, 2)
  })

  it('maps a rotated, cropped page back to user space', async () => {
    // Visible box 0..600 x 0..800 shifted by a CropBox at (50, 30); /Rotate 90
    // shows it as 800 x 600, read from a 1600 x 1200 image (0.5 pt per px).
    const input = await scanLike({ size: [700, 900], rotate: 90, crop: [50, 30, 600, 800] })
    const out = await addTextLayer(input, [{ index: 0, imageWidth: 1600, imageHeight: 1200, lines: [LINE] }])
    const [hello] = await items(out)
    // Visual (50, 600 - 70) -> user (x + w - vy, y + vx) = (50 + 600 - 530, 30 + 50)
    expect(hello!.transform[4]).toBeCloseTo(120, 3)
    expect(hello!.transform[5]).toBeCloseTo(80, 3)
    // Text runs up the page in user space (rotated 90° counter-clockwise).
    expect(hello!.transform[0]).toBeCloseTo(0, 6)
    expect(hello!.transform[1]).toBeGreaterThan(0)
    expect(await pageTexts(out)).toEqual(['Hello world'])
  })

  it('leaves pages that are not listed, or have no usable words, untouched', async () => {
    const input = await scanLike({ pages: 3 })
    const out = await addTextLayer(input, [page0([LINE], 1), page0([{ top: 0, baseline: 10, words: [{ text: '\t \n', x0: 0, x1: 10 }] }], 2)])
    expect(await pageTexts(out)).toEqual(['', 'Hello world', ''])
    expect(await contentRefs(out, 0)).toEqual(await contentRefs(input, 0))
    expect(await contentRefs(out, 2)).toEqual(await contentRefs(input, 2))
  })

  it('keeps existing text and adds to it', async () => {
    const out = await addTextLayer(await makePdf({ pages: 1 }), [page0()])
    expect(await pageTexts(out)).toEqual(['Page 1 Hello world'])
  })

  it('refuses a page index that is not in the PDF', async () => {
    await expect(addTextLayer(await scanLike(), [page0([LINE], 4)])).rejects.toBeInstanceOf(ValidationError)
  })

  it('refuses a password-protected PDF', async () => {
    const enc = await encryptPdf(nodeQpdfFactory, await scanLike(), { userPassword: 'x', ownerPassword: 'x' })
    await expect(addTextLayer(enc, [page0()])).rejects.toBeInstanceOf(EncryptedPdfError)
  })
})

describe('encodableText', () => {
  it('folds Latin print ligatures but preserves Unicode spelling and supplementary characters', () => {
    expect(encodableText('ﬁne')).toBe('fine')
    expect(encodableText('café “quoted” – ok')).toBe('café “quoted” – ok')
    expect(encodableText('क़लम ગુજરાતી 漢字abc 📚')).toBe('क़लम ગુજરાતી 漢字abc 📚')
    expect(encodableText('A\u0000B\ud800')).toBe('AB')
    expect(encodableText('a\tb\n')).toBe('a b')
  })
})

describe('linesFromBlocks', () => {
  const blocks: TessBlock[] = [{
    paragraphs: [{
      lines: [
        { bbox: { x0: 10, y0: 100, x1: 400, y1: 150 }, baseline: { x0: 10, y0: 139, x1: 400, y1: 141, has_baseline: true }, words: [
          { text: 'Hello', bbox: { x0: 10, y0: 100, x1: 150, y1: 140 }, confidence: 95 },
          { text: '~', bbox: { x0: 160, y0: 120, x1: 170, y1: 140 }, confidence: 5 },
          { text: ' world ', bbox: { x0: 200, y0: 100, x1: 400, y1: 150 }, confidence: 90 },
        ] },
        { bbox: { x0: 10, y0: 200, x1: 100, y1: 250 }, words: [{ text: 'Next', bbox: { x0: 10, y0: 200, x1: 100, y1: 250 } }] },
        { bbox: { x0: 0, y0: 0, x1: 1, y1: 1 }, words: [{ text: '  ', bbox: { x0: 0, y0: 0, x1: 1, y1: 1 } }] },
      ],
    }],
  }]

  it('keeps confident words with a line baseline, and estimates a missing one', () => {
    expect(linesFromBlocks(blocks)).toEqual([
      { top: 100, baseline: 140, words: [{ text: 'Hello', x0: 10, x1: 150 }, { text: 'world', x0: 200, x1: 400 }] },
      { top: 200, baseline: 240, words: [{ text: 'Next', x0: 10, x1: 100 }] },
    ])
  })

  it('accepts no blocks', () => {
    expect(linesFromBlocks(null)).toEqual([])
    expect(linesFromBlocks([{}])).toEqual([])
  })
})
