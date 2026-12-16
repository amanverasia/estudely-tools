// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { PDFDocument, PDFName } from 'pdf-lib'
import type { OpsClient } from '../../job/ops-client'
import type { InputFile } from '../../job/task'
import { CancelledError, ValidationError } from '../../lib/errors'
import { EDITOR_RGB, type EditorTextElement } from '../../lib/editor-model'
import { applyEditor, imageWatermark } from '../../lib/editor-ops'
import * as editorImage from '../../lib/editor-image'
import * as stamp from '../../lib/stamp-image'
import { makePdf, pageTexts } from '../../test/fixtures'
import type { OpName } from '../../worker/protocol'
import type { ToolCtx } from '../types'
import imageWatermarkDef from './image-watermark'

const m = vi.hoisted(() => ({ docs: [] as unknown[], calls: 0, thumbnail: vi.fn() }))
vi.mock('../../lib/render', () => ({
  openPdf: async () => m.docs[Math.min(m.calls++, m.docs.length - 1)],
  renderThumbnail: m.thumbnail,
  warmRenderer: async () => {},
}))
const setDocs = (...docs: unknown[]) => { m.docs = docs; m.calls = 0 }
const { default: editorDef } = await import('./editor')
const { default: compareDef } = await import('./compare')

// jsdom has no object URLs; previews in these tests are stubs.
beforeEach(() => {
  let next = 0
  vi.stubGlobal('URL', { ...URL, createObjectURL: vi.fn(() => `blob:stub-${++next}`), revokeObjectURL: vi.fn() })
  m.thumbnail.mockReset().mockResolvedValue(new Blob(['thumb'], { type: 'image/jpeg' }))
})
afterEach(() => { vi.unstubAllGlobals() })

// Run the two worker operations in-process.
const impl: Record<string, (...a: never[]) => Promise<unknown>> = {
  applyEditor: applyEditor as (...a: never[]) => Promise<unknown>,
  imageWatermark: imageWatermark as (...a: never[]) => Promise<unknown>,
}
const ops = { run: async (op: OpName, args: unknown[]) => (impl[op] as (...a: unknown[]) => Promise<unknown>)(...args) } as unknown as OpsClient

const file = async (name: string, pages = 2, type = 'application/pdf'): Promise<InputFile> =>
  ({ id: name, name, size: 10, type, bytes: await makePdf({ pages }), pageCount: pages })
const warnings: string[] = []
const details: HTMLElement[] = []
const ctx = (files: InputFile[]): ToolCtx => ({
  files, ops, signal: new AbortController().signal, progress: () => {},
  warn: m => { warnings.push(m) }, detail: el => { details.push(el) },
})
const tick = async () => { await Promise.resolve(); await new Promise(r => setTimeout(r, 0)) }
const buttonByText = (el: HTMLElement, text: string) =>
  [...el.querySelectorAll<HTMLButtonElement>('button')].find(b => b.textContent === text)!
const choose = (el: HTMLElement, v: string) => {
  const r = el.querySelector<HTMLInputElement>(`input[type="radio"][value="${v}"]`)!
  r.checked = true
  r.dispatchEvent(new Event('change', { bubbles: true }))
}

const fakeDoc = (pagesText: string[][]) => ({
  numPages: pagesText.length,
  getPage: async (n: number) => ({
    getViewport: () => ({ width: 595, height: 842 }),
    cleanup: () => {},
    getTextContent: async () => ({
      items: (pagesText[n - 1] ?? []).map((s, i, arr) => ({ str: s, hasEOL: i === arr.length - 1 })),
    }),
    render: async () => {},
  }),
  loadingTask: { destroy: async () => {} },
})

