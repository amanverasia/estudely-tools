// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { OpsClient } from '../../job/ops-client'
import type { ToolCtx } from '../types'
import def from './duplicates'

const openPdf = vi.hoisted(() => vi.fn())
vi.mock('../../lib/render', () => ({ openPdf, warmRenderer: async () => {} }))

function setup(count: number) {
  const ac = new AbortController()
  const file = { id: '1', name: 'pages.pdf', size: 1, type: 'application/pdf', bytes: new Uint8Array([1]), pageCount: count }
  const run = vi.fn(async () => new Uint8Array([9]))
  const ctx: ToolCtx = {
    files: [file], ops: { run } as unknown as OpsClient, signal: ac.signal, warn: vi.fn(), progress: vi.fn(),
  }
  const form = def.form(ctx)
  const { el } = form
  document.body.append(el)
  const button = (label: string) => [...el.querySelectorAll('button')].find(b => b.textContent === label)!
  const checkbox = (n: number) => [...el.querySelectorAll('label')].find(l => l.textContent === `Remove page ${n}`)?.querySelector('input')
  const previews = () => [...el.querySelectorAll('canvas[role="img"]')].map(c => c.getAttribute('aria-label'))
  return { form, ctx, run, file, ac, button, checkbox, previews, el }
}

function pdf(shades: number[], width = 12, height = 12) {
  const cancel = vi.fn(), cleanup = vi.fn(), destroy = vi.fn(async () => {})
  const painted: HTMLCanvasElement[] = []
  const sizes: number[][] = []
  const pixels = new WeakMap<HTMLCanvasElement, number>()
  let block = false
  const getPage = vi.fn(async (number: number) => ({
    getViewport: ({ scale }: { scale: number }) => ({ width: width * scale, height: height * scale }),
    render: ({ canvas }: { canvas: HTMLCanvasElement }) => {
      painted.push(canvas)
      sizes.push([canvas.width, canvas.height])
      pixels.set(canvas, shades[number - 1]!)
      return { promise: block ? new Promise<never>(() => {}) : Promise.resolve(), cancel }
    },
    cleanup,
  }))
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(function (this: HTMLCanvasElement) {
    return {
      getImageData: () => ({ data: new Uint8ClampedArray(this.width * this.height * 4).fill(pixels.get(this)!) }),
    } as unknown as CanvasRenderingContext2D
  })
  const doc = { numPages: shades.length, getPage, loadingTask: { destroy } }
  openPdf.mockResolvedValueOnce(doc)
  return { doc, painted, sizes, cleanup, destroy, cancel, stall: (value: boolean) => { block = value } }
}

afterEach(() => {
  openPdf.mockReset()
  vi.restoreAllMocks()
})

