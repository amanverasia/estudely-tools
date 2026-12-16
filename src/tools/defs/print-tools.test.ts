// @vitest-environment jsdom
import { PDFDocument } from 'pdf-lib'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ValidationError } from '../../lib/errors'
import { contactSheet, splitBySize, splitSpreads } from '../../lib/print-tools'
import { LEAK_MARKER, makePdf } from '../../test/fixtures'
import type { ToolCtx } from '../types'
import contact from './contact-sheet'
import size from './split-size'
import spreads from './split-spreads'

const preview = vi.hoisted(() => ({
  openPdf: vi.fn(), renderPageImage: vi.fn(), destroy: vi.fn(), create: vi.fn(), revoke: vi.fn(),
}))
vi.mock('../../lib/render', () => preview)
vi.mock('../../ui/page-grid', () => ({
  pageGrid: () => ({ el: document.createElement('div'), setSelected() {} }),
}))

const image = () => ({ blob: new Blob(), width: 1440, height: 720 })
beforeEach(() => {
  vi.clearAllMocks()
  vi.stubGlobal('URL', class extends URL {
    static override createObjectURL = preview.create
    static override revokeObjectURL = preview.revoke
  })
  preview.openPdf.mockResolvedValue({
    getPage: async () => ({ getViewport: () => ({ width: 720, height: 360 }) }),
    loadingTask: { destroy: preview.destroy },
  })
  preview.renderPageImage.mockImplementation(async () => image())
  preview.create.mockReturnValue('blob:preview')
})
afterEach(() => vi.unstubAllGlobals())

async function setup(pages = 3) {
  const bytes = await makePdf({ pages, size: [720, 360] })
  const ac = new AbortController()
  const progress = vi.fn(), warn = vi.fn()
  const run = (op: string, args: unknown[], _signal: AbortSignal, hooks?: { onProgress?: typeof progress }) => {
    if (op === 'splitBySize') {
      const [input, opts] = args as Parameters<typeof splitBySize>
      return splitBySize(input, opts, hooks?.onProgress)
    }
    if (op === 'contactSheet') return contactSheet(...args as Parameters<typeof contactSheet>)
    if (op === 'splitSpreads') return splitSpreads(...args as Parameters<typeof splitSpreads>)
    throw new Error('Unexpected operation')
  }
  const ctx: ToolCtx = {
    files: [{ id: '1', name: 'Book.pdf', type: 'application/pdf', size: bytes.length, bytes, pageCount: pages }],
    ops: { run } as ToolCtx['ops'], signal: ac.signal, progress, warn,
  }
  return { ctx, ac, progress, warn }
}

function fill(el: HTMLElement, label: string, value: string) {
  const field = [...el.querySelectorAll('label')].find(l => l.textContent === label)!.control as HTMLInputElement
  field.value = value
  field.dispatchEvent(new Event('input', { bubbles: true }))
  field.dispatchEvent(new Event('change', { bubbles: true }))
}
function click(el: HTMLElement, text: string) {
  const control = [...el.querySelectorAll<HTMLElement>('label,button')].find(b => b.textContent === text)!
  control.click()
}

describe('Split by size', () => {
  it('rejects invalid limits, labels the actual page ranges and reports page progress', async () => {
    const { ctx, progress, warn } = await setup(12)
    const form = size.form(ctx)
    const [single] = await size.run(ctx, form.read())
    expect(single!.name).toBe('Book-pages-01-12.pdf')
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('one PDF'))
    for (const value of ['', '0', '2.5']) {
      fill(form.el, 'Maximum file size (KB)', value)
      expect(() => form.read()).toThrow(ValidationError)
    }
    fill(form.el, 'Maximum file size (KB)', '2')
    const parts = await size.run(ctx, form.read())
    expect(parts.length).toBeGreaterThan(1)
    expect(parts.every(o => (o.bytes as Uint8Array).byteLength <= 2048)).toBe(true)
    expect(parts[0]!.name).toMatch(/^Book-pages-01-/)
    expect(progress).toHaveBeenLastCalledWith(12, 12, expect.stringContaining('12 of 12'))
  })
})

