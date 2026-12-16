import { Canvas } from '@napi-rs/canvas'
import { getDocument } from 'pdfjs-dist/legacy/build/pdf.mjs'
import { describe, expect, it } from 'vitest'
import { ValidationError } from '../lib/errors'
import { pageTexts } from '../test/fixtures'
import { answerSheets, fieldNames, omrSheets, type PhotoOptions, photoSheets, type SheetPage } from './print-sheets-layout'
import { sheetPdf } from './print-sheets-pdf'

const photo: PhotoOptions = { paper: '4 × 6 in', orientation: 'portrait', margin: 2.5, spacing: 1.5,
  width: 31.2, height: 46, mode: 'crop', guides: true, copies: [8, 3] }
const frames = (page: SheetPage) => page.marks.filter(m => m.kind === 'photo')
const text = (page: SheetPage) => page.marks.filter(m => m.kind === 'text').map(m => m.value)

function jpeg(colour: string) {
  const g = new Canvas(40, 20).getContext('2d')
  g.fillStyle = colour
  g.fillRect(0, 0, 40, 20)
  return new Uint8Array(g.canvas.toBuffer('image/jpeg')).buffer
}

// An independent reader, at five pixels per mm. Inspect the visible page
// rather than trusting coordinates sent into the PDF writer.
async function rendered(bytes: Uint8Array, index = 0) {
  const task = getDocument({ data: bytes.slice(), useSystemFonts: false,
    standardFontDataUrl: `${process.cwd()}/node_modules/pdfjs-dist/standard_fonts/` })
  try {
    const pdf = await task.promise
    const page = await pdf.getPage(index + 1)
    const viewport = page.getViewport({ scale: 5 * 25.4 / 72 })
    const canvas = new Canvas(Math.round(viewport.width), Math.round(viewport.height))
    await page.render({ canvas: canvas as unknown as HTMLCanvasElement, viewport }).promise
    return {
      pages: pdf.numPages, width: viewport.width / 5, height: viewport.height / 5,
      pixel: (x: number, y: number) => [...canvas.getContext('2d').getImageData(Math.floor(x * 5), Math.floor(y * 5), 1, 1).data.slice(0, 3)],
    }
  } finally { await task.destroy() }
}

describe('photo sheets', () => {
  it('fits exact decimal widths, keeps per-photo counts across sheets and uses no trailing gutter', () => {
    const { capacity, pages, summary } = photoSheets(photo)
    expect(capacity).toBe(9)
    expect(summary).toContain('2 copies on later pages')
    expect(pages.map(p => frames(p).map(m => m.index))).toEqual([[0, 0, 0, 0, 0, 0, 0, 0, 1], [1, 1]])
    const last = frames(pages[0]!).at(-1)!
    expect(last.x + last.width).toBeCloseTo(101.6 - 2.5, 8)
    expect(last.y).toBe(97.5)
    expect(pages[0]!.marks.filter(m => m.kind === 'box')).toHaveLength(9)
    expect(photoSheets({ ...photo, width: 31.3 }).capacity).toBe(6)
    const exact = photoSheets({ ...photo, guides: false, copies: [1, 17] })
    expect(exact.pages).toHaveLength(2)
    expect(exact.pages.flatMap(p => p.marks)).toHaveLength(18)
  })

  it('honours the orientation and rejects impossible or unsafe batches before decoding', () => {
    expect(photoSheets({ ...photo, orientation: 'landscape' })).toMatchObject({ width: 152.4, height: 101.6, capacity: 8 })
    expect(photoSheets({ ...photo, paper: 'US Letter', orientation: 'landscape' })).toMatchObject({ width: 279.4, height: 215.9 })
    const full = { ...photo, width: 101.6, height: 152.4, margin: 0, spacing: 0 }
    expect(photoSheets({ ...full, copies: [100, 100, 50] }).pages).toHaveLength(250)
    expect(() => photoSheets({ ...full, copies: [100, 100, 51] })).toThrow(/250 pages/)
    expect(() => photoSheets({ ...full, margin: 0.1 })).toThrow(/No photo fits/)
    for (const invalid of [{ spacing: -1 }, { width: 0 }, { margin: NaN }, { height: 5.01 }, { copies: [] },
      { copies: [0] }, { copies: [1.5] }, { copies: [101] }, { copies: Array(51).fill(1) }]) {
      expect(() => photoSheets({ ...photo, ...invalid })).toThrow(ValidationError)
    }
  })

  it('prints the requested mm frames and gaps on both pages, without scaling the partly filled page', async () => {
    const plan = photoSheets({ ...photo, orientation: 'landscape', copies: [7, 2] })
    const bytes = await sheetPdf({ plan, photos: [jpeg('red'), jpeg('blue')] })
    const first = await rendered(bytes), last = await rendered(bytes, 1)
    expect(first.pages).toBe(2)
    expect(first.width).toBeCloseTo(152.4, 4)
    expect(first.height).toBeCloseTo(101.6, 4)
    expect(first.pixel(1, 20)).toEqual([255, 255, 255])
    expect(first.pixel(3, 20)[1]).toBeLessThan(20)
    expect(first.pixel(33, 20)[1]).toBeLessThan(20)
    expect(first.pixel(34.4, 20)).toEqual([255, 255, 255])
    expect(first.pixel(5, 49.2)).toEqual([255, 255, 255])
    expect(first.pixel(110, 60)[0]).toBeLessThan(20)
    expect(last.pixel(3, 20)[0]).toBeLessThan(20)
    expect(last.pixel(36, 20)).toEqual([255, 255, 255])
  })
})

