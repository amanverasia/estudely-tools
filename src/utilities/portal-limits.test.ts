import { PDFDocument } from 'pdf-lib'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { inspectDocument } from '../lib/document-tools'
import compress from '../tools/defs/compress'
import { correct } from './packet-fix'
import { assess, measure, type Measurement, type Rule } from './packet-rules'
import { targetJpegBytes } from './pixels'
import { byteLimits, checkedLimits, effectiveLimits, portalReport, sizeVerdict } from './portal-limits'
import { parseRequirements } from './requirements'
import type { Run } from './types'

const photo: Rule = { role: 'Photo', formats: ['JPEG'], required: true, width: 120, height: 150, minKB: 20, maxKB: 50 }
const image: Measurement = { name: 'test.jpg', type: 'image/jpeg', format: 'JPEG', size: 50600, pixels: { width: 120, height: 150 } }

afterEach(() => vi.restoreAllMocks())

describe('portal size checks', () => {
  it.each([
    ['binary', 20480, 51200], ['decimal', 20000, 50000], ['both', 20480, 50000], ['bytes', 20, 50],
  ] as const)('compares the actual bytes on both sides of each %s boundary', (unit, min, inclusive) => {
    for (const strictMax of [false, true]) {
      const rule = { ...photo, unit, strictMax }
      const max = inclusive - Number(strictMax)
      expect(effectiveLimits(rule)).toBe(`${min}–${max} bytes`)
      for (const size of [min - 1, min, min + 1, max - 1, max, max + 1, inclusive + 1]) {
        const result = assess(rule, { ...image, size })
        const pass = size >= min && size <= max
        expect(result.verdict, `${size} bytes`).toBe(pass ? 'Pass' : 'Fail')
        expect(sizeVerdict(size, rule) === 'Within range').toBe(pass)
        const check = result.checks.find(c => c.label === (size <= min + 1 ? 'Minimum size' : 'Maximum size'))!
        expect(check.actual).toContain(`${size} bytes`)
        expect(check.expected).toContain(`${size <= min + 1 ? min : max} bytes`)
        if (size === min - 1 || size === max + 1) expect(check.actual).toContain('by 1 byte')
      }
    }
  })

  it('preserves the inclusive 1,024-byte default, optional sides and exact single-value ranges', () => {
    expect(assess(photo, image).verdict).toBe('Pass')
    expect(assess({ ...photo, unit: 'both' }, image).verdict).toBe('Fail')
    expect(checkedLimits({ minKB: 20, unit: 'both', strictMax: true })).toMatchObject({ min: 20480, max: undefined })
    expect(checkedLimits({ maxKB: 50, unit: 'decimal', strictMax: true })).toMatchObject({ min: undefined, max: 49999 })
    expect(assess({ ...photo, minKB: 50600, maxKB: 50600, unit: 'bytes' }, image).verdict).toBe('Pass')
    expect(portalReport(50000, { ...photo, unit: 'both', strictMax: true })).toBe('Above maximum: 50000 bytes · expected 20480–49999 bytes.')
  })

  it('explains empty intersections and rejects unsafe or fractional targets before encoding', () => {
    const impossible: Rule = { ...photo, unit: 'both', minKB: 49 }
    expect(byteLimits(impossible).problem).toMatch(/No overlap/)
    expect(assess(impossible, image).verdict).toBe('Fail')
    expect(() => checkedLimits({ minKB: 20, maxKB: 20, strictMax: true })).toThrow(/greater/)
    expect(() => checkedLimits({ maxKB: 1, unit: 'bytes', strictMax: true })).toThrow(/no room/)
    for (const maxKB of [-1, 0, 1.1, NaN, Infinity, 102400001])
      expect(() => checkedLimits({ maxKB, unit: 'bytes' })).toThrow(/whole bytes/)
  })
})

