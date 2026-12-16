// @vitest-environment jsdom
import { readFileSync } from 'node:fs'
import { describe, expect, it, vi } from 'vitest'
import { readEditableBookmarks, writeBookmarks } from '../lib/bookmark-editor'
import { flattenForms, inspectDocument } from '../lib/document-tools'
import { MAX_IMAGES } from '../lib/image-names'
import { resizePages } from '../lib/page-workspace'
import { compressImages } from '../lib/pdf-compress'
import { imagesToPdf } from '../lib/pdf-images'
import { addTextLayer } from '../lib/pdf-ocr'
import { inspectPdf, merge, rotatePages } from '../lib/pdf-ops'
import { addPageNumbers, watermark } from '../lib/pdf-stamp'
import { decryptPdf, encryptPdf, optimizePdf } from '../lib/qpdf-ops'
import { processScan } from '../lib/scan-pixels'
import { sizeCheck } from '../lib/submission'
import { LEAK_MARKER, makePdf, makeRichPdf, pageRotations, pageTexts } from '../test/fixtures'
import { nodeQpdfFactory } from '../test/qpdf-node'
import submission from '../tools/defs/submission'
import workflows from '../tools/defs/workflows'
import type { ToolCtx } from '../tools/types'
import type { OpArgs, OpName, OpResult } from '../worker/protocol'
import type { OpsClient } from './ops-client'
import { runPipeline } from './pipeline'
import type { InputFile } from './task'

// Use real PDF writers, qpdf and an independent viewer. Stand in for browser
// rasterisation and the recognition model; the OCR text layer is real.
const pixels = () => ({ data: new Uint8ClampedArray(40 * 40 * 4).fill(255), width: 40, height: 40 })
const photo = new Uint8Array(readFileSync('tests/fixtures/landscape-orient1.jpg'))
vi.mock('../lib/scan-image', () => ({
  decodeImage: async () => pixels(), encodeImage: async () => new Blob([photo]),
}))
vi.mock('../lib/render', () => ({
  openPdf: async () => ({
    numPages: 1, loadingTask: { destroy: async () => {} },
    getPage: async () => ({ getTextContent: async () => ({ items: [] }), getViewport: () => ({ width: 595 }) }),
  }),
  renderPagePixels: async () => ({ pixels: pixels(), actualDpi: 300 }),
  renderPageImage: async () => ({ blob: new Blob(), width: 1200, height: 1800 }),
}))
vi.mock('../lib/ocr-engine', () => ({
  ocrEngine: async () => ({}), stopOcrEngine() {},
  recognise: async () => {
    const bbox = { x0: 20, y0: 100, x1: 160, y1: 130 }
    return [{ paragraphs: [{ lines: [{ bbox, words: [{ bbox, text: 'Recognised', confidence: 98 }] }] }] }]
  },
}))

type Ops = { [K in OpName]?: (...args: OpArgs[K]) => Promise<OpResult[K]> }
const implementations: Ops = {
  imagesToPdf, flattenForms, merge, resizePages, inspectDocument, writeBookmarks, rotatePages, addPageNumbers, watermark, addTextLayer,
  processScan: async (im, opts) => processScan(im, opts),
  compressImages: (bytes, opts) => compressImages(bytes, opts, null),
  optimizePdf: bytes => optimizePdf(nodeQpdfFactory, bytes),
  encryptPdf: (bytes, opts) => encryptPdf(nodeQpdfFactory, bytes, opts),
}
const pdf = (bytes: Uint8Array, pageCount: number): InputFile => ({
  bytes, pageCount, name: `${LEAK_MARKER}.pdf`, id: 'pdf', type: 'application/pdf', size: bytes.length,
})
const image: InputFile = { id: 'im', bytes: photo, name: 'photo.jpg', type: 'image/jpeg', size: photo.length }

function setup(files: InputFile[], override: Ops = {}) {
  const calls: OpName[] = [], notes: string[] = [], labels: string[] = [], progress: number[] = []
  const ac = new AbortController()
  const impl = { ...implementations, ...override }
  const ops = { run: async (op: OpName, args: unknown[], signal: AbortSignal) => {
    expect(signal).toBe(ac.signal)
    calls.push(op)
    return (impl[op] as (...a: unknown[]) => Promise<unknown>)(...args)
  } } as unknown as OpsClient
  const ctx: ToolCtx = {
    files, ops, signal: ac.signal, warn: m => notes.push(m),
    progress(done, total, label) { progress.push(done / total); if (label) labels.push(label) },
  }
  return { ctx, ac, calls, notes, labels, progress }
}

function input(el: HTMLElement, name: string) {
  const label = [...el.querySelectorAll('label')].find(l => l.textContent === name)!
  return (label.querySelector('input') ?? el.querySelector<HTMLInputElement>(`#${label.htmlFor}`))!
}
function click(el: HTMLElement, name: string) {
  const b = [...el.querySelectorAll('button')].find(item => (item.getAttribute('aria-label') ?? item.textContent?.replace(/^\+ /, '')) === name)!
  expect(b.disabled).toBe(false)
  b.click()
}

