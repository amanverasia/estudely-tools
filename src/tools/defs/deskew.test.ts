// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { OpsClient } from '../../job/ops-client'
import type { InputFile } from '../../job/task'
import type { ToolCtx } from '../types'
import type { DeskewOptions } from './deskew'
import { processScan, rotateImage, type RgbaImage } from '../../lib/scan-pixels'

// pdf.js rendering and the canvas encoder need a real browser; here
// they are fakes returning known pixels, so the measuring and the choice of
// what to replace are what is tested (the pixel maths is in scan-pixels.test.ts,
// the PDF rebuild in pdf-replace-pages.test.ts).
const m = vi.hoisted(() => ({
  pageCount: 3,
  rendered: [] as number[],
  dpis: [] as number[],
  decodedQueue: [] as RgbaImage[],
  rebuild: vi.fn(),
  destroyed: 0,
}))
vi.mock('../../lib/render', () => ({
  warmRenderer: async () => {},
  openPdf: async () => ({
    numPages: m.pageCount,
    getPage: async () => ({ getViewport: () => ({ width: 810, height: 1200 }) }),
    loadingTask: { destroy: async () => { m.destroyed++ } },
  }),
  renderPagePixels: async (_doc: unknown, index: number, dpi: number) => {
    m.rendered.push(index)
    m.dpis.push(dpi)
    return { pixels: m.decodedQueue.shift(), actualDpi: 300 }
  },
}))
vi.mock('../../lib/scan-image', () => ({
  encodeImage: async (img: RgbaImage, type: string) => new Blob([`${type}:${img.width}x${img.height}`]),
}))


const { default: def, ALREADY_STRAIGHT, HONEST, STRAIGHTENED } = await import('./deskew')

const white = (w: number, h: number): RgbaImage => {
  const data = new Uint8ClampedArray(w * h * 4).fill(255)
  return { width: w, height: h, data }
}
const dark = (im: RgbaImage, x: number, y: number) => { const p = (y * im.width + x) * 4; im.data[p] = 0; im.data[p + 1] = 0; im.data[p + 2] = 0 }
function bars(w: number, h: number): RgbaImage {
  const im = white(w, h)
  for (let y = 20; y < h - 14; y += 20) {
    for (let x = 24; x < w - 34; x += 10) {
      if ((x / 10 | 0) % 3 === 2) continue
      for (let dy = 0; dy < 4; dy++) for (let dx = 0; dx < 7; dx++) dark(im, x + dx, y + dy)
    }
  }
  return im
}

const input = new Uint8Array([1, 2, 3])
const file: InputFile = { id: 'a', name: 'Scan.pdf', size: 3, type: 'application/pdf', bytes: input, pageCount: 3 }
const opts = (over: Partial<DeskewOptions> = {}): DeskewOptions => ({ pages: 'all', reach: 'skewed', look: 'asis', ...over })

function setup(ac = new AbortController()) {
  const notes: string[] = []
  const shown: HTMLElement[] = []
  const ctx: ToolCtx = {
    files: [file], ops: { run: (op: string, args: unknown[]) => {
      if (op === 'processScan') return processScan(...args as Parameters<typeof processScan>)
      expect(op).toBe('rebuildWithPageImages')
      return m.rebuild(...args)
    } } as unknown as OpsClient, signal: ac.signal,
    progress: () => {}, warn: n => { notes.push(n) }, detail: el => { shown.push(el) },
  }
  return { ctx, notes, shown, ac }
}

beforeEach(() => {
  m.pageCount = 3
  m.rendered = []
  m.dpis = []
  m.decodedQueue = []
  m.destroyed = 0
  m.rebuild.mockReset().mockImplementation(async (_bytes: Uint8Array, repls: unknown[]) => new Uint8Array([repls.length]))
})

afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals() })

