// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { CancelledError } from '../../lib/errors'
import type { ToolCtx } from '../types'
import tables from './tables'

const mocks = vi.hoisted(() => ({ open: vi.fn(), render: vi.fn(), destroy: vi.fn() }))
vi.mock('../../lib/render', () => ({ openPdf: mocks.open, renderPageImage: mocks.render, warmRenderer: async () => {} }))

const item = (str: string, x: number, y: number) => ({
  str, dir: 'ltr', width: str.length * 5, height: 10, transform: [10, 0, 0, 10, x, y],
})
const pages = [
  [item('Page 1', 10, 172)],
  [item('Item', 10, 172), item('Qty', 130, 172), item('Tea', 10, 120), item('2', 130, 120)],
  [],
  [item('Page 4', 10, 172)],
]
const files = [{ id: 'test', name: 'sample.pdf', size: 3, type: 'application/pdf', bytes: new Uint8Array(3), pageCount: pages.length }]
const image = { blob: new Blob(['preview']), width: 1600, height: 1600 }
let controller: AbortController
const context = (): ToolCtx => ({ files, signal: controller.signal, ops: {} as never, warn() {}, progress() {} })
const button = (text: string) => [...document.querySelectorAll('button')].find(b => b.textContent === text)!
const cell = (r: number, c: number) => document.querySelector<HTMLTextAreaElement>(`[aria-label="Row ${r}, column ${c}"]`)
const field = (label: string) => [...document.querySelectorAll('label')].find(l => l.textContent === label)!.control as HTMLInputElement
function fill(label: string, value: string) {
  const input = field(label)
  input.value = value
  input.dispatchEvent(new Event('input', { bubbles: true }))
}
const open = () => {
  const form = tables.form(context())
  document.body.append(form.el)
  return form
}
const ready = async (value: string) => vi.waitFor(() => expect(cell(1, 1)?.value).toBe(value))

beforeEach(() => {
  controller = new AbortController()
  let seq = 0
  vi.stubGlobal('URL', { ...URL, createObjectURL: vi.fn(() => `blob:table-${++seq}`), revokeObjectURL: vi.fn() })
  mocks.destroy.mockReset().mockResolvedValue(undefined)
  mocks.render.mockReset().mockResolvedValue(image)
  mocks.open.mockReset().mockResolvedValue({
    loadingTask: { destroy: mocks.destroy },
    getPage: async (n: number) => ({
      cleanup() {},
      getViewport: () => ({
        width: 200, height: 200, userUnit: 1, scale: 1, transform: [1, 0, 0, -1, 0, 200],
        convertToViewportPoint: (x: number, y: number) => [x, 200 - y],
      }),
      streamTextContent: () => new ReadableStream({ start(c) { c.enqueue({ items: pages[n - 1] }); c.close() } }),
    }),
  })
})
afterEach(() => { controller.abort(); vi.unstubAllGlobals() })

