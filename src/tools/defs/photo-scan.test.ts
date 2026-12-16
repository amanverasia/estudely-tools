// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { MAX_IMAGES } from '../../lib/image-names'
import type { OpsClient } from '../../job/ops-client'
import type { InputFile } from '../../job/task'
import type { OpName } from '../../worker/protocol'
import type { ToolCtx } from '../types'
import type { PhotoScanOptions } from './photo-scan'
import { processScan, type RgbaImage } from '../../lib/scan-pixels'

// The canvas decode/encode needs a real browser; the fake decode returns
// known scenes by the photo's first byte, so detection, warping choices and
// the finish are what is tested here (pixel maths: scan-pixels.test.ts).
const m = vi.hoisted(() => ({
  fullByByte: new Map<number, RgbaImage>(),
  decodeCalls: [] as (number | undefined)[],
  encoded: [] as { width: number; height: number; type: string; first: number }[],
  failDecode: false,
}))
vi.mock('../../lib/scan-image', () => ({
  decodeImage: async (blob: Blob, maxDim?: number) => {
    m.decodeCalls.push(maxDim)
    if (m.failDecode) throw new Error('decode')
    const byte = new Uint8Array(await blob.arrayBuffer())[0]!
    const scene = m.fullByByte.get(byte)
    if (!scene) throw new Error('no scene')
    return scene
  },
  encodeImage: async (img: RgbaImage, type: string) => {
    m.encoded.push({ width: img.width, height: img.height, type, first: img.data[0]! })
    return new Blob(['x'])
  },
}))

const { default: def, HONEST, NO_EDGE } = await import('./photo-scan')

function scene(w: number, h: number, paper: boolean): RgbaImage {
  const data = new Uint8ClampedArray(w * h * 4)
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const p = (y * w + x) * 4
    const inPaper = paper && x >= 30 && x < 170 && y >= 40 && y < 160
    const v = inPaper ? 235 : 70
    data[p] = v; data[p + 1] = v; data[p + 2] = v; data[p + 3] = 255
    if (inPaper && y % 24 === 10 && x > 50 && x < 150) { data[p] = 30; data[p + 1] = 30; data[p + 2] = 30 }
  }
  return { width: w, height: h, data }
}
const colourPhoto = (): RgbaImage => {
  const im = scene(120, 90, false)
  for (let p = 0; p < im.data.length; p += 4) { im.data[p] = 200; im.data[p + 1] = 140; im.data[p + 2] = 80 }
  return im
}

const photo = (name: string, byte: number): InputFile =>
  ({ id: name, name, size: 1, type: 'image/jpeg', bytes: new Uint8Array([byte]) })
const opts = (over: Partial<PhotoScanOptions> = {}): PhotoScanOptions =>
  ({ perspective: 'auto', look: 'grey', cleanup: 'auto', pageSize: 'fit', ...over })

function setup(files: InputFile[], ac = new AbortController()) {
  const calls: { op: OpName; args: unknown[] }[] = []
  const ops = { run: async (op: OpName, args: unknown[]) => {
    if (op === 'processScan') return processScan(...args as Parameters<typeof processScan>)
    calls.push({ op, args })
    return new Uint8Array([5])
  } } as unknown as OpsClient
  const notes: string[] = []
  const ctx: ToolCtx = { files, ops, signal: ac.signal, progress: () => {}, warn: n => { notes.push(n) } }
  return { ctx, calls, notes, ac }
}

beforeEach(() => {
  m.fullByByte = new Map([[1, scene(200, 200, true)], [2, colourPhoto()]])
  m.decodeCalls = []
  m.encoded = []
  m.failDecode = false
})

afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals() })

function previews(ctx: ToolCtx) {
  const paints: number[] = []
  vi.stubGlobal('ImageData', class { constructor(public data: Uint8ClampedArray) {} })
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(function (this: HTMLCanvasElement) {
    const after = this.getAttribute('aria-label') === 'After'
    return { putImageData(image: ImageData) { if (after) paints.push(image.data[0]!) } } as unknown as CanvasRenderingContext2D
  })
  const f = def.form(ctx)
  document.body.append(f.el)
  const button = (label: string) => [...f.el.querySelectorAll('button')].find(b => b.textContent === label)!
  const slider = (label: string, value: number) => {
    const input = f.el.querySelector<HTMLInputElement>(`[aria-label="${label}"]`)!
    input.value = String(value)
    input.dispatchEvent(new Event('input', { bubbles: true }))
  }
  return { f, button, slider, paints }
}

