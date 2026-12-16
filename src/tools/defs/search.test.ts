// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest'
import * as pdfjs from 'pdfjs-dist/legacy/build/pdf.mjs'
import type { InputFile } from '../../job/task'
import { openWith } from '../../lib/open-pdf'
import { organisePages } from '../../lib/page-workspace'
import { MAX_MATCHING_PAGES } from '../../lib/search-pages'
import { LEAK_MARKER, makePdf, pageTexts } from '../../test/fixtures'
import type { ToolCtx } from '../types'
import search from './search'

const engine = vi.hoisted(() => ({ openPdf: vi.fn(), renderThumbnail: vi.fn() }))
vi.mock('../../lib/render', () => ({ ...engine, warmRenderer: async () => {} }))
const revoke = vi.fn()
const create = vi.fn(() => 'blob:preview')

afterEach(() => {
  vi.unstubAllGlobals()
  vi.resetAllMocks()
})

function file(name: string, pageCount: number, bytes: Uint8Array = new Uint8Array([1])): InputFile {
  return { id: name, name, pageCount, bytes, size: bytes.length, type: 'application/pdf' }
}
function setup(files: InputFile[]) {
  vi.stubGlobal('URL', class extends URL { static createObjectURL = create; static revokeObjectURL = revoke })
  engine.openPdf.mockImplementation((bytes: Uint8Array, _: undefined, signal: AbortSignal) =>
    openWith(pdfjs as never, bytes, undefined, { useSystemFonts: false, verbosity: 0 }, signal))
  engine.renderThumbnail.mockResolvedValue(new Blob(['thumbnail']))
  const ac = new AbortController()
  const run = vi.fn((op: string, args: Parameters<typeof organisePages>) => {
    expect(op).toBe('organisePages')
    return organisePages(...args)
  })
  const ctx: ToolCtx = { files, ops: { run } as never, signal: ac.signal, progress() {}, warn() {} }
  const form = search.form(ctx)
  const owner = document.createElement('form')
  owner.append(form.el)
  document.body.append(owner)
  const input = form.el.querySelector<HTMLInputElement>('input[type=search]')!
  const status = form.el.querySelector('.pdf-find-status')!
  const box = (page: number, source: number) => form.el.querySelector<HTMLInputElement>(`[aria-label="Select page ${page} of document ${source}"]`)!
  const button = (label: string) => [...form.el.querySelectorAll('button')].find(b => (b.getAttribute('aria-label') ?? b.textContent) === label)!
  const query = (text: string) => {
    input.value = text
    input.dispatchEvent(new Event('input'))
    button('Search').click()
  }
  return { ctx, form, ac, box, button, input, status, query, run }
}

