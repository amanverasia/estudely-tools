// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest'
import { selectPages } from '../../lib/pdf-ops'
import { makePdf, pageTexts } from '../../test/fixtures'
import type { ToolCtx } from '../types'
import reader from './reader'

const engine = vi.hoisted(() => ({ openPdf: vi.fn(), renderPageImage: vi.fn() }))
vi.mock('../../lib/render', () => ({ ...engine, warmRenderer: async () => {} }))

const rendered = { blob: new Blob(['image']), width: 1280, height: 2560 }
const revoke = vi.fn()
const create = vi.fn(() => `blob:preview-${revoke.mock.calls.length}`)

afterEach(() => {
  vi.unstubAllGlobals()
  vi.resetAllMocks()
})

function setup(bytes: Uint8Array = new Uint8Array([1])) {
  vi.stubGlobal('URL', class extends URL { static createObjectURL = create; static revokeObjectURL = revoke })
  const ac = new AbortController()
  const file = { id: 'pdf', name: 'test.pdf', bytes, size: bytes.length, type: 'application/pdf', pageCount: 3 }
  const destroy = vi.fn(async () => {})
  const getPage = vi.fn(async (page: number) => ({
    getViewport: () => ({ width: 300, height: 600 }), cleanup() {},
    streamTextContent: () => new ReadableStream({
      start(controller) {
        controller.enqueue({ items: [{ str: page === 2 ? 'Other' : `Page ${page}` }] })
        controller.close()
      },
    }),
  }))
  engine.openPdf.mockResolvedValue({ getPage, numPages: 3, loadingTask: { destroy } })
  engine.renderPageImage.mockResolvedValue(rendered)
  const ops = { run: (op: string, args: [Uint8Array, number[]]) => {
    expect(op).toBe('selectPages')
    return selectPages(...args)
  } }
  const ctx: ToolCtx = { files: [file], signal: ac.signal, ops: ops as never, progress() {}, warn() {} }
  const form = reader.form(ctx)
  const owner = document.createElement('form')
  owner.append(form.el)
  document.body.append(owner)
  const stage = form.el.querySelector<HTMLElement>('.reader-stage')!
  Object.defineProperties(stage, { clientWidth: { value: 601 }, clientHeight: { value: 801 } })
  const button = (label: string) => [...form.el.querySelectorAll('button')].find(b => (b.getAttribute('aria-label') ?? b.textContent) === label)!
  const image = () => stage.querySelector('img')
  const jump = form.el.querySelector<HTMLInputElement>('input[type=number]')!
  const find = form.el.querySelector<HTMLInputElement>('input[type=search]')!
  return { ac, ctx, form, stage, button, image, jump, find, destroy }
}
const key = (target: Element, k: string) => target.dispatchEvent(new KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true }))

describe('PDF reader', () => {
  it('fits, zooms, navigates and saves the current page, never an invalid jump or an accidental Enter submission', async () => {
    const { ac, ctx, form, stage, button, image, jump, destroy } = setup(await makePdf())
    await vi.waitFor(() => expect(image()?.alt).toBe('Page 1 of 3'))
    expect(image()!.getAttribute('width')).toBe('400')
    expect(button('Previous page').disabled).toBe(true)
    button('Fit width').click()
    expect(image()!.getAttribute('width')).toBe('600')
    button('Zoom in').click()
    expect(Number(image()!.getAttribute('width'))).toBeGreaterThan(600)
    key(stage, '0')
    expect(image()!.getAttribute('width')).toBe('400')
    expect(engine.renderPageImage).toHaveBeenCalledOnce()
    button('Next page').click()
    expect(form.read()).toEqual({ page: 1 })
    key(stage, 'End')
    expect(button('Next page').disabled).toBe(true)
    jump.value = '4'
    expect(key(jump, 'Enter')).toBe(false)
    expect(form.el.textContent).toContain('Enter a page from 1 to 3')
    expect(form.read()).toEqual({ page: 2 })
    jump.value = '2'
    expect(key(jump, 'Enter')).toBe(false)
    await vi.waitFor(() => expect(image()?.alt).toBe('Page 2 of 3'))
    const [saved] = await reader.run(ctx, form.read())
    expect(saved!.name).toBe('test-page-2.pdf')
    expect(await pageTexts(saved!.bytes as Uint8Array)).toEqual(['Page 2'])
    ac.abort()
    await vi.waitFor(() => expect(destroy).toHaveBeenCalledOnce())
    expect(revoke.mock.calls.length).toBe(create.mock.calls.length)
    expect(image()).toBeNull()
  })

  it('borrows the open document for search and visits matching pages even from a non-match', async () => {
    const { ac, form, stage, button, find, destroy } = setup()
    find.value = 'pAge'
    expect(key(find, 'Enter')).toBe(false)
    await vi.waitFor(() => expect(form.el.querySelector('mark')?.textContent).toBe('Page'))
    expect(form.el.textContent).toContain('2 matching pages')
    expect(engine.openPdf).toHaveBeenCalledOnce()
    expect(destroy).not.toHaveBeenCalled()
    key(stage, 'ArrowRight')
    expect(form.el.querySelector('mark')).toBeNull()
    button('Next match').click()
    expect(form.read()).toEqual({ page: 2 })
    expect(form.el.querySelector('.pdf-excerpt')?.textContent).toBe('Page 3')
    button('Next match').click()
    expect(form.read()).toEqual({ page: 0 })
    button('Previous match').click()
    expect(form.read()).toEqual({ page: 2 })
    key(stage, '/')
    expect(document.activeElement).toBe(find)
    find.value = ''
    find.dispatchEvent(new Event('input'))
    expect(form.el.querySelector('mark')).toBeNull()
    ac.abort()
  })

  it('uses a viewport-sized modal without native fullscreen and restores focus and page on Escape', async () => {
    const { ac, form, stage, button } = setup()
    const dialog = form.el.querySelector('dialog')!
    dialog.showModal = () => { dialog.open = true }
    dialog.close = () => { dialog.open = false }
    button('Full screen').click()
    expect(dialog.open && dialog.contains(stage)).toBe(true)
    expect(document.activeElement).toBe(stage)
    key(stage, 'PageDown')
    key(stage, 'Escape')
    expect(dialog.open || dialog.contains(stage)).toBe(false)
    expect(document.activeElement).toBe(button('Full screen'))
    expect(form.read()).toEqual({ page: 1 })
    button('Full screen').click()
    ac.abort()
    expect(dialog.open).toBe(false)
  })

  it('skips intermediate pages, ignores late images and closes the document on Clear during a render', async () => {
    const { ac, stage, image, destroy } = setup()
    let first!: (img: typeof rendered) => void, last!: (img: typeof rendered) => void
    engine.renderPageImage.mockReturnValueOnce(new Promise(resolve => { first = resolve }))
      .mockReturnValueOnce(new Promise(resolve => { last = resolve }))
    await vi.waitFor(() => expect(engine.renderPageImage).toHaveBeenCalledOnce())
    key(stage, 'ArrowRight')
    key(stage, 'ArrowRight')
    expect(engine.renderPageImage.mock.calls[0]![3].aborted).toBe(true)
    first(rendered)
    await vi.waitFor(() => expect(engine.renderPageImage.mock.calls.map(c => c[1])).toEqual([0, 2]))
    expect(create).not.toHaveBeenCalled()
    ac.abort()
    last(rendered)
    await vi.waitFor(() => expect(destroy).toHaveBeenCalledOnce())
    expect(image()).toBeNull()
    expect(create).not.toHaveBeenCalled()
  })
})