describe('editor', () => {
  let ac: AbortController
  beforeEach(() => {
    ac = new AbortController()
    // jsdom doesn't draw. Give its canvas predictable glyph advances so a
    // stale selection rectangle or a px-to-pt conversion is detectable.
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({
      font: '',
      measureText(this: { font: string }, line: string) {
        const size = Number.parseFloat(this.font.split(' ')[1]!)
        return { width: line.length * size * (this.font.startsWith('700') ? 0.75 : 0.5) }
      },
    } as unknown as CanvasRenderingContext2D)
  })
  afterEach(() => {
    ac.abort()
    vi.restoreAllMocks()
    document.querySelectorAll('.pdf-editor').forEach(el => el.remove())
  })
  const open = async (doc: ReturnType<typeof fakeDoc> = fakeDoc([['Page 1'], ['Page 2']])) => {
    setDocs(doc)
    const f = await file('d.pdf', doc.numPages)
    const form = editorDef.form({ files: [f], signal: ac.signal })
    document.body.append(form.el)
    await tick()
    const svg = form.el.querySelector('svg')!
    const area = form.el.querySelector('textarea')!
    const button = (label: string) => buttonByText(form.el, label)
    const key = (key: string, init: KeyboardEventInit = {}) => svg.dispatchEvent(new KeyboardEvent('keydown', { key, ...init }))
    return { form, f, svg, area, button, key }
  }

  it('places text by button, moves and deletes it by keyboard, with undo/redo', async () => {
    const { form, area } = await open()
    area.value = 'First note'
    buttonByText(form.el, 'Add text').click()
    expect(form.read().elements).toHaveLength(1)
    expect(form.read().elements[0]).toMatchObject({ kind: 'text', text: 'First note' })

    buttonByText(form.el, 'Deselect').click()
    area.value = 'Second note'
    buttonByText(form.el, 'Add text').click()
    expect(form.read().elements).toHaveLength(2)

    buttonByText(form.el, 'Undo').click()
    expect(form.read().elements).toHaveLength(1)
    buttonByText(form.el, 'Redo').click()
    expect(form.read().elements).toHaveLength(2)

    buttonByText(form.el, 'Next item').click() // select the first item again after undo/redo
    const svg = form.el.querySelector<SVGSVGElement>('svg')!
    const before = form.read().elements[0]!
    svg.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }))
    svg.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', shiftKey: true, bubbles: true }))
    const after = form.read().elements[0]!
    expect(after.kind === 'text' && before.kind === 'text' && after.x).toBeCloseTo((before as { x: number }).x + 11)

    svg.dispatchEvent(new KeyboardEvent('keydown', { key: 'Delete', bubbles: true }))
    expect(form.read().elements).toHaveLength(1)
    buttonByText(form.el, 'Undo').click()
    expect(form.read().elements).toHaveLength(2)
    form.el.remove()
  })

  it('places text where the page is clicked with the Place text tool', async () => {
    const { form, area, svg } = await open()
    area.value = 'Clicked note'
    choose(form.el, 'text')
    vi.spyOn(svg, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 595, 842))
    svg.dispatchEvent(new MouseEvent('pointerdown', { clientX: 120, clientY: 200, bubbles: true }))
    const els = form.read().elements
    expect(els).toHaveLength(1)
    expect(els[0]).toMatchObject({ kind: 'text', text: 'Clicked note', x: 120, y: 200 })
    form.el.remove()
  })

  it('refuses to run with nothing placed, and keeps ordinary multiline text selectable', async () => {
    const { form, f, area, button } = await open()
    expect(() => form.read()).toThrow(ValidationError)
    area.value = 'Stamped note\n\nSecond\tline'
    button('Add text').click()
    const [out] = await editorDef.run(ctx([f]), form.read())
    expect(out!.name).toBe('d-edited.pdf')
    expect((await pageTexts(out!.bytes as Uint8Array))[0]).toContain('Stamped note Second line')
  })

  it('remeasures live edits, uses the first baseline for rotation and restores controls on undo', async () => {
    const { form, area, button, svg, key } = await open()
    const [size, , rotation] = form.el.querySelectorAll<HTMLInputElement>('[type="number"]')
    area.value = 'A'
    button('Add text').click()
    expect(form.read().elements[0]).toMatchObject({ width: 9, height: 22.5 })
    area.focus()
    for (const text of ['Ab', 'Ab\n\nC\tD']) {
      area.value = text
      area.dispatchEvent(new Event('input'))
    }
    area.blur()
    expect(form.read().elements[0]).toMatchObject({ width: 54, height: 67.5 })
    expect(svg.querySelectorAll('text')[1]?.textContent).toBe('C    D')
    button('Undo').click()
    expect(area.value).toBe('A')
    button('Redo').click()
    form.el.querySelector<HTMLInputElement>('[type="checkbox"]')!.click() // bold
    size!.value = '24'
    size!.dispatchEvent(new Event('input'))
    expect(form.read().elements[0]).toMatchObject({ width: 108, height: 90 })
    rotation!.value = '90'
    rotation!.dispatchEvent(new Event('change'))
    const item = form.read().elements[0] as EditorTextElement
    for (const t of svg.querySelectorAll('text')) expect(t.getAttribute('transform')).toBe(`rotate(-90 ${item.x} ${item.y + 24})`)
    key('ArrowDown', { altKey: true })
    expect(size!.value).toBe('25')
    key('z', { ctrlKey: true })
    expect(size!.value).toBe('24')
    key('z', { ctrlKey: true })
    expect(rotation!.value).toBe('0')
  })

  it('renders only unsupported lines, preserving spacing, colour and canvas offsets across duplicates', async () => {
    const { form, f, area, button } = await open()
    const img = { png: PNG_1X1, widthPt: 50, heightPt: 26, originXPt: -5, baselinePt: 21 }
    const draw = vi.spyOn(stamp, 'renderTextPng').mockResolvedValue({ ...img, missing: [], scale: 3, clamped: false })
    const run = vi.spyOn(ops, 'run')
    area.value = 'Latin\n\n  एक\tदो'
    choose(form.el, 'green')
    button('Add text').click()
    button('Duplicate').click()
    const [out] = await editorDef.run(ctx([f]), form.read())
    expect(draw).toHaveBeenCalledExactlyOnceWith('  एक    दो', {
      color: EDITOR_RGB.green, weight: 400, fontSizePt: 18, preserveSpacing: true,
    })
    const [a, b] = run.mock.calls[0]![1][1] as EditorTextElement[]
    expect(a!.textImages).toEqual([undefined, undefined, img])
    expect(b!.textImages![2]!.png).toBe(a!.textImages![2]!.png)
    expect((await pageTexts(out!.bytes as Uint8Array))[0]).toContain('Latin')
    expect(form.read().elements[0]).not.toHaveProperty('textImages')
  })

  it('stops drawing subsequent lines and skips export after cancellation', async () => {
    const { form, f, area, button } = await open()
    const cancel = new AbortController()
    const draw = vi.spyOn(stamp, 'renderTextPng').mockImplementation(async () => {
      cancel.abort()
      return { png: PNG_1X1, widthPt: 50, heightPt: 26, originXPt: 0, baselinePt: 21, missing: [], scale: 3, clamped: false }
    })
    const run = vi.spyOn(ops, 'run')
    area.value = '一\n二'
    button('Add text').click()
    await expect(editorDef.run({ ...ctx([f]), signal: cancel.signal }, form.read())).rejects.toThrow(CancelledError)
    expect(draw).toHaveBeenCalledTimes(1)
    expect(run).not.toHaveBeenCalled()
  })

  it('adds shapes by keyboard, resizes, cycles backwards and keeps directed line ends', async () => {
    const { form, svg, button, key } = await open()
    choose(form.el, 'rect')
    button('Add shape').click()
    expect(document.activeElement).toBe(svg)
    expect(form.read().elements[0]).toMatchObject({ kind: 'shape', shape: 'rect', width: 144, height: 72 })
    key('ArrowRight', { altKey: true, shiftKey: true })
    expect(form.read().elements[0]).toMatchObject({ width: 154 })
    choose(form.el, 'arrow')
    key('Enter')
    key('ArrowUp', { altKey: true })
    expect(form.read().elements[1]).toMatchObject({ shape: 'arrow', width: 144, height: -1 })
    key('Escape')
    key('[')
    key('Delete')
    expect(form.read().elements).toHaveLength(1)
    expect(form.read().elements[0]).toMatchObject({ shape: 'rect' })
  })

  it('handles backwards touch drags, a second pointer, resize and cancelled strokes at mobile scale', async () => {
    const { form, svg, button } = await open()
    vi.spyOn(svg, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 297.5, 421))
    const touch = (type: string, x: number, y: number, id = 1) => svg.dispatchEvent(new PointerEvent(`pointer${type}`, {
      pointerType: 'touch', pointerId: id, clientX: x, clientY: y, bubbles: true,
    }))
    choose(form.el, 'highlight')
    touch('down', 150, 160)
    touch('up', 200, 190, 2)
    touch('up', 80, 100)
    expect(form.read().elements[0]).toMatchObject({ kind: 'highlight', color: 'yellow', x: 160, y: 200, width: 140, height: 120 })
    const handle = svg.querySelector('.editor-handle')!
    const x = Number(handle.getAttribute('cx')) / 2, y = Number(handle.getAttribute('cy')) / 2
    touch('down', x, y)
    touch('up', x + 15, y + 10)
    expect(form.read().elements[0]).toMatchObject({ width: 170, height: 140 })
    touch('down', 100, 120)
    touch('up', 120, 140)
    expect(form.read().elements[0]).toMatchObject({ x: expect.closeTo(200), y: expect.closeTo(240) })
    choose(form.el, 'draw')
    touch('down', 80, 50)
    touch('move', 240, 85)
    touch('cancel', 240, 85)
    button('Undo').click()
    expect(form.read().elements).toHaveLength(1)
    expect(form.read().elements[0]).toMatchObject({ x: 160, y: 200, width: 170 })
  })

  it('detaches the old page while loading and skips stale pages without editing off-page selections', async () => {
    const doc = fakeDoc([[], [], []])
    let resume!: () => void
    const wait = new Promise<void>(resolve => { resume = resolve })
    const getPage = doc.getPage
    doc.getPage = async n => {
      if (n === 2) await wait
      return { ...await getPage(n), getViewport: () => n === 3 ? { width: 400, height: 300 } : { width: 595, height: 842 } }
    }
    const { form, area, button, svg, key } = await open(doc)
    area.value = 'Page one'
    button('Add text').click()
    const old = svg.querySelector('image')!.getAttribute('href')
    button('Next page').click()
    await tick()
    expect(button('Add text').disabled).toBe(true)
    expect(area.value).toBe('')
    expect(svg.querySelector('image')!.hasAttribute('href')).toBe(false)
    expect(URL.revokeObjectURL).toHaveBeenCalledWith(old)
    key('PageDown')
    key('PageDown')
    resume()
    await tick()
    expect(svg.getAttribute('viewBox')).toBe('0 0 400 300')
    expect(button('Next page').disabled).toBe(true)
    key('Delete')
    expect(form.read().elements[0]).toMatchObject({ page: 0, text: 'Page one' })
    area.value = 'XY'
    button('Add text').click()
    expect(form.read().elements[1]).toMatchObject({ page: 2, x: 191, y: 138.75 })
    expect(m.calls).toBe(1)
  })

  it('destroys a document that resolves after the form was aborted', async () => {
    const doc = fakeDoc([[]])
    const destroy = vi.spyOn(doc.loadingTask, 'destroy')
    const getPage = vi.spyOn(doc, 'getPage')
    let ready!: () => void
    setDocs(new Promise(resolve => { ready = () => resolve(doc) }))
    const form = editorDef.form({ files: [await file('d.pdf', 1)], signal: ac.signal })
    await tick()
    expect(m.calls).toBe(1)
    expect(buttonByText(form.el, 'Add text').disabled).toBe(true)
    ac.abort()
    ready()
    await tick()
    expect(destroy).toHaveBeenCalledOnce()
    expect(getPage).not.toHaveBeenCalled()
    expect(() => form.read()).toThrow(CancelledError)
  })

  it('cancels an in-flight thumbnail when quickly returning to the original page', async () => {
    const { button, svg } = await open()
    const cancelled = vi.fn()
    m.thumbnail.mockImplementationOnce((_doc, _index, _width, signal: AbortSignal) => new Promise((_resolve, reject) => {
      signal.addEventListener('abort', () => { cancelled(); reject(new CancelledError()) })
    }))
    button('Next page').click()
    await tick()
    button('Previous page').click()
    await tick()
    expect(cancelled).toHaveBeenCalledOnce()
    expect(svg.getAttribute('aria-busy')).toBe('false')
    expect(svg.querySelector('image')!.getAttribute('href')).toBe('blob:stub-2')
    expect(button('Add text').disabled).toBe(false)
  })

  it('rotates placed images about their centre and shares preview bytes across history and duplicates', async () => {
    const { form, button, svg } = await open()
    const bytes = PNG_1X1.slice()
    const serialize = vi.fn()
    Object.defineProperty(bytes, 'toJSON', { value: serialize })
    vi.spyOn(editorImage, 'prepareEditorImage').mockResolvedValue({ bytes, type: 'image/png' })
    const close = vi.fn()
    vi.stubGlobal('createImageBitmap', async () => ({ width: 200, height: 100, close }))
    const input = form.el.querySelector<HTMLInputElement>('input[type="file"]')!
    Object.defineProperty(input, 'files', { value: [new File([], 'test.png')] })
    input.dispatchEvent(new Event('change'))
    expect(() => form.read()).toThrow(/finish loading/)
    await tick()
    expect(close).toHaveBeenCalledOnce()
    const rotation = form.el.querySelectorAll<HTMLInputElement>('[type="number"]')[2]!
    rotation.value = '45'
    rotation.dispatchEvent(new Event('change'))
    expect(svg.querySelector('g image')?.getAttribute('transform')).toBe('rotate(-45 297.5 421)')
    button('Duplicate').click()
    const [a, b] = svg.querySelectorAll('g image')
    const url = a!.getAttribute('href')
    expect(b!.getAttribute('href')).toBe(url)
    choose(form.el, '1')
    button('Undo').click()
    expect(form.read().elements[1]).toMatchObject({ opacity: 0.7, angle: 45 })
    expect(serialize).not.toHaveBeenCalled()
    ac.abort()
    expect(URL.revokeObjectURL).toHaveBeenCalledWith(url)
  })
})

