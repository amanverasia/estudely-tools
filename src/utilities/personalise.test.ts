import { Canvas } from '@napi-rs/canvas'
import { PDFDocument, PDFName, PDFRawStream } from 'pdf-lib'
import { getDocument } from 'pdfjs-dist/legacy/build/pdf.mjs'
import { describe, expect, it, vi } from 'vitest'
import { ValidationError } from '../lib/errors'
import { MiB } from '../lib/file-limits'
import { batchProblem, checkLine, type Field, fieldProblem, type Measure, moveField,
  newField, pageProblem, parseList, rowName } from './personalise-model'
import { pdfWriter, type Reply } from './personalise-pdf'

const size = { width: 85.6, height: 54 }
const field = newField(size, 0, 0)
const measured: Measure = {
  missing: () => false,
  metrics: () => ({ width: 150, actualBoundingBoxLeft: 3, actualBoundingBoxRight: 151,
    actualBoundingBoxAscent: 30, actualBoundingBoxDescent: 7 }) as TextMetrics,
}

describe('personalisation list', () => {
  it('preserves logical records, quoted cells, missing columns, literal formulas and identifier strings', () => {
    const { headers, rows } = parseList('\uFEFF Name ,Code,Note\r\n"Dev, ""A""",0007,=1+1\r\n\r\nનીલ,०८\r\n"हिंदी\nनाम",05,<>')
    expect(headers).toEqual(['Name', 'Code', 'Note'])
    expect(rows.map(row => row.values)).toEqual([
      ['Dev, "A"', '0007', '=1+1'], ['', '', ''], ['નીલ', '०८', ''], ['हिंदी\nनाम', '05', '<>'],
    ])
    expect(parseList('Name;Roll\nराधा;0001').rows[0]!.values).toEqual(['राधा', '0001'])
  })
  it('rejects ambiguous headers and malformed or over-budget grids without quoting private values', () => {
    const marker = 'ESDY-LEAK-7f3a9c'
    expect(() => parseList(`Café, CAFE\u0301\n${marker},9`)).toThrow(/Duplicate headers/)
    expect(() => parseList(`Name\n${marker},9`)).toThrow(/header/)
    expect(() => parseList(`Name\n"${marker}`)).toThrow(/quoted cell/)
    expect(() => parseList(`Name,Name\n${marker},2`)).not.toThrow(new RegExp(marker))
    expect(() => parseList('Name\n')).toThrow(/data row/)
    expect(parseList('id\n' + '0\n'.repeat(100)).rows).toHaveLength(100)
    for (const text of ['id\n' + '0\n'.repeat(101), Array.from({ length: 25 }, (_, i) => i).join(',') + '\n1'])
      expect(() => parseList(text)).toThrow(ValidationError)
  })
  it('makes stable numbered leaf names even when data collides or contains paths and control characters', () => {
    expect(rowName(1, 'Dev, A')).toBe('001-Dev A.pdf')
    expect(rowName(3, 'Dev, A')).toBe('003-Dev A.pdf')
    expect(rowName(7, '..\\CON/ "../\u202e')).toBe('007-CON.pdf')
    expect(rowName(8, '...÷😀')).toBe('row-008.pdf')
    expect(rowName(10, 'ગુજરાતી नाम')).toBe('010-ગુજરાતી नाम.pdf')
    expect(rowName(12, '0003')).toBe('012-0003.pdf')
    expect(new TextEncoder().encode(rowName(99, '𐐀'.repeat(120))).length).toBeLessThan(255)
  })
})