describe('submission', () => {
  it('distinguishes a byte-exact pass from a stricter decimal KB limit', () => {
    expect(sizeCheck(200_000, 204_800)).not.toContain('exceeds')
    expect(sizeCheck(204_800, 204_800)).toMatch(/Within the 200 KB limit.*exceeds 200000 bytes/)
    expect(sizeCheck(204_801, 204_800)).toContain('Over the 200 KB limit by 1 byte.')
    expect(sizeCheck(204_800, 204_799)).toBe('Over the 204799-byte limit by 1 byte. Final PDF: 204800 bytes.')
    expect(sizeCheck(200_000, 200_000)).toBe('Within the 200000-byte limit. Final PDF: 200000 bytes.')
  })

  it('uses the latest mixed order; flattens filled fields before merging and checks every final page after fitting', async () => {
    const first = pdf(await makePdf({ pages: 2, size: [500, 340] }), 2)
    const rich = pdf(await makeRichPdf(), 3)
    rich.safety = await inspectPdf(rich.bytes)
    const { ctx, calls, notes } = setup([image, rich, image, image, first])
    const form = submission.form({ files: [first], signal: ctx.signal })
    document.body.append(form.el)
    input(form.el, 'Fit all pages to A4').click()
    input(form.el, '200 KB').click()
    expect(form.updateFiles!(ctx.files)).toBe(true)
    input(form.el, 'Flatten filled forms before combining').click()
    const outputs = await submission.run(ctx, form.read())
    expect(outputs).toHaveLength(1)
    const result = outputs[0]!.bytes as Uint8Array
    expect(calls).toEqual(['imagesToPdf', 'flattenForms', 'imagesToPdf', 'merge', 'resizePages', 'inspectDocument'])
    expect(await pageTexts(result)).toEqual(['', 'Rich 1 filled', 'Rich 2', 'Rich 3', '', '', 'Page 1', 'Page 2'])
    expect(notes.join(' ')).toContain('Within the 200 KB limit')
    expect(notes.join(' ')).toContain('A4 confirmed on 8 pages')
    expect(notes.join(' ')).not.toContain('96 pixels per inch')
    expect(notes.join(' ')).toContain('compression was skipped')
    expect((await inspectPdf(rich.bytes)).hasForm).toBe(true)
  })

  it('keeps a small PDF unchanged and checks the exact size of an unattainable custom target', async () => {
    const file = pdf(await makePdf({ pages: 6 }), 6)
    const { ctx, notes } = setup([file])
    const form = submission.form(ctx)
    document.body.append(form.el)
    expect((await submission.run(ctx, form.read()))[0]!.bytes).toEqual(file.bytes)
    expect(notes[0]).toContain('Within the 500 KB limit')
    notes.length = 0
    input(form.el, 'Custom').click()
    const field = input(form.el, 'Custom target (KB)')
    for (const s of ['', '0', '-1', '1.25', '999999999999999999']) {
      field.value = s
      expect(() => form.read()).toThrow(/whole KB/)
    }
    field.value = '1'
    const [out] = await submission.run(ctx, form.read())
    const bytes = out!.bytes as Uint8Array
    expect(bytes.length).toBeGreaterThan(1024)
    expect(notes[0]).toBe(`Over the 1 KB limit by ${bytes.length - 1024} bytes. Final PDF: ${bytes.length} bytes.`)
    expect(await pageTexts(bytes)).toEqual(await pageTexts(file.bytes))
    expect(notes.join(' ')).not.toContain(LEAK_MARKER)
  })

  it('enforces the image cap across groups before doing work', async () => {
    const files = [...Array<InputFile>(MAX_IMAGES).fill(image), pdf(await makePdf(), 3), image]
    const { ctx, calls } = setup(files)
    await expect(submission.run(ctx, submission.form(ctx).read())).rejects.toThrow(`limit of ${MAX_IMAGES}`)
    expect(calls).toEqual([])
  })
})