const PNG_1X1 = Uint8Array.from(atob('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg=='), c => c.charCodeAt(0))

describe('image-watermark', () => {
  it('needs an image, then stamps it with the chosen placement', async () => {
    const f = await file('doc.pdf', 2)
    const form = imageWatermarkDef.form({ files: [f], signal: new AbortController().signal })
    document.body.append(form.el)
    expect(() => form.read()).toThrow(/image/)
    const input = form.el.querySelector<HTMLInputElement>('input[type="file"]')!
    const png = new File([PNG_1X1 as BlobPart], 'logo.png', { type: 'image/png' })
    Object.defineProperty(input, 'files', { value: [png], configurable: true })
    input.dispatchEvent(new Event('change', { bubbles: true }))
    await tick(); await tick()
    choose(form.el, 'bottom-right')
    const opts = form.read()
    expect(opts.image.type).toBe('image/png')
    expect(opts.options.placement).toBe('bottom-right')
    const [out] = await imageWatermarkDef.run(ctx([f]), opts)
    expect(out!.name).toBe('doc-image-watermarked.pdf')
    const doc = await PDFDocument.load(out!.bytes as Uint8Array)
    const xo = doc.getPage(0).node.Resources()?.lookup(PDFName.of('XObject')) as { keys(): unknown[] } | undefined
    expect(xo?.keys().length ?? 0).toBeGreaterThanOrEqual(1)
    form.el.remove()
  })
})