describe('reviewing pasted limits', () => {
  it('keeps different units and strictness local to each role', () => {
    const draft = parseRequirements('Photo: JPEG 200×230 px, 20–50 KB (fit both). Signature: 140x60 px PNG, 0 to under 20,001 bytes. Certificates: PDF maximum 500 KB (1 KB = 1,000 bytes).')
    expect(draft.items).toMatchObject([
      { part: 'photo', unit: 'both', minKB: 20, maxKB: 50, warnings: [] },
      { part: 'signature', unit: 'bytes', minKB: 0, maxKB: 20001, strictMax: true, warnings: [] },
      { part: 'certificates', unit: 'decimal', maxKB: 500, warnings: [] },
    ])
    expect(draft.items.map(effectiveLimits)).toEqual(['20480–50000 bytes', '0–20000 bytes', 'At most 500000 bytes'])
  })

  it.each([
    ['at least 20 KB and under 50 KB', '20480–51199 bytes'],
    ['between 20 and 50 KB', '20480–51200 bytes'],
    ['20480 bytes − 50 KiB', '20480–51200 bytes'],
    ['≤ 50,600 bytes', 'At most 50600 bytes'],
    ['size≤50KB (1000 bytes = 1 KB)', 'At most 50000 bytes'],
    ['< 50,600 bytes', 'At most 50599 bytes'],
    ['less than 50 KB (1000 bytes per KB)', 'At most 49999 bytes'],
    ['at most 50 decimal KB', 'At most 50000 bytes'],
    ['below 0.5 MiB', 'At most 524287 bytes'],
    ['maximum 1.001 decimal KB', 'At most 1001 bytes'],
    ['not more than 0.5 MB', 'At most 524288 bytes'],
    ['under 50 KiB', 'At most 51199 bytes'],
  ])('preserves the exact upper bound for %s', (source, expected) => {
    const [proposal] = parseRequirements(`Certificates: PDF ${source}`).items
    expect(effectiveLimits(proposal!)).toBe(expected)
  })

  it.each([
    ['20–20 KB (fit both)', /No overlap/],
    ['minimum 20 KB, under 20 KB', /Contradictory/],
    ['under 50 KB or at most 50 KB', /Contradictory/],
    ['maximum 50 KiB (1 KB = 1000 bytes)', /Conflicting size units/],
    ['maximum 0.1234 MB', /cannot be entered exactly/],
    ['max 50,6 bytes', /Unclear/],
    ['50 KB', /Unclear/],
  ])('leaves contradictory or unclear instructions blank: %s', (source, warning) => {
    const proposal = parseRequirements(`Certificates: PDF ${source}`).items[0]!
    expect(proposal.minKB).toBeUndefined()
    expect(proposal.maxKB).toBeUndefined()
    expect(proposal.warnings.join(' ')).toMatch(warning)
  })
})

describe('targeting real encoded lengths', () => {
  const canvas = (length: (quality: number) => number) => ({
    toBlob(callback: BlobCallback, type: string, quality: number) {
      callback(new Blob([new Uint8Array(length(quality))], { type }))
    },
  }) as unknown as HTMLCanvasElement
  it('preserves a fit across encoder plateaus, misses impossible limits honestly and never pads', async () => {
    const signal = new AbortController().signal
    const c = canvas(q => q === 1 ? 50000 : q === 0.92 ? 49999 : 49000)
    expect((await targetJpegBytes(c, 49999, signal, 49999)).size).toBe(49999)
    expect((await targetJpegBytes(c, 9, signal)).size).toBe(49000)
    expect((await targetJpegBytes(c, 60000, signal, 55000)).size).toBe(50000)
  })
  it('honours cancellation even on the final successful encoding', async () => {
    const job = new AbortController()
    const c = canvas(() => { job.abort(); return 20480 })
    await expect(targetJpegBytes(c, 50000, job.signal)).rejects.toMatchObject({ name: 'AbortError' })
  })
  it('only compresses a corrected PDF over its exact limit and checks the reopened result', async () => {
    const pdf = await PDFDocument.create()
    pdf.addPage([300, 400])
    const source = new File([new Uint8Array(await pdf.save())], 'cert.pdf', { type: 'application/pdf' })
    const ctx = { signal: new AbortController().signal, ops: { run: (_: string, [data]: [Uint8Array]) => inspectDocument(data) } } as unknown as Run
    const measured = await measure(source, ctx)
    const apply = vi.spyOn(compress, 'run').mockImplementation(async ({ files }) => [
      { bytes: files[0]!.bytes, type: source.type, name: source.name },
    ])
    const rule: Rule = { role: 'Certificate', formats: ['PDF'], required: true, unit: 'bytes', maxKB: source.size, maxPages: 1 }
    const fix = { kind: 'PDF', consent: false } as const
    await correct(ctx, source, measured, rule, fix, 1)
    expect(apply).not.toHaveBeenCalled()
    const strict = { ...rule, strictMax: true }
    const out = await correct(ctx, source, measured, strict, fix, 1)
    expect(apply.mock.calls[0]![1].target).toBe(source.size - 1)
    const entry = assess(strict, await measure(out, ctx))
    expect(entry.checks.filter(c => c.verdict === 'Fail')).toMatchObject([{ label: 'Maximum size', actual: `${source.size} bytes · Above maximum by 1 byte` }])
  })
})
