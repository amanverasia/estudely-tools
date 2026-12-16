// @vitest-environment jsdom
import { describe, expect, it } from 'vitest'
import type { OpsClient } from '../../job/ops-client'
import type { InputFile } from '../../job/task'
import type { OpName } from '../../worker/protocol'
import type { ToolCtx } from '../types'
import type { CompressStats } from '../../lib/pdf-compress'
import def, { NOT_SMALLER, SMALLER, imageNote } from './compress'

const input = new Uint8Array(10_000).fill(1)
const file: InputFile = { id: 'a', name: 'Scan.pdf', size: input.length, type: 'application/pdf', bytes: input }

const stats = (o: Partial<CompressStats> = {}): CompressStats => ({ images: 2, replaced: 2, masked: 0, tooLarge: 0, unsupported: 0, notSmaller: 0, scaledTo: null, ...o })
const img = (bytes: Uint8Array, o: Partial<CompressStats> = {}) => ({ bytes, stats: stats(o) })

function setup(results: Partial<Record<OpName, Uint8Array | { bytes: Uint8Array; stats: CompressStats } | Error>>) {
  const calls: { op: OpName; args: unknown[] }[] = []
  const ops = {
    run: async (op: OpName, args: unknown[]) => {
      calls.push({ op, args })
      const r = results[op]
      if (r instanceof Error) throw r
      return r
    },
  } as unknown as OpsClient
  const notes: string[] = []
  const ctx: ToolCtx = { files: [file], ops, signal: new AbortController().signal, progress: () => {}, warn: m => { notes.push(m) } }
  return { ctx, calls, notes }
}