describe('tables tool', () => {
  it('previews page 1 automatically, exports corrections with formula protection and disposes the page', async () => {
    const form = open()
    expect(() => form.read()).toThrow(/Preparing page/)
    await ready('Page 1')
    expect(form.read().rows).toEqual([['Page 1']])
    cell(1, 1)!.value = '=1,"quoted"\nnext line'
    const [out] = await tables.run(context(), form.read())
    expect(out!.name).toBe('sample-table-page-1.csv')
    expect(out!.type).toBe('text/csv;charset=utf-8')
    expect(new TextDecoder().decode(out!.bytes as Uint8Array)).toBe('"\'=1,""quoted""\nnext line"\r\n')
    field('Protect against spreadsheet formulas').click()
    expect(form.read().protect).toBe(false)
    const options = form.read()
    controller.abort()
    await expect(tables.run(context(), options)).rejects.toBeInstanceOf(CancelledError)
    expect(mocks.destroy).toHaveBeenCalledOnce()
    expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:table-1')
    expect(form.el.querySelector('img, textarea')).toBeNull()
  })

  it('supports a backwards drag, keyboard adjustments, one grid tab stop and corrected dividers', async () => {
    const form = open()
    await ready('Page 1')
    button('Next page').click()
    await ready('Item')
    expect(form.read().rows).toEqual([['Item', 'Qty'], ['Tea', '2']])
    cell(1, 1)!.focus()
    cell(1, 1)!.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', ctrlKey: true }))
    expect(document.activeElement).toBe(cell(1, 2))
    expect([...form.el.querySelectorAll('textarea')].filter(c => c.tabIndex === 0)).toEqual([cell(1, 2)])

    const stage = form.el.querySelector<HTMLElement>('.table-stage')!
    stage.setPointerCapture = vi.fn()
    stage.getBoundingClientRect = () => new DOMRect(50, 25, 400, 400)
    const point = (type: string, x: number, y: number) => stage.dispatchEvent(new PointerEvent(type, { pointerId: 8, clientX: x, clientY: y }))
    point('pointerdown', 410, 225)
    point('pointermove', 58, 125)
    expect(() => form.read()).toThrow(/Finish selecting/)
    point('pointerup', 58, 125)
    expect(form.read().rows).toEqual([['Tea', '2']])
    cell(1, 2)!.value = '3'
    stage.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowLeft' }))
    stage.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowUp', shiftKey: true }))
    expect(field('Left (%)').value).toBe('1')
    expect(field('Bottom (%)').value).toBe('49')
    expect(form.read().rows).toEqual([['Tea', '2']])
    fill('Column dividers (%)', '75, 10')
    expect(() => form.read()).toThrow(/divider/)
    fill('Column dividers (%)', '')
    expect(form.read().rows).toEqual([['Tea 2']])
    button('Detect columns').click()
    expect(form.read().rows).toEqual([['Tea', '2']])
    fill('Right (%)', '50')
    expect(form.read().rows).toEqual([['Tea']])
    fill('Right (%)', '0')
    expect(() => form.read()).toThrow(/edges/)
    button('Whole page').click()
    expect(form.read().rows).toHaveLength(2)
  })

  it('blocks stale exports on empty regions, scans, and page changes, with an OCR hint', async () => {
    const form = open()
    await ready('Page 1')
    fill('Top (%)', '80')
    expect(() => form.read()).toThrow(/No text was found in this area/)
    expect(cell(1, 1)).toBeNull()
    button('Whole page').click()
    field('Page').value = '9'
    field('Page').dispatchEvent(new Event('change'))
    expect(field('Page').getAttribute('aria-invalid')).toBe('true')
    expect(() => form.read()).toThrow(/whole page number/)
    field('Page').value = '3'
    field('Page').dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' }))
    expect(() => form.read()).toThrow(/Preparing page 3/)
    await vi.waitFor(() => expect(() => form.read()).toThrow(/No text was found on this page.*Make searchable \(OCR\)/))
    expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:table-1')
    button('Previous page').click()
    await ready('Item')
    expect(form.read().page).toBe(2)
  })

  it('offers a clean retry after a renderer or image error without echoing document content', async () => {
    mocks.render.mockRejectedValueOnce(new Error('private error detail'))
    const form = open()
    await vi.waitFor(() => expect(button('Retry page').hidden).toBe(false))
    expect(() => form.read()).toThrow(/Could not read/)
    expect(form.el.textContent).not.toContain('private error detail')
    button('Retry page').click()
    await ready('Page 1')
    form.el.querySelector('img')!.dispatchEvent(new Event('error'))
    expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:table-1')
    expect(cell(1, 1)).toBeNull()
    expect(() => form.read()).toThrow(/Could not read/)
  })

  it('skips stale renders on quick navigation and ignores a late completion after Clear', async () => {
    let finish!: (value: typeof image) => void
    mocks.render.mockImplementationOnce(() => new Promise(resolve => { finish = resolve }))
    const form = open()
    await vi.waitFor(() => expect(mocks.render).toHaveBeenCalledOnce())
    for (let i = 0; i < 3; i++) button('Next page').click()
    expect(mocks.render.mock.calls[0]![3].aborted).toBe(true)
    finish(image)
    await ready('Page 4')
    expect(mocks.render.mock.calls.map(call => call[1])).toEqual([0, 3])
    expect(URL.createObjectURL).toHaveBeenCalledOnce()
    mocks.render.mockImplementationOnce(() => new Promise(resolve => { finish = resolve }))
    button('Previous page').click()
    await vi.waitFor(() => expect(mocks.render).toHaveBeenCalledTimes(3))
    controller.abort()
    finish(image)
    await Promise.resolve()
    expect(() => form.read()).toThrow(CancelledError)
    expect(URL.createObjectURL).toHaveBeenCalledOnce()
    expect(mocks.destroy).toHaveBeenCalledOnce()
  })
})