describe('Split book scans', () => {
  it('keeps the cut and the displayed gutter in sync with the fields and leaves unselected pages whole', async () => {
    const { ctx, ac } = await setup()
    const form = spreads.form(ctx)
    const { el } = form
    document.body.append(el)
    await vi.waitFor(() => expect(el.querySelector('svg path')).not.toBeNull())
    const slider = el.querySelector<HTMLInputElement>('input[type=range]')!
    slider.value = '40'
    slider.dispatchEvent(new Event('input', { bubbles: true }))
    expect(form.read().position).toBe(40)
    fill(el, 'Split position (%)', '25')
    fill(el, 'Gutter width (mm)', '25.4')
    click(el, 'Right to left')
    expect(slider.value).toBe('25')
    expect(Number(el.querySelector('svg rect')!.getAttribute('x'))).toBeCloseTo(288)
    expect(Number(el.querySelector('svg rect')!.getAttribute('width'))).toBeCloseTo(144)
    expect(el.textContent).toContain('Right first')
    expect(preview.renderPageImage).toHaveBeenCalledOnce()
    fill(el, 'Pages to split', '2')
    await vi.waitFor(() => expect(el.querySelector('svg')!.getAttribute('aria-label')).toBe('Split preview, page 2'))
    click(el, 'Previous page')
    await vi.waitFor(() => expect(el.textContent).toContain('Page 1 will stay whole'))
    expect(el.querySelector('svg path')).toBeNull()
    const [result] = await spreads.run(ctx, form.read())
    expect(result!.name).toBe('Book-split-spreads.pdf')
    const doc = await PDFDocument.load(result!.bytes as Uint8Array)
    expect(doc.getPages().map(p => p.getWidth())).toEqual([720, 504, 144, 720])
    ac.abort()
  })

  it('cancels superseded previews and releases the final image and document on teardown', async () => {
    const { ctx, ac } = await setup()
    let finish!: () => void
    preview.renderPageImage.mockImplementationOnce(() => new Promise(resolve => { finish = () => resolve(image()) }))
    const { el } = spreads.form(ctx)
    await vi.waitFor(() => expect(preview.renderPageImage).toHaveBeenCalledOnce())
    const first = preview.renderPageImage.mock.calls[0]![3] as AbortSignal
    const jump = el.querySelector<HTMLInputElement>('.spread-nav input')!
    jump.value = '3'
    jump.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' }))
    expect(first.aborted).toBe(true)
    await vi.waitFor(() => expect(el.querySelector('svg path')).not.toBeNull())
    finish()
    await Promise.resolve()
    expect(preview.create).toHaveBeenCalledOnce()
    expect(el.querySelector('svg')!.getAttribute('aria-label')).toBe('Split preview, page 3')
    ac.abort()
    await vi.waitFor(() => expect(preview.destroy).toHaveBeenCalledOnce())
    expect(preview.revoke).toHaveBeenCalledWith('blob:preview')
    expect(el.querySelector('image')).toBeNull()
  })

  it('keeps manual controls available after a preview failure without showing the engine error', async () => {
    const { ctx, ac } = await setup()
    preview.openPdf.mockRejectedValueOnce(new Error(LEAK_MARKER))
    const form = spreads.form(ctx)
    await vi.waitFor(() => expect(form.el.textContent).toContain('couldn’t be previewed'))
    expect(form.el.textContent).not.toContain(LEAK_MARKER)
    expect(form.read().position).toBe(50)
    fill(form.el, 'Gutter width (mm)', '')
    expect(() => form.read()).toThrow(ValidationError)
    ac.abort()
  })
})

describe('Contact sheet', () => {
  it('updates the sheet count for the chosen range and prints on the chosen paper', async () => {
    const { ctx } = await setup()
    const form = contact.form(ctx)
    const { el } = form
    document.body.append(el)
    expect(el.textContent).toContain('3 thumbnails on 1 sheet.')
    fill(el, 'Pages to include', '3,1')
    fill(el, 'Rows', '1')
    fill(el, 'Columns', '1')
    click(el, 'US Letter')
    click(el, 'Landscape')
    expect(el.textContent).toContain('2 thumbnails on 2 sheets.')
    const [result] = await contact.run(ctx, form.read())
    expect(result!.name).toBe('Book-contact-sheet.pdf')
    const doc = await PDFDocument.load(result!.bytes as Uint8Array)
    expect(doc.getPageCount()).toBe(2)
    expect(doc.getPage(0).getSize()).toEqual({ width: 792, height: 612 })
    fill(el, 'Columns', '1.5')
    expect(() => form.read()).toThrow(ValidationError)
    fill(el, 'Columns', '3')
    fill(el, 'Pages to include', '')
    expect(() => form.read()).toThrow(ValidationError)
  })
})
