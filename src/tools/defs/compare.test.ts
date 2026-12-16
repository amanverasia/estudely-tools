// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { OpsClient } from '../../job/ops-client'
import type { InputFile } from '../../job/task'
import type { ToolCtx } from '../types'
import def from './compare'

const openPdf = vi.hoisted(() => vi.fn())
vi.mock('../../lib/render', () => ({ openPdf, warmRenderer: async () => {} }))

const files: InputFile[] = ['first', 'second'].map(id => ({
  id, name: `${id}.pdf`, size: 1, type: 'application/pdf', bytes: new Uint8Array([1]),
}))
function setup() {
  const ac = new AbortController()
  const warn = vi.fn(), detail = vi.fn(), progress = vi.fn()
  const ctx: ToolCtx = { files, signal: ac.signal, ops: {} as OpsClient, warn, detail, progress }
  const summary = () => detail.mock.calls[0]![0] as HTMLElement
  return { ac, ctx, summary, warn, progress }
}

interface Page { text?: string; width?: number; height?: number; shade?: number }
const shades = new WeakMap<HTMLCanvasElement, number>()
function pdf(pages: Page[]) {
  const cleanup = vi.fn(), destroy = vi.fn(async () => {}), rendered: HTMLCanvasElement[] = []
  const getTextContent = vi.fn(async (p: Page) => ({ items: p.text ? [{ str: p.text, hasEOL: true }] : [] }))
  const getPage = vi.fn(async (n: number) => {
    const p = pages[n - 1]!
    return {
      getViewport: ({ scale }: { scale: number }) => ({ width: (p.width ?? 2) * scale, height: (p.height ?? 2) * scale }),
      render: ({ canvas }: { canvas: HTMLCanvasElement }) => {
        rendered.push(canvas)
        shades.set(canvas, p.shade ?? 255)
        return { promise: Promise.resolve(), cancel: vi.fn() }
      },
      getTextContent: () => getTextContent(p), cleanup,
    }
  })
  openPdf.mockResolvedValueOnce({ numPages: pages.length, getPage, loadingTask: { destroy } })
  return { cleanup, destroy, getPage, getTextContent, rendered }
}

// Real comparison maths; a tiny raster provider in place of the browser's PDF renderer.
function canvases() {
  const sizes: number[][] = []
  const encoded: HTMLCanvasElement[] = []
  const close = vi.fn()
  vi.stubGlobal('createImageBitmap', async () => ({ width: 2, height: 2, close }))
  vi.stubGlobal('ImageData', class { constructor(public data: Uint8ClampedArray) {} })
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(function (this: HTMLCanvasElement) {
    const c = this
    return {
      fillRect() {}, putImageData() {}, drawImage() {},
      getImageData() {
        sizes.push([c.width, c.height])
        if (c.width > 2048 || c.height > 2048) throw new Error('oversized canvas')
        return { data: new Uint8ClampedArray(c.width * c.height * 4).fill(shades.get(c)!) }
      },
    } as unknown as CanvasRenderingContext2D
  })
  vi.spyOn(HTMLCanvasElement.prototype, 'toBlob').mockImplementation(function (this: HTMLCanvasElement, cb) {
    encoded.push(this)
    cb(new Blob(['image'], { type: 'image/png' }))
  })
  return { sizes, encoded, close }
}