describe('imageNote', () => {
  it('names what was left and why, without promising a size', () => {
    expect(imageNote(stats({ images: 11, replaced: 4, masked: 2, unsupported: 5 }), true)).toMatch(/^Re-saved 4 of 11 images\. 7 were left as they were \(a transparency mask; a format or colour type/)
    expect(imageNote(stats({ images: 0, replaced: 0 }), true)).toMatch(/no pictures/)
    expect(imageNote(stats({ images: 3, replaced: 0, unsupported: 3 }), true)).toMatch(/smaller only because its structure was rewritten/)
    expect(imageNote(stats({ scaledTo: 150 }), true)).toMatch(/scaled down to 150 dpi/)
  })
})

describe('compress tool', () => {
  it('form defaults to Medium quality and 150 dpi, as radio groups', () => {
    const f = def.form({ files: [file], signal: new AbortController().signal })
    expect(f.read()).toEqual({ quality: 0.7, maxDpi: 150 })
    expect(f.el.querySelectorAll('select')).toHaveLength(0)
    expect([...f.el.querySelectorAll('legend')].map(l => l.textContent)).toEqual(['Image quality', 'Image resolution'])
  })

  it('keeps independent custom DPI and quality overrides and validates them only when enabled', ({ onTestFinished }) => {
    const { el, read } = def.form({ files: [file], signal: new AbortController().signal })
    document.body.append(el)
    onTestFinished(() => el.remove())
    const inputFor = (label: string) => {
      const l = [...el.querySelectorAll('label')].find(l => l.textContent?.startsWith(label))!
      return l.querySelector('input') ?? el.querySelector<HTMLInputElement>(`#${l.htmlFor}`)!
    }
    const resolution = inputFor('Use custom resolution'), dpi = inputFor('Custom DPI')
    const quality = inputFor('Use custom quality'), q = inputFor('Custom JPEG quality')
    expect(dpi.disabled).toBe(true)
    inputFor('Print').click()
    resolution.click()
    expect(dpi.disabled).toBe(false)
    expect(inputFor('Print').matches(':disabled')).toBe(true)
    expect(inputFor('Medium').matches(':disabled')).toBe(false)
    for (const bad of ['', '0', '-2', '96.5', '50000']) {
      dpi.value = bad
      expect(() => read()).toThrow(/dpi/i)
    }
    dpi.value = '96'
    quality.click()
    q.value = '64'
    inputFor('Convert re-saved pictures').click()
    inputFor('Target size in KB').value = '200'
    expect(read()).toEqual({ quality: 0.64, maxDpi: 96, grayscale: true, target: 204800 })
    resolution.click()
    dpi.value = ''
    expect(read()).toMatchObject({ quality: 0.64, maxDpi: 300 })
    expect(inputFor('Print').matches(':disabled')).toBe(false)
    q.value = '101'
    expect(() => read()).toThrow(/quality/)
    quality.click()
    expect(read()).toMatchObject({ quality: 0.7, maxDpi: 300 })
  })

  it('returns the smallest result with before/after sizes', async () => {
    const { ctx, calls, notes } = setup({ compressImages: img(new Uint8Array(6000)), optimizePdf: new Uint8Array(4000) })
    const out = await def.run(ctx, { quality: 0.5, maxDpi: 72 })
    expect(calls.map(c => c.op)).toEqual(['compressImages', 'optimizePdf'])
    expect(calls[0]!.args[1]).toEqual({ quality: 0.5, maxDpi: 72 })
    expect(out).toHaveLength(1)
    expect(out[0]!.name).toBe('Scan-compressed.pdf')
    expect((out[0]!.bytes as Uint8Array).length).toBe(4000)
    expect(notes).toEqual([SMALLER(10_000, 4000), 'Re-saved 2 of 2 images.'])
    expect(notes[0]).toBe('Before 9.8 KB, after 3.9 KB (60% smaller).')
  })

  it('keeps step 1 when the rewrite is larger or fails', async () => {
    const a = setup({ compressImages: img(new Uint8Array(6000)), optimizePdf: new Uint8Array(7000) })
    expect(((await def.run(a.ctx, { quality: 0.7, maxDpi: 150 }))[0]!.bytes as Uint8Array).length).toBe(6000)
    const b = setup({ compressImages: img(new Uint8Array(6000)), optimizePdf: new Error('qpdf failed') })
    expect(((await def.run(b.ctx, { quality: 0.7, maxDpi: 150 }))[0]!.bytes as Uint8Array).length).toBe(6000)
  })

  it('offers the original unchanged, and says so, when nothing is smaller', async () => {
    const { ctx, notes } = setup({ compressImages: img(input.slice(), { replaced: 0, notSmaller: 2 }), optimizePdf: new Uint8Array(12_000) })
    const out = await def.run(ctx, { quality: 0.7, maxDpi: 150 })
    expect(out[0]!.name).toBe('Scan.pdf')
    expect(out[0]!.bytes).toEqual(input)
    expect(notes[0]).toBe(NOT_SMALLER(10_000))
    expect(notes[1]).toMatch(/^No image could be re-saved/)
    expect(notes[0]).toMatch(/original is offered unchanged/)
  })

  it('passes errors from the image step through (e.g. a password-protected PDF)', async () => {
    const err = Object.assign(new Error('encrypted'), { name: 'EncryptedPdfError' })
    const { ctx } = setup({ compressImages: err })
    await expect(def.run(ctx, { quality: 0.7, maxDpi: 150 })).rejects.toMatchObject({ name: 'EncryptedPdfError' })
  })

  it('never promises a size in its copy', () => {
    const f = def.form({ files: [file], signal: new AbortController().signal })
    expect(f.el.textContent!.toLowerCase()).not.toMatch(/guarantee|lossless|up to \d|\d+\s*%/)
  })
})

it('retries a missed target from the original bytes and stops at the first result under target', async () => {
  const { ctx, notes } = setup({})
  const sizes = [6000, 3000]
  const inputs: Uint8Array[] = []
  ctx.ops = { run: async (op: string, [bytes]: [Uint8Array]) => {
    if (op === 'optimizePdf') return bytes
    inputs.push(bytes)
    return img(new Uint8Array(sizes.shift()!))
  } } as unknown as OpsClient
  const out = await def.run(ctx, { quality: 0.85, maxDpi: 300, target: 4000 })
  expect(inputs).toEqual([input, input])
  expect((out[0]!.bytes as Uint8Array).length).toBe(3000)
  expect(notes.join(' ')).not.toContain('could not be reached')
})

it('skips duplicate passes, respects custom ceilings and grayscale, and keeps the best attempted result on a miss', async () => {
  const { ctx, notes } = setup({})
  const tried: unknown[] = []
  const sizes = [6000, 4000, 4500]
  ctx.ops = { run: async (op: string, [bytes, options]: [Uint8Array, unknown]) => {
    if (op === 'optimizePdf') return bytes
    expect(bytes).toBe(input)
    tried.push(options)
    return img(new Uint8Array(sizes.shift()!), { scaledTo: (options as { maxDpi: number }).maxDpi })
  } } as unknown as OpsClient
  const out = await def.run(ctx, { quality: 0.48, maxDpi: 96, target: 2048, grayscale: true })
  expect(tried).toEqual([
    { quality: 0.48, maxDpi: 96, grayscale: true },
    { quality: 0.4, maxDpi: 96, grayscale: true },
    { quality: 0.25, maxDpi: 72, grayscale: true },
  ])
  expect((out[0]!.bytes as Uint8Array).length).toBe(4000)
  expect(notes.join(' ')).toContain('could not be reached')
  expect(notes.join(' ')).toContain('96 dpi')
})

it('does not repeat a structural rewrite when all pictures are excluded', async () => {
  const { ctx, calls } = setup({ compressImages: img(input, { replaced: 0, masked: 1, unsupported: 1 }), optimizePdf: input })
  const out = await def.run(ctx, { quality: 0.7, maxDpi: 150, target: 2000 })
  expect(calls.map(c => c.op)).toEqual(['compressImages', 'optimizePdf'])
  expect(out[0]!.name).toBe('Scan.pdf')
})

it('keeps a completed pass on a failed retry but still honours cancellation', async () => {
  const { ctx, notes } = setup({})
  let fail = new Error('memory')
  let pass = 0
  ctx.ops = { run: async (op: string, [bytes]: [Uint8Array]) => {
    if (op === 'optimizePdf') return bytes
    if (++pass > 1) throw fail
    return img(new Uint8Array(6000))
  } } as unknown as OpsClient
  const opts = { quality: 0.7, maxDpi: 150, target: 2048 }
  const [out] = await def.run(ctx, opts)
  expect((out!.bytes as Uint8Array).length).toBe(6000)
  expect(notes.join(' ')).toContain('could not be reached')
  pass = 0
  fail = Object.assign(new Error('cancelled'), { name: 'CancelledError' })
  await expect(def.run(ctx, opts)).rejects.toMatchObject({ name: 'CancelledError' })
})