describe('deskew tool', () => {
  it('form: defaults straighten-only, and honest copy without upload promises', () => {
    const { ctx, ac } = setup()
    const f = def.form(ctx)
    expect(f.read()).toEqual({ pages: 'all', reach: 'skewed', look: 'asis' })
    const text = f.el.textContent!
    expect(text).toContain(HONEST)
    expect(text.toLowerCase()).not.toMatch(/upload|guarantee/)
    ac.abort()
  })

  it('previews selected pages at reduced size, then adjusts even straight pages at full resolution', async () => {
    const { ctx, ac, shown } = setup()
    const painted: number[] = []
    vi.stubGlobal('ImageData', class { constructor(public data: Uint8ClampedArray) {} })
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(function (this: HTMLCanvasElement) {
      const after = this.getAttribute('aria-label') === 'After'
      return { putImageData(image: ImageData) { if (after) painted.push(image.data[0]!) } } as unknown as CanvasRenderingContext2D
    })
    m.decodedQueue = Array.from({ length: 5 }, () => white(80, 60))
    const f = def.form(ctx)
    document.body.append(f.el)
    await vi.waitFor(() => expect(painted).toEqual([255]))
    const pages = f.el.querySelector<HTMLInputElement>('input[type="text"]')!
    pages.value = '3, 2'
    pages.dispatchEvent(new Event('input'))
    await vi.waitFor(() => expect(painted).toHaveLength(2))
    expect(f.el.textContent).toContain('Page 3 of 3')
    const slider = f.el.querySelector<HTMLInputElement>('[aria-label="Brightness"]')!
    slider.value = '-40'
    slider.dispatchEvent(new Event('input'))
    await vi.waitFor(() => expect(painted[2]).toBeLessThan(255))
    expect(m.rendered).toEqual([0, 2])
    ;[...f.el.querySelectorAll('button')].find(b => b.textContent === 'Next page')!.click()
    await vi.waitFor(() => expect(painted).toHaveLength(4))
    expect(f.el.textContent).toContain('Page 2 of 3')
    expect(m.rendered).toEqual([0, 2, 1])
    expect(m.dpis.every(dpi => dpi <= 48)).toBe(true)
    expect(f.el.querySelectorAll('[role=option]')).toHaveLength(3)
    expect(f.read()).toEqual(opts({ pages: '3, 2', brightness: -40 }))
    expect(f.el.querySelectorAll('[role=option]')).toHaveLength(0)
    m.rebuild.mockImplementationOnce(async () => {
      // Three live scan previews, the thumbnail grid and the export copy.
      expect(m.destroyed).toBe(5)
      return new Uint8Array([2])
    })
    await def.run(ctx, f.read())
    expect(m.dpis.slice(3)).toEqual([300, 300])
    expect(m.rebuild.mock.calls[0]![1].map((r: { index: number }) => r.index)).toEqual([2, 1])
    expect(shown[0]!.textContent).toContain('already straight; finish applied')
    pages.value = ''
    pages.dispatchEvent(new Event('input'))
    expect(f.el.querySelector('canvas')!.width).toBe(0)
    expect(() => f.read()).toThrow()
    ac.abort()
  })

  it('a straight page with “straighten only” is kept exactly as it was', async () => {
    m.decodedQueue = [bars(300, 220)]
    const { ctx, notes, shown } = setup()
    const [o] = await def.run(ctx, opts({ pages: '1' }))
    expect(m.rebuild).not.toHaveBeenCalled()
    expect(o!.name).toBe('Scan.pdf')
    expect(o!.bytes).toEqual(input)
    expect(notes).toEqual([ALREADY_STRAIGHT])
    expect(shown).toHaveLength(0)
    expect(m.destroyed).toBe(1)
  })

  it('a crooked page is straightened, replaced, and reported by angle', async () => {
    m.pageCount = 1
    m.decodedQueue = [rotateImage(bars(300, 220), 3)]
    const { ctx, notes, shown } = setup()
    const [o] = await def.run(ctx, opts({ pages: '1' }))
    expect(m.rebuild).toHaveBeenCalledTimes(1)
    const repls = m.rebuild.mock.calls[0]![1] as { index: number; dpi: number; type: string }[]
    expect(repls).toHaveLength(1)
    expect(repls[0]!.index).toBe(0)
    expect(repls[0]!.dpi).toBe(300)
    expect(repls[0]!.type).toBe('image/jpeg')
    expect(o!.name).toBe('Scan-deskewed.pdf')
    expect(o!.bytes).toEqual(new Uint8Array([1]))
    expect(notes).toEqual([STRAIGHTENED([1])])
    expect(shown[0]!.querySelector('summary')!.textContent).toContain('page by page')
    expect(shown[0]!.textContent).toContain('Page 1: straightened by 3°.')
  })

  it('only the chosen pages are rendered', async () => {
    m.decodedQueue = [rotateImage(bars(300, 220), -2)]
    const { ctx } = setup()
    await def.run(ctx, opts({ pages: '2' }))
    expect(m.rendered).toEqual([1])
    const repls = m.rebuild.mock.calls[0]![1] as { index: number }[]
    expect(repls[0]!.index).toBe(1)
  })

  it('a greyscale finish replaces even a straight page', async () => {
    m.pageCount = 1
    m.decodedQueue = [bars(300, 220)]
    const { ctx, notes, shown } = setup()
    await def.run(ctx, opts({ pages: '1', look: 'grey' }))
    expect(m.rebuild).toHaveBeenCalledTimes(1)
    expect(notes).toEqual([]) // nothing was turned
    expect(shown[0]!.textContent).toContain('already straight; finish applied')
  })

  it('black-and-white finish encodes as PNG', async () => {
    m.pageCount = 1
    m.decodedQueue = [rotateImage(bars(300, 220), 2)]
    const { ctx } = setup()
    await def.run(ctx, opts({ pages: '1', look: 'bw' }))
    const repls = m.rebuild.mock.calls[0]![1] as { type: string }[]
    expect(repls[0]!.type).toBe('image/png')
  })

  it('“in any direction” also straightens a sideways page', async () => {
    m.pageCount = 1
    m.decodedQueue = [rotateImage(bars(300, 220), 90)]
    const { ctx, shown } = setup()
    await def.run(ctx, opts({ pages: '1', reach: 'any' }))
    expect(m.rebuild).toHaveBeenCalledTimes(1)
    expect(shown[0]!.textContent).toContain('straightened by 90°')
  })

  it('Cancel stops before anything is rebuilt', async () => {
    const ac = new AbortController(); ac.abort()
    const { ctx } = setup(ac)
    await expect(def.run(ctx, opts())).rejects.toMatchObject({ name: 'CancelledError' })
    expect(m.rebuild).not.toHaveBeenCalled()
  })

  it('rejects a bad page list in the form', () => {
    const { ctx, ac } = setup()
    const f = def.form(ctx)
    const input = f.el.querySelector<HTMLInputElement>('input[type="text"]')!
    input.value = '9'
    expect(() => f.read()).toThrow()
    ac.abort()
  })
})