describe('PDF workflows', () => {
  it('runs the preset on a single PDF without configuration, with monotone labelled progress', async () => {
    const { ctx, progress, labels, calls } = setup([pdf(await makePdf({ pages: 1, size: [500, 300], marker: true }), 1)])
    const outputs = await workflows.run(ctx, workflows.form(ctx).read())
    expect(outputs).toHaveLength(1)
    expect(outputs[0]!.protected).toBeUndefined()
    expect(calls).toEqual(['resizePages', 'compressImages', 'optimizePdf'])
    expect(await pageTexts(outputs[0]!.bytes as Uint8Array)).toEqual([`Page 1 ${LEAK_MARKER}`])
    expect(progress).toEqual([...progress].sort((a, b) => a - b))
    expect(progress.at(-1)).toBe(1)
    expect(labels.some(s => s.startsWith('Step 2 of 2: Compress'))).toBe(true)
    expect(labels.join(' ')).not.toContain(LEAK_MARKER)
  })

  it('scans, deskews, adds OCR and an outline, then numbers the searchable single download', async () => {
    const { ctx, calls } = setup([image])
    const form = workflows.form(ctx)
    document.body.append(form.el)
    input(form.el, 'Scan photos').click()
    input(form.el, 'Whole photo').click()
    click(form.el, 'Study notes')
    click(form.el, 'Deskew scans')
    const outputs = await workflows.run(ctx, form.read())
    expect(outputs).toHaveLength(1)
    expect(calls).toEqual(['processScan', 'imagesToPdf', 'processScan', 'addTextLayer', 'writeBookmarks', 'addPageNumbers'])
    const bytes = outputs[0]!.bytes as Uint8Array
    expect((await pageTexts(bytes))[0]).toContain('Recognised')
    expect((await readEditableBookmarks(bytes)).entries).toEqual([{ title: 'Section 1', page: 1, level: 0 }])
  })

  it('uses combined page ranges, preserves edits across moves, and encrypts only the final result', async () => {
    const first = pdf(await makePdf({ pages: 2 }), 2)
    const { ctx, calls, notes } = setup([first, image, pdf(await makePdf({ pages: 1 }), 1)])
    const form = workflows.form({ files: [first], signal: ctx.signal })
    document.body.append(form.el)
    click(form.el, 'Document prep')
    click(form.el, 'Edit Watermark')
    input(form.el, 'Watermark text').value = 'COPY'
    input(form.el, 'Pages to watermark').value = '2'
    click(form.el, 'Move Watermark up')
    click(form.el, 'Remove Resize pages')
    click(form.el, 'Add bookmarks')
    click(form.el, 'Rotate pages')
    input(form.el, 'Pages to rotate').value = '3-4'
    expect(() => form.read()).toThrow(/Pages to rotate/)
    form.updateFiles!(ctx.files)
    click(form.el, 'Add password')
    const password = input(form.el, 'Password')
    password.value = LEAK_MARKER
    input(form.el, 'Confirm password').value = LEAK_MARKER
    click(form.el, 'Compress')
    expect(form.el.querySelector<HTMLButtonElement>('[aria-label="Move Add password up"]')!.disabled).toBe(true)
    const [out] = await workflows.run(ctx, form.read())
    expect(out!.protected).toBe(true)
    expect(calls.at(-1)).toBe('encryptPdf')
    expect(calls.indexOf('watermark')).toBeLessThan(calls.indexOf('addPageNumbers'))
    expect(password.value).toBe('')
    expect(notes.join(' ')).not.toContain(LEAK_MARKER)
    expect(notes.join(' ')).toContain('96 pixels per inch')
    const bytes = await decryptPdf(nodeQpdfFactory, out!.bytes as Uint8Array, LEAK_MARKER)
    expect(await pageRotations(bytes)).toEqual([0, 0, 90, 90])
    expect((await readEditableBookmarks(bytes)).entries.map(e => e.page)).toEqual([1, 3, 4])
    expect((await pageTexts(bytes)).map(s => s.includes('COPY'))).toEqual([false, true, false, false])
  })

  it('checks the password-protected bytes even if compression hit the target exactly', async () => {
    const { ctx, notes } = setup([pdf(await makePdf({ pages: 4 }), 4)], {
      optimizePdf: async () => new Uint8Array(1024), encryptPdf: async () => new Uint8Array(1025),
    })
    const form = workflows.form(ctx)
    document.body.append(form.el)
    click(form.el, 'Edit Compress')
    input(form.el, 'Custom').click()
    input(form.el, 'Custom target (KB)').value = '1'
    click(form.el, 'Add password')
    input(form.el, 'Password').value = input(form.el, 'Confirm password').value = LEAK_MARKER
    const plan = form.read()
    const invalid = { ...plan, steps: plan.steps.slice().reverse() }
    await expect(runPipeline(ctx, invalid, 'workflow')).rejects.toThrow(/last step/)
    await workflows.run(ctx, plan)
    expect(notes[0]).toBe('Over the 1 KB limit by 1 byte. Final PDF: 1025 bytes.')
  })

  it('stops after cancellation even when the current operation resolves, and suppresses raw worker errors', async () => {
    const file = pdf(await makePdf(), 3)
    const job = setup([file], { resizePages: async bytes => { job.ac.abort(); return bytes } })
    await expect(workflows.run(job.ctx, workflows.form(job.ctx).read())).rejects.toMatchObject({ name: 'CancelledError' })
    expect(job.calls).toEqual(['resizePages'])
    expect(job.notes).toEqual([])
    const failed = setup([file], { resizePages: async () => { throw new Error(LEAK_MARKER) } })
    await expect(workflows.run(failed.ctx, workflows.form(failed.ctx).read())).rejects.toThrow(/^Step 1 of 2: Resize pages\. Something went wrong/)
    expect(failed.calls).toEqual(['resizePages'])
  })
})