afterEach(() => {
  openPdf.mockReset()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

describe('Compare PDFs', () => {
  it('requires exactly two files and disables visual sensitivity for text only', ({ onTestFinished }) => {
    const signal = new AbortController().signal
    const form = def.form({ files, signal })
    document.body.append(form.el)
    onTestFinished(() => form.el.remove())
    expect(form.read()).toEqual({ mode: 'both', threshold: 24 })
    form.el.querySelector<HTMLInputElement>('input[value="text"]')!.click()
    expect(form.el.querySelector<HTMLInputElement>('input[value="standard"]')!.matches(':disabled')).toBe(true)
    expect(() => def.form({ files: [...files, files[0]!], signal }).read()).toThrow(/two PDFs/)
  })

  it('does not report empty text layers as identical documents', async () => {
    const { ctx, summary, warn } = setup()
    const a = pdf([{}]), b = pdf([{}])
    const [report] = await def.run(ctx, { mode: 'text', threshold: 24 })
    const text = await (report!.bytes as Blob).text()
    expect(text).not.toMatch(/No differences found/)
    expect(text).toMatch(/no (extractable )?text/i)
    expect(summary().textContent).toMatch(/not compared|no (extractable )?text/i)
    expect(warn).toHaveBeenCalled()
    for (const doc of [a, b]) {
      expect(doc.cleanup).toHaveBeenCalledOnce()
      expect(doc.destroy).toHaveBeenCalledOnce()
      expect(doc.rendered).toHaveLength(0)
    }
  })

  it('shows changes beyond the first page as text, without parsing markup or putting it in status messages', async () => {
    const { ctx, summary, warn, progress } = setup()
    pdf([{ text: 'First' }, { text: 'Second' }])
    pdf([{ text: 'New first' }, { text: '<img src=ESDY-LEAK-7f3a9c>' }, {}])
    const [report] = await def.run(ctx, { mode: 'text', threshold: 24 })
    const text = await (report!.bytes as Blob).text()
    expect(text).toContain('Page 3: added')
    expect(text).toContain('- Second')
    expect(text).toContain('+ <img src=ESDY-LEAK-7f3a9c>')
    const view = summary()
    expect(view.textContent).toContain('New first')
    ;[...view.querySelectorAll('button')].find(b => b.textContent === 'Next change')!.click()
    expect(view.textContent).toContain('Second')
    expect(view.textContent).toContain('<img src=ESDY-LEAK-7f3a9c>')
    expect(view.querySelector('img')).toBeNull()
    expect(JSON.stringify([warn.mock.calls, progress.mock.calls])).not.toContain('ESDY-LEAK')
  })

  it('uses one bounded scale for both pages and their overlay, and frees the render and encoding canvases', async () => {
    const { sizes, encoded, close } = canvases()
    const { ctx, summary, warn } = setup()
    const a = pdf([{ width: 2_048_000, height: 2000, text: 'old' }])
    const b = pdf([{ width: 1_024_000, height: 2000, text: 'new' }])
    const out = await def.run(ctx, { mode: 'both', threshold: 24 })
    expect(sizes).toEqual([[2048, 2], [1024, 2]])
    expect(out.map(o => o.name)).toEqual(['first-compare-report.txt', 'first-diff-page-1.png'])
    const report = await (out[0]!.bytes as Blob).text()
    expect(report).toMatch(/50\.00% of pixels differ/)
    expect(report).toMatch(/size/i)
    expect(report).toMatch(/lower resolution/i)
    expect(warn).toHaveBeenCalled()
    expect(summary().querySelector('canvas[role="img"]')?.getAttribute('aria-label')).toMatch(/page 1/i)
    expect(close).toHaveBeenCalledOnce()
    for (const doc of [a, b]) {
      expect(doc.getPage).toHaveBeenCalledOnce()
      expect(doc.cleanup).toHaveBeenCalledOnce()
      expect(doc.destroy).toHaveBeenCalledOnce()
    }
    for (const canvas of [...a.rendered, ...b.rendered, ...encoded]) expect([canvas.width, canvas.height]).toEqual([0, 0])
  })

  it('counts only page pixels when comparing portrait and landscape, and detects subpixel changes in physical size', async () => {
    canvases()
    const { ctx } = setup()
    pdf([{ width: 2, height: 1 }, { width: 2.2 }])
    pdf([{ width: 1, height: 2 }, { width: 2.4 }])
    const [report] = await def.run(ctx, { mode: 'visual', threshold: 24 })
    const text = await (report!.bytes as Blob).text()
    expect(text).toContain('66.67% of pixels differ')
    expect(text).toMatch(/Page 2: .*size/i)
  })

  it.each(['visual', 'both'] as const)('discloses the visual limit and exact scope of a %s run in the report and preview', async mode => {
    canvases()
    const { ctx, summary, warn } = setup()
    const pages = Array.from({ length: 201 }, () => ({ text: 'same' }))
    const a = pdf(pages)
    pdf([...pages.slice(0, 200), { text: 'revised' }])
    const [report] = await def.run(ctx, { mode, threshold: 24 })
    const text = await (report!.bytes as Blob).text()
    expect(a.rendered).toHaveLength(200)
    expect(a.getTextContent).toHaveBeenCalledTimes(mode === 'both' ? 201 : 0)
    expect(a.cleanup).toHaveBeenCalledTimes(mode === 'both' ? 201 : 200)
    for (const message of [text, summary().textContent!, warn.mock.calls.flat().join(' ')]) {
      expect(message).not.toContain('No differences found')
      expect(message).toContain('201')
      expect(message).toMatch(mode === 'both' ? /text only/i : /not compared/i)
    }
    if (mode === 'both') expect(text).toContain('+ revised')
  })

  it('still reports pixel changes after reaching the picture limit and ignores changes below the threshold', async () => {
    canvases()
    const { ctx, warn } = setup()
    pdf(Array.from({ length: 52 }, () => ({ shade: 255 })))
    pdf([{ shade: 240 }, ...Array.from({ length: 51 }, () => ({ shade: 0 }))])
    const [report, ...pictures] = await def.run(ctx, { mode: 'visual', threshold: 24 })
    expect(pictures).toHaveLength(50)
    expect(pictures[0]!.name).toBe('first-diff-page-2.png')
    const text = await (report!.bytes as Blob).text()
    expect(text).not.toContain('Page 1:')
    expect(text).toMatch(/Page 52: 100\.00% of pixels differ; no PNG available/)
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('Missing difference pictures: 1'))
  })

  it('releases the first page and both documents when the second page cannot be read', async () => {
    const { ctx } = setup()
    const a = pdf([{}]), b = pdf([{}])
    b.getPage.mockRejectedValueOnce(new Error('read failed'))
    a.destroy.mockRejectedValueOnce(new Error('cleanup failed'))
    await expect(def.run(ctx, { mode: 'text', threshold: 24 })).rejects.toThrow('read failed')
    expect(a.cleanup).toHaveBeenCalledOnce()
    expect(a.destroy).toHaveBeenCalledOnce()
    expect(b.destroy).toHaveBeenCalledOnce()
    expect(ctx.detail).not.toHaveBeenCalled()
  })

  it('cleans up after cancellation during a render and does not publish a result', async () => {
    canvases()
    const { ac, ctx } = setup()
    const a = pdf([{}]), b = pdf([{}])
    const cancel = vi.fn()
    const page = await a.getPage(1)
    page.render = ({ canvas }) => {
      a.rendered.push(canvas)
      return { promise: Promise.resolve().then(() => ac.abort()), cancel }
    }
    a.getPage.mockResolvedValueOnce(page)
    await expect(def.run(ctx, { mode: 'visual', threshold: 24 })).rejects.toMatchObject({ name: 'CancelledError' })
    expect(cancel).toHaveBeenCalledOnce()
    expect(a.rendered[0]!.width).toBe(0)
    for (const doc of [a, b]) {
      expect(doc.cleanup).toHaveBeenCalledOnce()
      expect(doc.destroy).toHaveBeenCalledOnce()
    }
    expect(ctx.detail).not.toHaveBeenCalled()
  })
})

describe('Compare page alignment', () => {
  it('reports a text insertion and shows both page numbers without cascading differences', async () => {
    const { ctx, summary } = setup()
    const a = pdf([{ text: 'Introduction' }, { text: 'Methods' }, { text: 'Results' }])
    const b = pdf([{ text: 'Introduction' }, { text: 'New' }, { text: 'Methods' }, { text: 'Results' }])
    const [report] = await def.run(ctx, { mode: 'text', threshold: 24 })
    const text = await (report!.bytes as Blob).text()
    expect(text).toContain('Revised page 2: added')
    expect(text).toContain('Original page 2 → Revised page 3')
    expect(text).not.toContain('text changed')
    expect(summary().querySelector('h4')!.textContent).toContain('Revised page 2: added')
    expect(summary().querySelector('details')!.textContent).toContain('Original page 3 → Revised page 4')
    expect([...a.rendered, ...b.rendered]).toHaveLength(0)
  })

  it.each(['both', 'visual'] as const)('aligns scans around a deletion in %s mode', async mode => {
    canvases()
    const { ctx, summary } = setup()
    const a = pdf([{ shade: 10 }, { shade: 100 }, { shade: 200 }])
    const b = pdf([{ shade: 10 }, { shade: 200 }])
    const [report, ...maps] = await def.run(ctx, { mode, threshold: 24 })
    expect(maps).toHaveLength(0)
    const text = await (report!.bytes as Blob).text()
    expect(text).toContain('Original page 2: removed')
    expect(text).toContain('Original page 3 → Revised page 2')
    expect(summary().textContent).toContain('Pages compared: 2 of 2')
    if (mode === 'visual') {
      expect(a.getTextContent).not.toHaveBeenCalled()
      expect(b.getTextContent).not.toHaveBeenCalled()
    }
    for (const canvas of [...a.rendered, ...b.rendered]) expect(canvas.width).toBe(0)
  })

  it('measures shifted pages again and labels their text changes and map with both numbers', async () => {
    canvases()
    const { ctx, summary } = setup()
    const chapter = 'Why a typesetter uses movable type and how it works'
    pdf([{ text: chapter, shade: 105 }, { text: 'End', shade: 200 }])
    pdf([{ text: 'Title', shade: 5 }, { text: `${chapter}.`, shade: 135 }, { text: 'End', shade: 200 }])
    const [report, map] = await def.run(ctx, { mode: 'both', threshold: 24 })
    expect(map!.name).toEqual('first-diff-page-1-to-2.png')
    const text = await (report!.bytes as Blob).text()
    expect(text).toContain(`+ ${chapter}.`)
    expect(text).toContain('100.00% of pixels differ')
    const view = summary()
    ;[...view.querySelectorAll('button')].find(b => b.textContent === 'Next change')!.click()
    expect(view.querySelector('h4')!.textContent).toContain('Original page 1 → Revised page 2')
    expect(view.querySelector('canvas')!.getAttribute('aria-label')).toContain('Original page 1 → Revised page 2')
  })

  it('lets the person force page-number pairing', async () => {
    const { ctx } = setup()
    const form = def.form(ctx)
    document.body.append(form.el)
    form.el.querySelector<HTMLInputElement>('input[value="number"]')!.click()
    form.el.querySelector<HTMLInputElement>('input[value="text"]')!.click()
    pdf([{ text: 'A' }, { text: 'B' }])
    pdf([{ text: 'A' }, { text: 'Inserted' }, { text: 'B' }])
    const [report] = await def.run(ctx, form.read())
    const text = await (report!.bytes as Blob).text()
    expect(text).toContain('By page number')
    expect(text).toContain('Page 3: added')
    expect(text).toContain('+ Inserted')
  })

  it('discloses the fallback and summarises a long run of extra pages without opening them', async () => {
    const { ctx, summary } = setup()
    pdf([{ text: 'First' }])
    const later = [{ text: 'First' }]
    later.length = 10_000
    const revised = pdf(later)
    const [report] = await def.run(ctx, { mode: 'text', threshold: 24 })
    const text = await (report!.bytes as Blob).text()
    expect(text).toContain('Pages were paired by number instead')
    expect(text).toContain('Revised pages 2–10000 were added')
    expect(text.length).toBeLessThan(1000)
    expect(summary().textContent).toContain('9999 pages differ')
    expect(revised.getPage).toHaveBeenCalledOnce()
  })

  it('releases the picture even when cancellation interrupts a stalled PNG encoder', async () => {
    canvases()
    const { ac, ctx } = setup()
    const encoding: HTMLCanvasElement[] = []
    vi.mocked(HTMLCanvasElement.prototype.toBlob).mockImplementation(function (this: HTMLCanvasElement) {
      encoding.push(this)
    })
    pdf([{ shade: 0 }])
    pdf([{ shade: 200 }])
    const run = def.run(ctx, { mode: 'visual', threshold: 24 })
    await vi.waitFor(() => expect(encoding).toHaveLength(1))
    ac.abort()
    await expect(run).rejects.toMatchObject({ name: 'CancelledError' })
    expect(encoding[0]!.width).toBe(0)
    expect(ctx.detail).not.toHaveBeenCalled()
  })

  it('stops waiting for a stalled text layer during matching and frees both documents', async () => {
    const { ac, ctx } = setup()
    const a = pdf([{}, {}]), b = pdf([{}])
    a.getTextContent.mockImplementationOnce(() => new Promise<never>(() => {}))
    const run = def.run(ctx, { mode: 'text', threshold: 24 })
    await vi.waitFor(() => expect(a.getTextContent).toHaveBeenCalled())
    ac.abort()
    await expect(run).rejects.toMatchObject({ name: 'CancelledError' })
    expect(a.cleanup).toHaveBeenCalledOnce()
    expect(a.destroy).toHaveBeenCalledOnce()
    expect(b.destroy).toHaveBeenCalledOnce()
    expect(ctx.detail).not.toHaveBeenCalled()
  })
})
