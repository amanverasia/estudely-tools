// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest'
import type { InputFile } from '../../job/task'
import type { ToolCtx } from '../types'
import images from './pdf-to-images'
import text from './pdf-to-text'

const engine = vi.hoisted(() => ({ openPdf: vi.fn(), renderThumbnail: vi.fn(), renderPageToBlob: vi.fn() }))
vi.mock('../../lib/render', () => ({ ...engine, warmRenderer: async () => {} }))

afterEach(() => {
  vi.resetAllMocks()
  vi.unstubAllGlobals()
  document.body.replaceChildren()
})

function picker(count: number, side = 600, mode: 'images' | 'text' = 'images') {
  const resources = { documents: 0, peakDocuments: 0, urls: 0, peakUrls: 0 }
  let n = 0
  vi.stubGlobal('URL', {
    createObjectURL() {
      resources.peakUrls = Math.max(resources.peakUrls, ++resources.urls)
      return `blob:preview-${++n}`
    },
    revokeObjectURL() { resources.urls-- },
  })
  engine.openPdf.mockImplementation(async () => {
    resources.peakDocuments = Math.max(resources.peakDocuments, ++resources.documents)
    return {
      numPages: count, getPage: async (page: number) => ({
        getViewport: () => ({ width: side, height: side }),
        getTextContent: async () => ({ items: [{ str: `Text ${page}` }] }), cleanup() {},
      }),
      loadingTask: { async destroy() { await Promise.resolve(); resources.documents-- } },
    }
  })
  engine.renderPageToBlob.mockResolvedValue(new Blob(['page'], { type: 'image/png' }))
  engine.renderThumbnail.mockResolvedValue(new Blob(['preview']))
  const editor = new AbortController()
  const file: InputFile = { id: '1', pageCount: count, type: 'application/pdf', bytes: new Uint8Array(1), size: 1, name: 'pages.pdf' }
  const form = (mode === 'images' ? images : text).form({ files: [file], signal: editor.signal })
  document.body.append(form.el)
  const show = () => form.el.querySelector<HTMLButtonElement>('button[aria-expanded=false]')!.click()
  const pages = form.el.querySelector<HTMLInputElement>('input[type=text]')!
  const warn = vi.fn()
  const run = (signal = new AbortController().signal, finish?: AbortSignal) => {
    const ctx: ToolCtx = { files: [file], signal, finish, ops: {} as ToolCtx['ops'], progress: vi.fn(), warn }
    const opts = form.read()
    return 'markers' in opts ? text.run(ctx, opts) : images.run(ctx, opts)
  }
  return { editor, el: form.el, pages, resources, run, show, warn }
}

it('drains the text picker before export, including a cancelled wait and a rerun in typed order', async () => {
  const { el, editor, pages, resources, show, run } = picker(100, 600, 'text')
  let release!: (blob: Blob) => void
  engine.renderThumbnail.mockReturnValueOnce(new Promise(resolve => { release = resolve }))
  expect(engine.openPdf).not.toHaveBeenCalled()
  show()
  await vi.waitFor(() => expect(engine.renderThumbnail).toHaveBeenCalledOnce())
  pages.value = '77, 2'
  const ac = new AbortController()
  const cancelled = run(ac.signal)
  ac.abort()
  const check = expect(cancelled).rejects.toMatchObject({ name: 'AbortError' })
  const rerun = run()
  expect(el.querySelectorAll('[role=option]')).toHaveLength(0)
  release(new Blob())
  await check
  const [result] = await rerun
  expect(new TextDecoder().decode(result!.bytes as Uint8Array)).toBe('--- Page 77 ---\nText 77\n\n--- Page 2 ---\nText 2\n')
  expect(engine.openPdf).toHaveBeenCalledTimes(2)
  expect(resources).toMatchObject({ peakDocuments: 1, documents: 0, urls: 0 })
  show()
  expect(el.querySelectorAll('[aria-selected=true]')).toHaveLength(2)
  editor.abort()
})

