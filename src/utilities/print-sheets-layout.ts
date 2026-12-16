import { ValidationError } from '../lib/errors'
import type { Box, Size } from './pixels'

// Top-left origin, millimetres throughout. Only the two drawing surfaces
// convert units (to preview pixels or PDF points). Text y is the baseline.
export type Mark =
  | ({ kind: 'photo'; index: number } & Box)
  | ({ kind: 'box'; stroke: number; grey: number } & Box)
  | { kind: 'line'; x: number; y: number; end: number; stroke: number; grey: number }
  | { kind: 'bubble'; x: number; y: number; radius: number; stroke: number; grey: number }
  | { kind: 'text'; x: number; y: number; value: string; size: number; align: 'left' | 'center' | 'right'; bold: boolean }

export interface SheetPage { label: string; marks: Mark[] }
export interface SheetPlan extends Size {
  paper: string
  summary: string
  pages: SheetPage[]
  frame?: PhotoFrame
}

export const papers = {
  A4: [210, 297], A5: [148, 210], 'US Letter': [215.9, 279.4],
  '4 × 6 in': [101.6, 152.4], '5 × 7 in': [127, 177.8],
} as const
export type Paper = keyof typeof papers
export interface PhotoFrame extends Size { mode: 'fit' | 'crop' }
export interface PhotoOptions extends PhotoFrame {
  paper: Paper
  orientation: 'portrait' | 'landscape'
  margin: number
  spacing: number
  guides: boolean
  copies: number[]
}

function check(value: number, min: number, max: number, label: string, scale = 1) {
  if (!Number.isInteger(value * scale) || value < min || value > max)
    throw new ValidationError(`Enter ${label} from ${min} to ${max}${scale === 1 ? ' in whole numbers' : ''}.`)
}

const range = (start: number, end: number, photo = false) => start === end
  ? `${photo ? 'Copy' : 'Question'} ${start}` : `${photo ? 'Copies' : 'Questions'} ${start}–${end}`
