import { ValidationError } from '../lib/errors'
import { MiB } from '../lib/file-limits'
import { leafName } from '../lib/names'
import { planCanvas, TARGET_SCALE } from '../lib/stamp-image'
import { readSheet } from './csv-editor-data'
import type { Box, Size } from './pixels'

export const maxOutput = 32 * MiB
export const maxFields = 6
export const outputLimit = 'The PDFs would exceed 32 MiB. Choose a smaller row range or use one combined PDF.'
export const pageLimit = 'Choose a template with both printed sides between 20 and 450 mm.'
export const printAdvice = 'Print one sample at actual size (100%). Turn off “Fit to page” and check the margins.'
export const mmToPt = 72 / 25.4
const pxPerMm = mmToPt * TARGET_SCALE

export interface RecordRow { values: string[]; skip: boolean }
export interface List { headers: string[]; rows: RecordRow[] }

export function parseList(text: string): List {
  const { rows } = readSheet(text)
  const headers = rows[0]!.map(s => s.trim().normalize())
  if (headers.length > 24 || rows.length > 101)
    throw new ValidationError('Use 24 columns and 100 data rows or fewer. Split larger lists first.')
  if (headers.some(h => !h || h.length > 80 || /[\p{Cc}\u2028\u2029]/u.test(h)))
    throw new ValidationError('Give every column a single-line header of 1 to 80 characters. Check for extra cells in later rows.')
  if (new Set(headers.map(h => h.toLowerCase())).size !== headers.length)
    throw new ValidationError('Duplicate headers. Give each column a different name and select the CSV again.')
  if (rows.length === 1) throw new ValidationError('Add at least one data row below the headers.')
  return { headers, rows: rows.slice(1).map(values => ({ values, skip: false })) }
}

// Keep source row numbers stable across skips, corrections and separate runs.
// Prefixes prevent device names, collisions and leading dots; cap UTF-8 length
// even when a name consists entirely of supplementary characters.
export function rowName(number: number, value: string) {
  const serial = String(number).padStart(3, '0')
  const stem = Array.from(value.normalize().replace(/[^\p{L}\p{M}\p{N} -]+/gu, ' ').trim().replace(/\s+/g, ' '))
    .slice(0, 48).join('').trim()
  return /[\p{L}\p{N}]/u.test(stem) ? leafName(`${serial}-${stem}.pdf`) : `row-${serial}.pdf`
}

export function pageProblem(page: Size) {
  if (![page.width, page.height].every(n => n >= 20 && n <= 450)) return pageLimit
}

export interface Field {
  column: number
  x: number // left edge in mm
  y: number // baseline in mm from the top
  width: number
  size: number // pt
  align: 'left' | 'center' | 'right'
}
const tenth = (n: number) => Math.round(n * 10) / 10
const within = (n: number, max: number) => Math.min(Math.floor(max * 10 + 1e-6) / 10, Math.max(0, tenth(n)))
export function moveField(page: Size, field: Field, x: number, y: number) {
  return { ...field, x: within(x, Math.max(0, page.width - field.width)), y: within(y, page.height) }
}

export function newField(page: Size, column: number, index: number): Field {
  const size = Math.max(6, Math.min(index ? 14 : 24, Math.round(Math.min(page.width, page.height) / 6)))
  return { column, x: tenth(page.width / 10), width: tenth(page.width * 0.8),
    y: tenth(page.height * (0.5 + 0.08 * index)), size, align: 'center' }
}

export function fieldProblem(fields: Field[], page: Size) {
  for (const [i, f] of fields.entries()) {
    if (!(f.size >= 5 && f.size <= 96 && f.x >= 0 && f.width >= 1 && f.x + f.width <= page.width + 1e-6
      && f.y >= 0 && f.y <= page.height))
      return `Field ${i + 1}: keep the full width and baseline on the page and use 5–96 pt text.`
  }
}

export interface Line extends Box {
  value: string
  size: number
  canvas: ReturnType<typeof planCanvas>
}
export interface Check { issue?: string; line?: Line }
export interface Measure {
  missing(value: string): boolean
  metrics(value: string, size: number): TextMetrics
}

// Shape the complete string (including joiners and combining marks) at the
// final resolution. Align its ink AND advance, so both overhangs and literal
// leading/trailing spaces count. Transparent padding may leave the page.
export function checkLine(f: Field, value: string, page: Size, measure: Measure): Check {
  if (!value.replace(/\p{Cf}/gu, '').trim()) return { issue: 'Missing value.' }
  if (/[\p{Cc}\u2028\u2029]/u.test(value)) return { issue: 'Use one line without tabs or control characters.' }
  if (value.length > 256) return { issue: 'Text overflow. Shorten this value to 256 characters or fewer.' }
  const m = measure.metrics(value, f.size)
  const left = Math.max(0, m.actualBoundingBoxLeft), right = Math.max(m.width, m.actualBoundingBoxRight)
  const space = f.width - (left + right) / pxPerMm
  const origin = f.x + left / pxPerMm + space * (f.align === 'left' ? 0 : f.align === 'right' ? 1 : 0.5)
  const ascent = m.actualBoundingBoxAscent, descent = m.actualBoundingBoxDescent
  const canvas = planCanvas({ left, right, ascent, descent }, f.size * TARGET_SCALE)
  const issue = measure.missing(value) || !(ascent + descent > 0) ? 'A glyph may be unavailable. Check the device fonts or change the value.'
    : space < -1e-6 ? 'Text overflow. Widen the field, reduce the font size or shorten the value.'
    : f.y < ascent / pxPerMm || f.y + descent / pxPerMm > page.height ? 'Text crosses the page edge. Move the baseline or reduce the size.'
    : undefined
  if (!(canvas.width * canvas.height <= 2_000_000 && canvas.width <= 8192))
    return { issue: issue ?? 'Too much text to draw. Use a smaller font size or a shorter value.' }
  return { issue, line: { value, size: f.size, canvas, x: origin - canvas.x / pxPerMm, y: f.y - canvas.y / pxPerMm,
    width: canvas.width / pxPerMm, height: canvas.height / pxPerMm } }
}

export interface Batch {
  first: number
  last: number
  combined: boolean
  named: boolean
}
export function included(batch: Batch, row: RecordRow, number: number) {
  return number >= batch.first && number <= batch.last && !row.skip
}
export function batchProblem(rows: RecordRow[], checks: Check[][], batch: Batch, backgroundBytes: number) {
  const { first, last, combined } = batch
  if (!Number.isInteger(first) || !Number.isInteger(last) || first < 1 || last > rows.length || first > last)
    return 'Choose a valid first and last row in CSV order.'
  let count = 0
  for (const [i, row] of rows.entries()) {
    if (!included(batch, row, i + 1)) continue
    if (checks[i]?.some(check => check.issue)) return 'Correct or skip the flagged rows before running.'
    count++
  }
  if (!count) return 'Include at least one row.'
  if ((combined ? 1 : count) * backgroundBytes + count * 1024 > maxOutput) return outputLimit
}