describe('preflight in page coordinates', () => {
  it('aligns the complete shaped run with overhangs and a common baseline', () => {
    const locate = (align: Field['align']) => {
      const value = 'नील  કિરણ 001'
      const metrics = vi.fn(measured.metrics)
      const { line, issue } = checkLine({ ...field, align }, value, size, { ...measured, metrics })
      expect(issue).toBeUndefined()
      expect(metrics).toHaveBeenCalledWith(value, field.size)
      const scale = 4 * 72 / 25.4
      expect(line!.y + line!.canvas.y / scale).toBeCloseTo(field.y, 8)
      return line!.x + (line!.canvas.x - 3) / scale
    }
    const left = locate('left'), right = locate('right')
    expect(left).toBeCloseTo(field.x, 8)
    expect(right + 154 * 25.4 / (4 * 72)).toBeCloseTo(field.x + field.width, 8)
    expect(locate('center')).toBeCloseTo((left + right) / 2, 8)
  })
  it('flags missing, multiline, oversized and unrenderable values and keeps moves in bounds', () => {
    const issue = (s: string, props = {}) => checkLine({ ...field, ...props }, s, size, measured).issue
    expect(issue(' \u200b')).toMatch(/Missing/)
    expect(issue('two\nlines')).toMatch(/one line/)
    expect(issue('X'.repeat(257))).toMatch(/overflow/)
    expect(issue('Long name', { width: 6 })).toMatch(/overflow/)
    expect(issue('edge', { y: 1 })).toMatch(/edge/)
    expect(issue('edge', { y: 54 })).toMatch(/edge/)
    expect(checkLine(field, 'ક', size, { ...measured, missing: () => true }).issue).toMatch(/glyph/)
    expect(pageProblem({ width: 19, height: 300 })).toMatch(/20/)
    expect(fieldProblem([{ ...field, width: 85.6 }], size)).toMatch(/Field 1/)
    const moved = moveField(size, field, 500, -0.5)
    expect(moved.y).toBe(0)
    expect(moved.x + field.width).toBeCloseTo(size.width, 6)
  })
  it('limits background copies before writing and lets the visitor exclude or correct flagged rows', () => {
    const { rows } = parseList('Name\nA\n\nB')
    const checks = rows.map(r => [checkLine(field, r.values[0]!, size, measured)])
    const batch = { first: 1, last: 3, combined: false, named: true }
    expect(batchProblem(rows, checks, batch, 1)).toMatch(/Correct/)
    expect(batchProblem(rows, checks, { ...batch, last: 1 }, 1)).toBeUndefined()
    rows[1]!.skip = true
    expect(batchProblem(rows, checks, { ...batch, first: 2, last: 2 }, 1)).toMatch(/Include/)
    expect(batchProblem(rows, checks, batch, 16 * MiB)).toMatch(/32 MiB/)
    expect(batchProblem(rows, checks, { ...batch, combined: true }, 16 * MiB)).toBeUndefined()
    expect(batchProblem(rows, checks, { ...batch, first: 4 }, 1)).toMatch(/valid/)
  })
})

function block(colour: string, jpeg = false) {
  const g = new Canvas(24, 24).getContext('2d')
  g.fillStyle = colour
  g.fillRect(0, 0, 24, 24)
  return new Uint8Array(jpeg ? g.canvas.toBuffer('image/jpeg') : g.canvas.toBuffer('image/png')).buffer
}

async function inspect(result: Reply, expected: number[], images: number) {
  if (result.kind !== 'pdf') throw new Error('Missing output')
  const doc = await PDFDocument.load(result.bytes, { updateMetadata: false })
  const streams = doc.context.enumerateIndirectObjects().map(([, obj]) => obj)
    .filter(obj => obj instanceof PDFRawStream && obj.dict.get(PDFName.of('Subtype')) === PDFName.of('Image'))
  expect(streams).toHaveLength(images) // count even unreferenced images
  const task = getDocument({ data: result.bytes.slice() })
  try {
    const pdf = await task.promise
    expect(pdf.numPages).toBe(expected.length)
    for (const [i, position] of expected.entries()) {
      const page = await pdf.getPage(i + 1)
      const viewport = page.getViewport({ scale: 5 * 25.4 / 72 })
      expect(viewport.width / 5).toBeCloseTo(85.6, 5)
      expect(viewport.height / 5).toBeCloseTo(54, 5)
      const canvas = new Canvas(428, 270)
      await page.render({ canvas: canvas as unknown as HTMLCanvasElement, viewport }).promise
      const at = (mm: number) => canvas.getContext('2d').getImageData(mm * 5, 75, 1, 1).data[0]!
      expect(at(position)).toBeLessThan(15)
      expect(at(position === 15 ? 65 : 15)).toBeGreaterThan(240)
    }
  } finally { await task.destroy() }
}

it('writes exact-size, ordered pages with one shared background or completely isolated individual documents', async () => {
  for (const combined of [true, false]) {
    const write = pdfWriter()
    await write({ kind: 'start', size, jpeg: block('#fff', true), combined })
    for (const x of [10, 60]) {
      const result = await write({ kind: 'row', stamps: [{ x, y: 10, width: 10, height: 10, png: block('#000') }] })
      if (combined) expect(result.kind).toBe('ready')
      else await inspect(result, [x + 5], 2)
    }
    if (combined) await inspect(await write({ kind: 'finish' }), [15, 65], 3)
  }
})