describe('Duplicate pages', () => {
  it('shows exact and near matches side by side, selects nothing by default and keeps unselected originals in order', async () => {
    const doc = pdf([12, 105, 12, 19, 228, 105])
    const { form, ctx, run, file, ac, button, checkbox, previews, el } = setup(6)
    expect(() => form.read()).toThrow(/wait/i)
    await vi.waitFor(() => expect(previews()).toEqual(['Page 1', 'Page 3']))
    expect(el.textContent).toContain('Exact rendered matches: 2. Possible near duplicates: 1.')
    expect(checkbox(1)).toBeUndefined()
    expect(checkbox(5)).toBeUndefined()
    expect(el.querySelector('input:checked')).toBeNull()
    expect(() => form.read()).toThrow(/select at least one/i)
    button('Select exact matches').click()
    expect(form.read().indices).toEqual([2, 5])
    expect(checkbox(4)!.checked).toBe(false)
    button('Clear selection').click()
    expect(el.querySelector('input:checked')).toBeNull()
    button('Review pages 1 and 4').click()
    await vi.waitFor(() => expect(previews()).toEqual(['Page 1', 'Page 4']))
    checkbox(4)!.click()
    checkbox(3)!.click()
    const [out] = await def.run(ctx, form.read())
    expect(run).toHaveBeenCalledExactlyOnceWith('selectPages', [file.bytes, [0, 1, 4, 5]], ctx.signal)
    expect(out).toMatchObject({ name: 'pages-deduplicated.pdf', type: 'application/pdf', bytes: new Uint8Array([9]) })
    expect(ctx.warn).toHaveBeenCalledWith(expect.stringContaining('Removed pages 3-4'))
    await vi.waitFor(() => expect(previews()).toEqual(['Page 1', 'Page 3']))
    ac.abort()
    expect(doc.destroy).toHaveBeenCalledOnce()
    for (const canvas of doc.painted) expect([canvas.width, canvas.height]).toEqual([0, 0])
  })

  it('never removes all pages, even when the entire file is one repeated page', async () => {
    const doc = pdf([80, 80, 80], 2_048_000, 2000)
    const { form, ctx, button, previews, ac, run, file } = setup(3)
    await vi.waitFor(() => expect(previews()).toEqual(['Page 1', 'Page 2']))
    for (const size of doc.sizes) expect(size).toEqual([1024, 1])
    await expect(def.run(ctx, { indices: [0, 1, 2] })).rejects.toThrow(/keep at least one/i)
    await expect(def.run(ctx, { indices: [] })).rejects.toThrow(/select at least one/i)
    expect(run).not.toHaveBeenCalled()
    button('Select exact matches').click()
    await def.run(ctx, form.read())
    expect(run).toHaveBeenCalledWith('selectPages', [file.bytes, [0]], ctx.signal)
    ac.abort()
  })

  it('verifies pixels again before labelling an exact match', async () => {
    const shades = [42, 42]
    const doc = pdf(shades)
    const get = doc.doc.getPage.getMockImplementation()!
    doc.doc.getPage.mockImplementation(async number => {
      if (number === 2) shades[0] = 99
      return get(number)
    })
    const { form, el, checkbox, ac } = setup(2)
    await vi.waitFor(() => expect(el.textContent).toMatch(/no duplicate pages/i))
    expect(checkbox(2)).toBeUndefined()
    expect(() => form.read()).toThrow(/no duplicate pages/i)
    expect(doc.destroy).toHaveBeenCalledOnce()
    ac.abort()
  })

  it('cancels a pending scan without waiting for its render, and can check again', async () => {
    const doc = pdf([10, 10])
    doc.stall(true)
    const { button, previews, el, ac } = setup(2)
    await vi.waitFor(() => expect(doc.painted).toHaveLength(1))
    button('Stop checking').click()
    await vi.waitFor(() => expect(el.textContent).toContain('Duplicate check stopped.'))
    expect(doc.cancel).toHaveBeenCalledOnce()
    expect(doc.destroy).toHaveBeenCalledOnce()
    expect(doc.cleanup).toHaveBeenCalledOnce()
    expect(doc.painted[0]!.width).toBe(0)
    expect(el.querySelector('input')).toBeNull()
    doc.stall(false)
    openPdf.mockResolvedValueOnce(doc.doc)
    button('Check again').click()
    await vi.waitFor(() => expect(previews()).toEqual(['Page 1', 'Page 2']))
    ac.abort()
    expect(doc.destroy).toHaveBeenCalledTimes(2)
  })

  it('cancels superseded previews and releases them on Clear', async () => {
    const doc = pdf([20, 20, 120, 120])
    const { button, previews, ac } = setup(4)
    await vi.waitFor(() => expect(previews()).toEqual(['Page 1', 'Page 2']))
    doc.stall(true)
    const renders = doc.painted.length
    button('Review pages 3 and 4').click()
    await vi.waitFor(() => expect(doc.painted).toHaveLength(renders + 1))
    doc.stall(false)
    button('Review pages 1 and 2').click()
    await vi.waitFor(() => expect(previews()).toEqual(['Page 1', 'Page 2']))
    expect(doc.cancel).toHaveBeenCalledOnce()
    ac.abort()
    expect(previews()).toEqual([])
    for (const canvas of doc.painted) expect(canvas.height).toBe(0)
  })

  it('does not start a partial check on a single page or an oversized PDF', () => {
    expect(() => setup(1).form.read()).toThrow(/at least two pages/i)
    expect(() => setup(201).form.read()).toThrow(/limited to 200 pages/i)
    expect(openPdf).not.toHaveBeenCalled()
  })
})