describe('compare (text)', () => {
  it('reports changed lines and page verdicts, and needs two files', async () => {
    warnings.length = 0; details.length = 0
    const a = await file('a.pdf', 2), b = await file('b.pdf', 2)
    setDocs(fakeDoc([['Hello world'], ['Same page']]), fakeDoc([['Hello brave world'], ['Same page']]))
    const form = compareDef.form({ files: [a, b], signal: new AbortController().signal })
    document.body.append(form.el)
    choose(form.el, 'text')
    const out = await compareDef.run(ctx([a, b]), form.read())
    expect(out).toHaveLength(1)
    expect(out[0]!.name).toBe('a-compare-report.txt')
    const report = await (out[0]!.bytes as Blob).text()
    expect(report).toContain('- Hello world')
    expect(report).toContain('+ Hello brave world')
    expect(report).toContain('Page 1')
    expect(details[0]?.textContent).toContain('Original page 1 → Revised page 1: text changed')
    form.el.remove()

    const lone = compareDef.form({ files: [a], signal: new AbortController().signal })
    expect(() => lone.read()).toThrow(ValidationError)
  })

  it('reports identical text PDFs as unchanged', async () => {
    const a = await file('a.pdf', 1), b = await file('b.pdf', 1)
    setDocs(fakeDoc([['Same']]), fakeDoc([['Same']]))
    const out = await compareDef.run(ctx([a, b]), { mode: 'text', threshold: 24 })
    const report = await (out[0]!.bytes as Blob).text()
    expect(report).toContain('No differences found.')
  })
})