const countLabel = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`

export function photoSheets(o: PhotoOptions) {
  check(o.width, 5, 297, 'a photo width in mm', 10)
  check(o.height, 5, 297, 'a photo height in mm', 10)
  check(o.margin, 0, 100, 'a margin in mm', 10)
  check(o.spacing, 0, 100, 'a spacing in mm', 10)
  if (!o.copies.length || o.copies.length > 50) throw new ValidationError('Select 1 to 50 photos.')
  for (const n of o.copies) check(n, 1, 100, 'a copy count')

  const [short, long] = papers[o.paper]
  const [width, height] = o.orientation === 'landscape' ? [long, short] : [short, long]
  // Calculate in tenths so an exact decimal fit never loses a row. There
  // is a gap *between* adjacent photos, not after the last one.
  const gap = o.spacing * 10, edge = o.margin * 10
  const across = o.width * 10 + gap, down = o.height * 10 + gap
  const columns = Math.floor((width * 10 - 2 * edge + gap) / across)
  const rows = Math.floor((height * 10 - 2 * edge + gap) / down)
  if (columns < 1 || rows < 1)
    throw new ValidationError('No photo fits. Reduce the photo size or margin, or change the paper or orientation.')
  const capacity = rows * columns
  const total = o.copies.reduce((a, b) => a + b, 0)
  const overflow = total - capacity
  const summary = `${countLabel(total, 'copy', 'copies')} · ${capacity} per page (${columns} × ${rows}).` +
    (overflow > 0 ? ` ${countLabel(overflow, 'copy', 'copies')} on later pages.` : '')
  if (total > capacity * 250) throw new ValidationError(`${summary} Reduce the batch to 250 pages or fewer.`)

  const pages: SheetPage[] = []
  let at = 0
  o.copies.forEach((copies, index) => {
    for (let i = 0; i < copies; i++, at++) {
      const slot = at % capacity
      if (!slot) pages.push({ label: range(at + 1, Math.min(at + capacity, total), true), marks: [] })
      const x = (edge + slot % columns * across) / 10
      const y = (edge + Math.floor(slot / columns) * down) / 10
      const box = { x, y, width: o.width, height: o.height }
      pages.at(-1)!.marks.push({ kind: 'photo', index, ...box })
      if (o.guides) pages.at(-1)!.marks.push({ kind: 'box', ...box, stroke: 0.16, grey: 0.5 })
    }
  })
  const frame = { width: o.width, height: o.height, mode: o.mode }
  return { width, height, paper: o.paper, frame, summary, capacity, pages }
}

export const fieldNames = ['Name', 'Roll number', 'Class', 'Subject', 'Date', 'Set code'] as const
export type FieldName = typeof fieldNames[number]
interface Exam { margin: number; fields: FieldName[] }
export interface Answer { marks: number; lines: number }
export interface OmrOptions extends Exam { questions: number; choices: number }
export interface WrittenOptions extends Exam { style: 'ruled' | 'boxed'; answers: Answer[] }

const text = (value: string, x: number, y: number, size = 3.6, align: 'left' | 'center' | 'right' = 'left', bold = false): Mark =>
  ({ kind: 'text', value, x, y, size, align, bold })
const line = (x: number, end: number, y: number, grey = 0.52): Mark =>
  ({ kind: 'line', x, y, end, grey, stroke: 0.22 })

function examPage(o: Exam, title: string) {
  check(o.margin, 10, 30, 'a page margin in mm')
  // Even the outside edge of a stroke stays clear of the chosen margin.
  const left = o.margin + 0.25, right = 210 - left, bottom = 297 - left
  const top = left + 13.5 + Math.ceil(o.fields.length / 2) * 11
  const headings: Mark[] = [
    text(title, left, left + 5.5, 5.6, 'left', true),
    line(left, right, left + 9, 0.16),
  ]
  o.fields.forEach((label, i) => {
    const x = i % 2 ? 109 : left
    const y = left + 18 + 11 * Math.floor(i / 2)
    headings.push(text(label, x, y), line(x + label.length * 2.1 + 2, i % 2 ? right : 101, y + 0.5))
  })
  function finish(pages: SheetPage[], summary: string): SheetPlan {
    pages.forEach(({ marks }, i) => {
      marks.unshift(...headings, text(`Page ${i + 1} of ${pages.length}`, right, left + 5.5, 3.6, 'right'))
    })
    return { width: 210, height: 297, paper: 'A4', summary, pages }
  }
  return { left, right, top, bottom, finish }
}

export function omrSheets(o: OmrOptions) {
  check(o.questions, 1, 500, 'a question count')
  check(o.choices, 2, 8, 'a choice count')
  const { left, right, top, bottom, finish } = examPage(o, 'OMR answer sheet')
  const letters = 'ABCDEFGH'.slice(0, o.choices)
  // Keep rows in groups of five, with at least 8 mm per row and 7.5 mm
  // between bubble centres. Reserve room for three-digit question numbers.
  const start = top + 14, available = bottom - start
  const rows = 5 * Math.floor(available / 40)
  const pitch = Math.min(9, available / rows)
  const columns = Math.min(4, Math.floor((right - left) / (15 + 7.5 * o.choices)))
  const columnWidth = Math.min((right - left) / columns, 15 + 10 * o.choices)
  const step = (columnWidth - 15) / o.choices
  const capacity = rows * columns
  const pages: SheetPage[] = []
  for (let first = 1; first <= o.questions; first += capacity) {
    const last = Math.min(first + capacity - 1, o.questions)
    const marks: Mark[] = [text('Fill one bubble completely for each question.', left, top + 3)]
    for (let question = first; question <= last; question++) {
      const slot = question - first, row = slot % rows
      const x = (210 - columns * columnWidth) / 2 + Math.floor(slot / rows) * columnWidth
      const y = start + (row + 0.5) * pitch
      const centre = (i: number) => x + 11 + (i + 0.5) * step
      // Emit the whole header before the first number in the PDF reading order.
      if (!row) {
        marks.push(text('Q', x + 9, start - 1, 3.5, 'right', true))
        for (let i = 0; i < o.choices; i++) marks.push(text(letters[i]!, centre(i), start - 1, 3.5, 'center', true))
      }
      if (row && row % 5 === 0) marks.push(line(x + 1, x + columnWidth - 2, y - pitch / 2, 0.72))
      marks.push(text(String(question), x + 9, y + 1.2, 3.5, 'right'))
      for (let i = 0; i < o.choices; i++) {
        marks.push({ kind: 'bubble', x: centre(i), y, radius: 2.4, stroke: 0.3, grey: 0.12 })
      }
    }
    pages.push({ label: `${range(first, last)} · A–${letters.at(-1)}`, marks })
  }
  return { ...finish(pages, `${countLabel(o.questions, 'question')} · ${capacity} per page.`), capacity }
}

export function answerSheets(o: WrittenOptions) {
  check(o.answers.length, 1, 200, 'a question count')
  const { left, right, top, bottom, finish } = examPage(o, 'Written answer sheet')
  const pages: SheetPage[] = []
  let y = top, first = 1, total = 0
  o.answers.forEach(({ marks, lines }, i) => {
    check(marks, 0, 1000, 'marks per question', 4)
    check(lines, 1, 32, 'a line count')
    total += marks
    // The label and its complete writing area are a single block. Start
    // pages on demand so an exact fit cannot leave a trailing empty sheet.
    const height = lines * 8, block = 7 + height
    if (top + block > bottom)
      throw new ValidationError('An answer will not fit on one page. Reduce the lines, margin or candidate fields.')
    if (!i || y + block > bottom) {
      first = i + 1
      pages.push({ label: '', marks: [] })
      y = top
    }
    const page = pages.at(-1)!
    page.label = range(first, i + 1)
    page.marks.push(text(`Question ${i + 1}`, left, y + 4, 4, 'left', true))
    if (marks) page.marks.push(text(countLabel(marks, 'mark'), right, y + 4, 3.6, 'right'))
    if (o.style === 'boxed') {
      page.marks.push({ kind: 'box', x: left, y: y + 7, width: right - left, height, stroke: 0.25, grey: 0.4 })
    } else {
      for (let l = 1; l <= lines; l++) page.marks.push(line(left, right, y + 7 + l * 8))
    }
    y += block + 5
  })
  return finish(pages, `${countLabel(o.answers.length, 'question')}${total ? ` · ${countLabel(total, 'mark')}` : ''}.`)
}