describe('OMR sheets', () => {
  it.each([2, 3, 4, 5, 6, 7, 8])('keeps %i options per question legible inside the widest margins', choices => {
    const { pages } = omrSheets({ choices, questions: 500, fields: [...fieldNames], margin: 30 })
    const numbers = pages.flatMap(text).filter(v => /^\d+$/.test(v)).map(Number)
    expect(numbers).toEqual(Array.from({ length: 500 }, (_, i) => i + 1))
    for (const [i, page] of pages.entries()) {
      const labels = text(page)
      expect(labels).toContain(`Page ${i + 1} of ${pages.length}`)
      expect(labels).toEqual(expect.arrayContaining([...fieldNames, ...'ABCDEFGH'.slice(0, choices)]))
      const circles = page.marks.filter(m => m.kind === 'bubble')
      expect(circles.length).toBeGreaterThan(0)
      expect(circles).toHaveLength(labels.filter(s => /^\d+$/.test(s)).length * choices)
      expect(circles.every(({ x, y, radius: r }) => r >= 2.3 && x - r > 30 && x + r < 180 && y - r > 30 && y + r < 267)).toBe(true)
      expect(circles.every(({ x }, j) => !(j % choices) || x - circles[j - 1]!.x >= 7.49)).toBe(true)
    }
  })

  it('adds an extra sheet only when needed, with empty rings and selectable question numbers in the PDF', async () => {
    const settings = { questions: 100, choices: 4, fields: ['Name' as const], margin: 12 }
    expect(omrSheets(settings).pages).toHaveLength(1)
    const plan = omrSheets({ ...settings, questions: 101 })
    expect(plan.pages).toHaveLength(2)
    const bytes = await sheetPdf({ plan, photos: [] })
    const labels = await pageTexts(bytes)
    expect(labels[1]).toContain('Page 2 of 2')
    expect(labels[1]).toContain('101')
    expect(labels[1]).not.toContain('Roll number')
    const last = await rendered(bytes, 1)
    expect(last.width).toBeCloseTo(210, 4)
    expect(last.height).toBeCloseTo(297, 4)
    const bubble = plan.pages[1]!.marks.find(m => m.kind === 'bubble')!
    expect(last.pixel(bubble.x, bubble.y)).toEqual([255, 255, 255])
    expect(last.pixel(bubble.x + bubble.radius, bubble.y)[0]).toBeLessThan(180)
  })

  it('rejects invalid counts, choices and margins', () => {
    for (const invalid of [{ questions: 0 }, { questions: 501 }, { questions: 1.5 }, { choices: 1 }, { choices: 9 },
      { choices: NaN }, { margin: 0 }, { margin: 31 }]) {
      expect(() => omrSheets({ questions: 1, choices: 4, margin: 12, fields: [], ...invalid })).toThrow(ValidationError)
    }
  })
})

describe('written answer sheets', () => {
  it.each(['ruled', 'boxed'] as const)('keeps %s answers intact with their variable marks and spaces', async style => {
    const answers = [{ lines: 19, marks: 5.5 }, { lines: 9, marks: 1 }, { lines: 2, marks: 0 }]
    const plan = answerSheets({ answers, style, margin: 12, fields: ['Name', 'Roll number'] })
    expect(plan.pages.map(p => p.label)).toEqual(['Questions 1–2', 'Question 3'])
    for (const [i, page] of plan.pages.entries()) {
      const writing = page.marks.slice(page.marks.findIndex(m => m.kind === 'text' && m.value.startsWith('Question ')))
      if (style === 'boxed') {
        const boxes = writing.filter(m => m.kind === 'box')
        expect(boxes.map(b => b.height)).toEqual(i ? [16] : [152, 72])
        expect(boxes.every(b => b.y + b.height < 285 && b.x > 12 && b.x + b.width < 198)).toBe(true)
      } else {
        const rules = writing.filter(m => m.kind === 'line')
        expect(rules).toHaveLength(i ? 2 : 28)
        expect(rules[1]!.y - rules[0]!.y).toBe(8)
        expect(rules.at(-1)!.y).toBeLessThan(285)
      }
    }
    const labels = await pageTexts(await sheetPdf({ plan, photos: [] }))
    expect(labels).toHaveLength(2)
    expect(labels[0]).toMatch(/Question 1.*5\.5 marks.*Question 2.*1 mark/)
    expect(labels[1]).toMatch(/Roll number.*Page 2 of 2.*Question 3/)
    expect(labels[1]).not.toContain('mark')
  })

  it('fits a full-height block exactly and rejects one that would clip instead of orphaning the heading', () => {
    const full = { style: 'ruled' as const, margin: 10, fields: [], answers: [{ lines: 32, marks: 0 }] }
    const { pages } = answerSheets(full)
    expect(pages).toHaveLength(1)
    expect(pages[0]!.marks.at(-1)).toMatchObject({ kind: 'line', y: 286.75 })
    expect(() => answerSheets({ ...full, margin: 11 })).toThrow(/will not fit/)
    expect(() => answerSheets({ ...full, fields: ['Date'] })).toThrow(/will not fit/)
    for (const answers of [[], [{ lines: 0, marks: 1 }], [{ lines: 1, marks: -1 }], [{ lines: 1, marks: 1.1 }], Array(201).fill(full.answers[0])])
      expect(() => answerSheets({ ...full, answers })).toThrow(ValidationError)
  })
})