it('bounds preview URLs even if a whole 100-page grid intersects, evicts scrolled pages and closes it before export', async () => {
  let observe!: IntersectionObserverCallback
  vi.stubGlobal('IntersectionObserver', class {
    constructor(cb: IntersectionObserverCallback) { observe = cb }
    observe() {}
    disconnect() {}
  })
  const { el, pages, editor, resources, run, show } = picker(100)
  expect(engine.openPdf).not.toHaveBeenCalled()
  show()
  await vi.waitFor(() => expect(observe).toBeDefined())
  const cells = [...el.querySelectorAll('[role=option]')]
  const scroll = (first: number) => observe(cells.map((target, i) => ({
    target, isIntersecting: i >= first,
  } as IntersectionObserverEntry)), {} as IntersectionObserver)
  scroll(0)
  await vi.waitFor(() => expect(resources.urls).toBe(24))
  scroll(97)
  await vi.waitFor(() => expect(resources.urls).toBe(3))
  expect(cells[0]!.querySelector('img')).toBeNull()
  expect(cells[99]!.querySelector('img')).toBeTruthy()
  expect(engine.renderThumbnail.mock.calls[0]![4]).toBe(512)
  pages.value = '100, 1, 50'
  const results = await run()
  expect(results.map(f => f.name)).toEqual(['pages-page-100.png', 'pages-page-001.png', 'pages-page-050.png'])
  expect(resources).toEqual({ documents: 0, peakDocuments: 1, urls: 0, peakUrls: 24 })
  expect(el.querySelectorAll('img')).toHaveLength(0)
  show()
  expect(el.querySelectorAll('[aria-selected=true]')).toHaveLength(3)
  editor.abort()
})

it('drains cancelled native thumbnail and page encodes across Clear and a new run', async () => {
  let releasePreview!: (blob: Blob) => void, releaseExport!: (blob: Blob) => void
  const { run, editor, resources } = picker(3)
  engine.renderThumbnail.mockReturnValueOnce(new Promise(resolve => { releasePreview = resolve }))
  engine.renderPageToBlob.mockReturnValueOnce(new Promise(resolve => { releaseExport = resolve }))
  await vi.waitFor(() => expect(engine.renderThumbnail).toHaveBeenCalledOnce())
  const ac = new AbortController()
  const cancelled = run(ac.signal)
  await Promise.resolve()
  expect(engine.openPdf).toHaveBeenCalledOnce()
  releasePreview(new Blob())
  await vi.waitFor(() => expect(engine.renderPageToBlob).toHaveBeenCalledOnce())
  expect(resources.urls).toBe(0)
  ac.abort()
  editor.abort()
  const check = expect(cancelled).rejects.toMatchObject({ name: 'CancelledError' })
  const again = picker(100)
  again.pages.value = '5, 2'
  const fresh = again.run()
  await Promise.resolve()
  expect(engine.openPdf).toHaveBeenCalledTimes(2)
  releaseExport(new Blob())
  await check
  expect((await fresh).map(f => f.name)).toEqual(['pages-page-005.png', 'pages-page-002.png'])
  expect(engine.renderPageToBlob.mock.calls.map(c => c[1])).toEqual([0, 4, 1])
  expect(resources.documents + again.resources.documents).toBe(0)
  again.editor.abort()
})

it('makes oversized-page reduction optional and reports the actual resolution when used', async () => {
  const { run, editor, el, resources, warn } = picker(1, 5000)
  const fit = el.querySelector<HTMLInputElement>('input[type=checkbox]')!
  fit.checked = false
  await expect(run()).rejects.toThrow(/16.7 megapixels/)
  expect(engine.renderPageToBlob).not.toHaveBeenCalled()
  fit.checked = true
  expect(await run()).toHaveLength(1)
  expect(warn).toHaveBeenCalledWith(expect.stringMatching(/page 1 \(\d+ dpi\)/))
  expect(resources.documents).toBe(0)
  editor.abort()
})

it('keeps exactly the finished pages on explicit early stop, with a visible partial-run note', async () => {
  const { run, editor, pages, warn } = picker(25)
  const finish = new AbortController()
  pages.value = '12, 7, 1'
  engine.renderPageToBlob.mockImplementationOnce(async () => { finish.abort(); return new Blob(['first']) })
  const out = await run(undefined, finish.signal)
  expect(out.map(o => o.name)).toEqual(['pages-page-12.png'])
  expect(warn).toHaveBeenCalledWith(expect.stringContaining('Stopped early'))
  editor.abort()
})