describe('photo-scan tool', () => {
  it('form: greyscale auto-detect by default, with honest copy', () => {
    const { ctx, ac } = setup([photo('a.jpg', 1)])
    const f = def.form(ctx)
    expect(f.read()).toEqual({ perspective: 'auto', look: 'grey', cleanup: 'auto', pageSize: 'fit' })
    const text = f.el.textContent!
    expect(text).toContain(HONEST)
    expect(text.toLowerCase()).not.toMatch(/upload|guarantee/)
    ac.abort()
  })

  it('edits each outline by keyboard and touch, follows file identity and uses it at Run', async () => {
    const a = { ...photo('same.jpg', 2), id: 'a' }, b = { ...photo('same.jpg', 1), id: 'b' }
    const { ctx, ac, notes } = setup([a, b])
    const { f, button } = previews(ctx)
    await vi.waitFor(() => expect(f.el.textContent).toContain('No clear edge'))
    button('Adjust corners').click()
    const layer = f.el.querySelector<SVGSVGElement>('.scan-overlay > svg')!
    const corner = layer.querySelector<SVGGElement>('[aria-label="Top left corner"]')!
    expect(layer.querySelectorAll('[role="button"]')).toHaveLength(4)
    corner.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', shiftKey: true }))
    expect(f.read().corners?.a?.[0]).toEqual({ x: 0.05, y: 0 })
    vi.spyOn(layer, 'getBoundingClientRect').mockReturnValue({ width: 200, height: 100, left: 10, top: 20 } as DOMRect)
    const touch = (type: string, x: number, y: number) =>
      corner.dispatchEvent(new PointerEvent(type, { bubbles: true, pointerType: 'touch', pointerId: 2, clientX: x, clientY: y }))
    touch('pointerdown', 20, 20)
    touch('pointermove', 60, 45)
    touch('pointerup', 60, 45)
    expect(f.read().corners?.a?.[0]).toEqual({ x: 0.25, y: 0.25 })
    layer.dispatchEvent(new MouseEvent('click', { clientX: 180, clientY: 105 })) // folded outline
    expect(f.read().corners?.a?.[0]).toEqual({ x: 0.25, y: 0.25 })
    layer.dispatchEvent(new MouseEvent('click', { clientX: 70, clientY: 40 }))
    expect(f.read().corners?.a?.[0]).toEqual({ x: 0.3, y: 0.2 })
    button('Next photo').click()
    await vi.waitFor(() => expect(f.el.textContent).toContain('Document edges found'))
    button('Adjust corners').click()
    expect(f.read().corners?.b?.[0]?.x).toBeCloseTo(0.15, 1)
    expect(f.updateFiles!([b, a])).toBe(true)
    expect(f.el.textContent).toContain('Photo 1 of 2')
    await vi.waitFor(() => expect(button('Reset corners').disabled).toBe(false))
    button('Reset corners').click()
    expect(Object.keys(f.read().corners!)).toEqual(['a'])
    await def.run({ ...ctx, files: [b, a] }, f.read())
    expect(notes).toEqual([])
    expect(m.encoded[0]!.width).toBeGreaterThan(120)
    expect(m.encoded[1]!.width).toBeLessThan(120)
    f.updateFiles!([b, a, photo('new.jpg', 2)])
    expect(f.el.textContent).toContain('Photo 3 of 3')
    expect(f.read().corners?.a?.[0]?.x).toBe(0.3)
    f.updateFiles!([b])
    expect(f.read().corners).toBeUndefined()
    ac.abort()
  })

  it('coalesces slider edits, previews the actual finish from the original and resets to neutral', async () => {
    const { ctx, ac } = setup([photo('a.jpg', 2)])
    const { f, button, slider, paints } = previews(ctx)
    await vi.waitFor(() => expect(paints).toHaveLength(1))
    slider('Brightness', 25)
    slider('Contrast', 15)
    slider('Shadow removal', 75)
    expect(f.read()).toMatchObject({ brightness: 25, contrast: 15, shadowRemoval: 75 })
    await vi.waitFor(() => expect(paints).toHaveLength(2))
    expect(paints[1]).toBeGreaterThan(paints[0]!)
    expect(m.decodeCalls).toHaveLength(1)
    await def.run(ctx, f.read())
    expect(m.encoded[0]!.first).toBe(paints[1])
    button('Reset adjustments').click()
    expect(f.read()).toEqual(opts())
    await vi.waitFor(() => expect(paints[2]).toBe(paints[0]))
    ac.abort()
    for (const canvas of f.el.querySelectorAll('canvas')) expect(canvas.width).toBe(0)
  })

  it('ignores an old worker response after changing photo and releases both previews on abort', async () => {
    const { ctx, ac } = setup([photo('a.jpg', 1), photo('b.jpg', 2)])
    let finish: (() => void) | undefined
    const ops = { run: vi.fn().mockImplementationOnce(() => new Promise(resolve => {
      finish = () => resolve(scene(16, 12, false))
    })).mockImplementation(ctx.ops.run) } as unknown as OpsClient
    const { f, button, paints } = previews({ ...ctx, ops })
    await vi.waitFor(() => expect(finish).toBeDefined())
    button('Next photo').click()
    finish!()
    await vi.waitFor(() => expect(f.el.textContent).toContain('No clear edge'))
    expect(paints).toHaveLength(1)
    expect(f.el.querySelector('canvas')!.width).toBe(120)
    button('Previous photo').click()
    ac.abort()
    await Promise.resolve()
    expect(f.el.querySelector('canvas')!.width).toBe(0)
  })

  it('detects the sheet, warps it, and builds one PDF through Images to PDF', async () => {
    const { ctx, calls, notes } = setup([photo('holiday.jpg', 1)])
    const [o] = await def.run(ctx, opts())
    expect(o!.name).toBe('holiday-scan.pdf')
    expect(notes).toEqual([])
    expect(calls.map(c => c.op)).toEqual(['imagesToPdf'])
    const [inputs, pdfOpts] = calls[0]!.args as [{ type: string }[], { pageSize: string; margin: number }]
    expect(inputs).toHaveLength(1)
    expect(inputs[0]!.type).toBe('image/jpeg') // greyscale finish saves as JPEG
    expect(pdfOpts).toEqual({ pageSize: 'fit', margin: 0 })
    expect(m.encoded[0]!.type).toBe('image/jpeg')
    expect(m.encoded[0]!.width).toBeLessThan(155)
    expect(m.encoded[0]!.height).toBeLessThan(135)
  })

  it('when no edge is found the whole photo is scanned and the person is told', async () => {
    const { ctx, notes } = setup([photo('desk.jpg', 2)])
    await def.run(ctx, opts())
    expect(notes).toEqual([NO_EDGE(1, 1)])
    expect(notes[0]).toContain('scanned whole')
  })

  it('counts only the undetected photos when several are scanned', async () => {
    const { ctx, notes } = setup([photo('a.jpg', 1), photo('b.jpg', 2)])
    await def.run(ctx, opts())
    expect(notes).toEqual([NO_EDGE(1, 2)])
  })

  it('“whole photo” never looks for an edge', async () => {
    const { ctx, notes } = setup([photo('desk.jpg', 2)])
    await def.run(ctx, opts({ perspective: 'full' }))
    expect(notes).toEqual([])
    expect(m.decodeCalls).toEqual([2600])
  })

  it('black-and-white finish encodes as PNG; colour keeps JPEG', async () => {
    const bw = setup([photo('a.jpg', 1)])
    await def.run(bw.ctx, opts({ look: 'bw' }))
    expect(m.encoded[0]!.type).toBe('image/png')
    const col = setup([photo('a.jpg', 1)])
    await def.run(col.ctx, opts({ look: 'colour', cleanup: 'none' }))
    expect(m.encoded[1]!.type).toBe('image/jpeg')
  })

  it('refuses more than the per-run image limit', async () => {
    const many = Array.from({ length: MAX_IMAGES + 1 }, (_, i) => photo(`p${i}.jpg`, 1))
    const { ctx, calls } = setup(many)
    await expect(def.run(ctx, opts())).rejects.toThrow(/more than the limit/)
    expect(calls).toEqual([])
  })

  it('an unreadable image is a plain validation error', async () => {
    m.failDecode = true
    const { ctx, calls } = setup([photo('a.jpg', 1)])
    await expect(def.run(ctx, opts())).rejects.toMatchObject({ name: 'ValidationError' })
    expect(calls).toEqual([])
  })

  it('Cancel stops before building the PDF', async () => {
    const ac = new AbortController(); ac.abort()
    const { ctx, calls } = setup([photo('a.jpg', 1)], ac)
    await expect(def.run(ctx, opts())).rejects.toMatchObject({ name: 'CancelledError' })
    expect(calls).toEqual([])
  })
})