describe('Search across PDFs', () => {
  it('searches the real text layer, groups repeated hits by page, and exports in document/page order, regardless of selection order', async () => {
    const first = file('same.pdf', 2, await makePdf({ pages: 2, marker: true }))
    const second = file('same.pdf', 3, await makePdf({ pages: 3 }))
    const { ctx, form, ac, box, button, status, query, run } = setup([first, second])
    expect(() => form.read()).toThrow(/Search for text/)
    query('e')
    expect(() => form.read()).toThrow(/finish/)
    await vi.waitFor(() => expect(status.textContent).toContain('5 matching pages'))
    expect(form.el.querySelectorAll('h3')).toHaveLength(2)
    expect(form.el.querySelectorAll('li')).toHaveLength(5)
    expect(form.el.querySelector('li')!.querySelectorAll('mark').length).toBeGreaterThan(1)
    expect(form.read()).toHaveLength(5)
    button('Select none').click()
    expect(() => form.read()).toThrow(/at least one matching page/)
    box(3, 2).click()
    box(2, 1).click()
    box(1, 2).click()
    const [result] = await search.run(ctx, form.read())
    expect(result!.name).toBe('matching-pages.pdf')
    expect(await pageTexts(result!.bytes as Uint8Array)).toEqual([`Page 2 ${LEAK_MARKER}`, 'Page 1', 'Page 3'])
    button('Select all').click()
    box(1, 1).click()
    box(2, 1).click()
    await search.run(ctx, form.read())
    expect(run.mock.calls[1]![1][0]).toEqual([second.bytes])
    expect(run.mock.calls[1]![1][1].items).toEqual([0, 1, 2].map(page => ({ source: 0, page })))
    ac.abort()
  })

  it('treats Enter as Search, keeps one preview, and invalidates results and releases URLs on edits or Clear', async () => {
    const { ac, form, input, button, status, query } = setup([file('one.pdf', 3, await makePdf())])
    input.value = 'pAgE'
    expect(input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }))).toBe(false)
    await vi.waitFor(() => expect(status.textContent).toContain('3 matching pages'))
    button('Preview page 2 of document 1').click()
    await vi.waitFor(() => expect(form.el.querySelector('img')?.alt).toBe('Preview of page 2 of document 1'))
    expect(engine.renderThumbnail.mock.calls[0]![1]).toBe(1)
    button('Preview page 3 of document 1').click()
    await vi.waitFor(() => expect(form.el.querySelector('img')?.alt).toBe('Preview of page 3 of document 1'))
    expect(form.el.querySelectorAll('img')).toHaveLength(1)
    expect(revoke).toHaveBeenCalledOnce()
    input.dispatchEvent(new Event('input'))
    expect(form.el.querySelector('img')).toBeNull()
    expect(revoke).toHaveBeenCalledTimes(2)
    expect(() => form.read()).toThrow(/Search for text/)
    query('Page   1')
    await vi.waitFor(() => expect(form.read()).toEqual([{ page: 0, source: 0 }]))
    button('Preview page 1 of document 1').click()
    await vi.waitFor(() => expect(create).toHaveBeenCalledTimes(3))
    ac.abort()
    expect(revoke).toHaveBeenCalledTimes(3)
  })

  it('maintains selection across bounded result windows, with keyboard toggles that do not submit the form', async () => {
    const { ac, form, box, button, status, query } = setup([file('many.pdf', 21, await makePdf({ pages: 21 }))])
    query('Page')
    await vi.waitFor(() => expect(status.textContent).toContain('21 matching pages'))
    expect(form.el.querySelectorAll('li')).toHaveLength(20)
    button('Select none').click()
    expect(box(3, 1).dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }))).toBe(false)
    button('Next results').click()
    expect(form.el.querySelectorAll('li')).toHaveLength(1)
    expect(box(21, 1).checked).toBe(false)
    box(21, 1).click()
    button('Previous results').click()
    expect(box(3, 1).checked).toBe(true)
    expect(form.read()).toEqual([{ source: 0, page: 2 }, { source: 0, page: 20 }])
    ac.abort()
  })

  it('cancels a pending text stream, closes its document and never publishes stale matches', async () => {
    const { ac, form, query, status, button } = setup([file('busy.pdf', 2)])
    const cancel = vi.fn(), cleanup = vi.fn(), destroy = vi.fn(async () => {})
    const getPage = vi.fn(async () => ({ cleanup, streamTextContent: () => new ReadableStream({ cancel }) }))
    engine.openPdf.mockResolvedValue({ getPage, loadingTask: { destroy } })
    query('Page')
    await vi.waitFor(() => expect(getPage).toHaveBeenCalledOnce())
    button('Stop search').click()
    await vi.waitFor(() => expect(destroy).toHaveBeenCalledOnce())
    expect(cancel).toHaveBeenCalledOnce()
    expect(cleanup).toHaveBeenCalledOnce()
    expect(status.textContent).toBe('Search stopped.')
    expect(() => form.read()).toThrow(/Search for text/)
    ac.abort()
  })

  it('stops a broad search at the result limit, discloses truncation and closes a pending preview when the query changes', async () => {
    const { ac, form, input, query, status, button } = setup([file('large.pdf', MAX_MATCHING_PAGES + 10)])
    const destroy = vi.fn(async () => {})
    let last = 0
    const getPage = async (page: number) => {
      last = page
      return {
        cleanup() {},
        streamTextContent: () => new ReadableStream({
          start(controller) { controller.enqueue({ items: [{ str: 'Hit' }] }); controller.close() },
        }),
      }
    }
    engine.openPdf.mockResolvedValue({ getPage, loadingTask: { destroy } })
    query('Hit')
    await vi.waitFor(() => expect(status.textContent).toContain(`first ${MAX_MATCHING_PAGES} matching pages`))
    expect(form.read()).toHaveLength(MAX_MATCHING_PAGES)
    expect(last).toBeLessThan(MAX_MATCHING_PAGES + 10)
    expect(destroy).toHaveBeenCalledOnce()
    let finish!: (blob: Blob) => void
    engine.renderThumbnail.mockReturnValueOnce(new Promise(resolve => { finish = resolve }))
    button('Preview page 1 of document 1').click()
    await vi.waitFor(() => expect(engine.renderThumbnail).toHaveBeenCalledOnce())
    input.dispatchEvent(new Event('input'))
    await vi.waitFor(() => expect(destroy).toHaveBeenCalledTimes(2))
    finish(new Blob(['late thumbnail']))
    await Promise.resolve()
    expect(create).not.toHaveBeenCalled()
    ac.abort()
  })

  it('matches literal Unicode phrases across lines, renders snippets as text and reports unreadable, oversized and scanned pages', async () => {
    const { ac, form, query, status } = setup([file('<em>test</em>.pdf', 4)])
    const getPage = async (page: number) => {
      if (page === 4) throw new Error(LEAK_MARKER)
      const strings = page === 1 ? ['İ <img src=X> ﬁle', '[a+b]. '.repeat(4) + 'x'.repeat(5000)] : page === 2 ? ['x'.repeat(1_000_001)] : []
      return {
        cleanup() {},
        streamTextContent: () => new ReadableStream({
          start(controller) {
            for (const str of strings) controller.enqueue({ items: [{ str, hasEOL: true }] })
            controller.close()
          },
        }),
      }
    }
    engine.openPdf.mockResolvedValue({ getPage, loadingTask: { destroy: async () => {} } })
    query('file [A+B].')
    await vi.waitFor(() => expect(status.textContent).toContain('1 matching page'))
    expect(status.textContent).toContain('1 page had no selectable text')
    expect(status.textContent).toContain('2 pages were too large or could not be read')
    expect(status.textContent).not.toContain(LEAK_MARKER)
    expect(form.el.querySelector('mark')?.textContent).toBe('file [a+b].')
    expect(form.el.querySelector('.pdf-excerpt')!.textContent!.length).toBeLessThan(130)
    expect(form.el.querySelector('img, em')).toBeNull()
    query('[a+b].')
    await vi.waitFor(() => expect(form.el.textContent).toContain('4 matches'))
    expect(form.el.querySelectorAll('mark')).toHaveLength(3)
    query('   ')
    await vi.waitFor(() => expect(status.textContent).toContain('Enter text'))
    expect(() => form.read()).toThrow(/Search for text/)
    ac.abort()
  })
})
