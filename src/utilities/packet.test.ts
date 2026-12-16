import { PDFDocument, PDFName, PDFNumber, degrees } from 'pdf-lib'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { inspectDocument } from '../lib/document-tools'
import { resizePages } from '../lib/page-workspace'
import { selectPages } from '../lib/pdf-ops'
import { correct } from './packet-fix'
import { assess, measure, type Measurement, pageMM, type Rule } from './packet-rules'
import type { Run } from './types'

const role: Rule = { role: 'Photograph', required: true, formats: ['JPEG', 'PNG'], width: 200, height: 230, minKB: 20, maxKB: 50 }
const file: Measurement = { format: 'JPEG', name: 'portrait.JpEg', type: 'image/jpeg', size: 50 * 1024, pixels: { width: 200, height: 230 } }
const ctx = () => ({
  signal: new AbortController().signal,
  ops: { run: (name: string, args: never[]) => Reflect.apply(({ inspectDocument, selectPages, resizePages })[name as 'inspectDocument'], null, args) },
}) as unknown as Run

afterEach(() => vi.unstubAllGlobals())

describe('packet checks', () => {
  it('distinguishes missing, optional, extra and supplied but unreadable items', () => {
    const missing = assess(role)
    expect(missing.verdict).toBe('Missing')
    expect(missing.checks.every(c => c.verdict === 'Missing')).toBe(true)
    expect(assess({ ...role, required: false }).verdict).toBe('Optional')
    expect(assess(undefined, file).verdict).toBe('Extra')
    expect(assess({ ...role, required: false }, { ...file, problem: 'Unreadable' }).verdict).toBe('Fail')
  })

  it('compares inclusively in bytes and reports exact, even one-byte, discrepancies', () => {
    expect(assess(role, file).verdict).toBe('Pass')
    expect(assess(role, { ...file, size: 20480 }).verdict).toBe('Pass')
    for (const [size, text] of [[51201, 'Above maximum by 1 byte'], [20479, 'Below minimum by 1 byte']] as const) {
      const result = assess(role, { ...file, size })
      expect(result.verdict).toBe('Fail')
      expect(result.checks.filter(c => c.verdict === 'Fail').map(c => c.actual)).toEqual([expect.stringContaining(text)])
    }
  })

  it('separates a mismatched file label from the actual signature and checks oriented pixels', async () => {
    const close = vi.fn()
    vi.stubGlobal('createImageBitmap', async (blob: Blob) => {
      expect(blob.type).toBe('image/jpeg')
      return { width: 200, height: 230, close }
    })
    const renamed = new File([new Uint8Array([255, 216, 255])], 'portrait.png', { type: 'image/png' })
    const result = await measure(renamed, ctx())
    expect(result).toMatchObject({ format: 'JPEG', pixels: file.pixels, size: 3 })
    expect(close).toHaveBeenCalledOnce()
    const problems = assess({ ...role, minKB: 0 }, result).checks.filter(c => c.verdict === 'Fail')
    expect(problems.map(c => c.label)).toEqual(['File label'])
    expect(assess(role, { ...file, type: 'image/webp' }).verdict).toBe('Fail')
    const fixed = await correct(ctx(), renamed, result, role, { kind: 'label', format: 'JPEG' }, 1)
    expect(await fixed.arrayBuffer()).toEqual(await renamed.arrayBuffer())
    expect(assess({ ...role, minKB: 0 }, await measure(fixed, ctx())).verdict).toBe('Pass')
  })

  it('checks every visible page after rotation and UserUnit, then reopens the selected and resized PDF', async () => {
    const pdf = await PDFDocument.create()
    const pt = 72 / 25.4
    const first = pdf.addPage([600, 600])
    first.setCropBox(1, 1, 297 * pt / 2, 210 * pt / 2)
    first.setRotation(degrees(90))
    first.node.set(PDFName.of('UserUnit'), PDFNumber.of(2))
    pdf.addPage([612, 792])
    const source = new File([new Uint8Array(await pdf.save())], 'proof.pdf', { type: 'application/pdf' })
    const rule: Rule = { role: 'Proof', required: true, formats: ['PDF'], pageWidth: 210, pageHeight: 297, minPages: 1, maxPages: 1 }
    const report = await measure(source, ctx())
    expect(report.pages?.[0]?.width).toBeCloseTo(210, 2)
    expect(report.pages?.[0]?.height).toBeCloseTo(297, 2)
    const failed = assess(rule, report).checks.filter(c => c.verdict === 'Fail')
    expect(failed.map(c => c.label)).toEqual(['Page count', 'Page dimensions'])
    expect(failed[1]?.actual).toMatch(/Page 2: 215\.9 × 279\.4 mm \(outside tolerance\)/)
    const fix = { kind: 'PDF', pages: [1], consent: false } as const
    await expect(correct(ctx(), source, { ...report, signed: true }, rule, { ...fix, pages: [1] }, 1)).rejects.toThrow(/signed PDF/)
    const corrected = await correct(ctx(), source, report, rule, { ...fix, pages: [1] }, 1)
    expect(assess(rule, await measure(corrected, ctx())).verdict).toBe('Pass')
    expect((await PDFDocument.load(await source.arrayBuffer())).getPageCount()).toBe(2)
  })

  it('includes ±0.5 mm despite hundredth-point rounding, but rejects an extra 0.01 mm on either side', () => {
    const rule: Rule = { role: 'Proof', required: true, formats: ['PDF'], pageWidth: 210, pageHeight: 297 }
    const pt = (mm: number) => Math.round(mm * 72 / 25.4 * 100) / 100
    for (const offset of [0.5, -0.5, 0.51, -0.51]) {
      const page = pageMM({ width: pt(297 + offset), height: pt(210 - offset), rotation: 90 })
      const report = assess(rule, { name: 'proof.pdf', type: 'application/pdf', size: 640, format: 'PDF', pages: [page] })
      expect(report.verdict, `${offset} mm`).toBe(Math.abs(offset) === 0.5 ? 'Pass' : 'Fail')
    }
  })

  it('fails closed on a bad decode, a protected PDF or unknown bytes, and propagates cancellation', async () => {
    const bad = new File(['%PDF-1.7'], 'damaged.pdf')
    expect((await measure(bad, ctx())).problem).toBeTruthy()
    const locked = { run: async () => ({ encrypted: true }) } as unknown as Run['ops']
    expect((await measure(bad, { ...ctx(), ops: locked })).problem).toMatch(/Password/)
    const unknown = new File(['plain text'], 'photo.jpg', { type: 'image/jpeg' })
    expect(assess(role, await measure(unknown, ctx())).verdict).toBe('Fail')
    const controller = new AbortController()
    const close = vi.fn()
    vi.stubGlobal('createImageBitmap', async () => {
      controller.abort()
      return { width: 2, height: 3, close }
    })
    await expect(measure(new File(['GIF89a'], 'test.gif'), { ...ctx(), signal: controller.signal })).rejects.toMatchObject({ name: 'AbortError' })
    expect(close).toHaveBeenCalledOnce()
  })
})
