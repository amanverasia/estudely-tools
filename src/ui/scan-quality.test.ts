// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { MiB } from '../lib/file-limits'
import { assessScan, SAMPLE_EDGE } from '../lib/scan-quality'
import { scanQualityCanvas } from '../lib/scan-quality-file'
import type { RgbaImage, ScanOptions } from '../lib/scan-pixels'
import type { OpsClient } from '../job/ops-client'
import photoScan from '../tools/defs/photo-scan'
import { scanQualityControl } from './scan-quality'

const marker = 'ESDY-LEAK-7f3a9c'
const pdf = vi.hoisted(() => ({
  load: vi.fn(), get: vi.fn(), permissions: vi.fn(), cancel: vi.fn(), destroy: vi.fn(), stop: vi.fn(),
}))
vi.mock('pdfjs-dist', () => ({
  GlobalWorkerOptions: {}, PasswordResponses: { INCORRECT_PASSWORD: 2 },
  PDFWorker: class { destroy = pdf.stop },
  getDocument: pdf.load,
}))
vi.mock('../lib/scan-image', () => ({
  decodeImage: async (file: Blob) => ({
    width: 120, height: 100, data: new Uint8ClampedArray(120 * 100 * 4).fill(new Uint8Array(await file.arrayBuffer())[0]!),
  }),
}))

// Keep colour and dimensions observable through the real UI and sampling
// code. Playwright exercises the browser's actual codecs and module workers.
const colours = new WeakMap<object, number>()
const bitmap = vi.fn()
const sent = vi.fn()
const terminated = vi.fn()
let workerMode: 'ready' | 'pending' | 'offline'
class Checker {
  terminate = terminated
  onmessage!: (event: { data: ReturnType<typeof assessScan>[] }) => void
  onerror!: (event: Event) => void
  postMessage(images: RgbaImage[]) {
    sent(images)
    if (workerMode === 'offline') this.onerror(new ErrorEvent('error', { message: marker }))
    if (workerMode === 'ready') this.onmessage({ data: images.map(assessScan) })
  }
}
function image(colour: number) {
  const mock = { width: 1200, height: 900, close: vi.fn() }
  colours.set(mock, colour)
  return mock
}
function png(width = 1200, height = 900) {
  const header = new Uint8Array(33)
  header.set([137, 80, 78, 71, 13, 10, 26, 10, 0, 0, 0, 13, 73, 72, 68, 82])
  const view = new DataView(header.buffer)
  view.setUint32(16, width)
  view.setUint32(20, height)
  return new File([header], `${marker}.jpg`, { type: 'image/jpeg' })
}
const documentFile = () => new File(['%PDF-1.7', marker], `${marker}.pdf`)
function button(root: HTMLElement, name: string) {
  const found = [...root.querySelectorAll('button')].find(b => b.textContent === name)
  if (!found) throw new Error(`Missing button: ${name}`)
  return found
}
function page(number: number) {
  return {
    getViewport: ({ scale }: { scale: number }) => ({ width: 3000 * scale, height: 4500 * scale }),
    cleanup: vi.fn(),
    render: ({ canvas }: { canvas: HTMLCanvasElement }) => {
      colours.set(canvas, number === 1 ? 55 : 220)
      return { cancel: pdf.cancel, promise: Promise.resolve() }
    },
  }
}
let lifetime: AbortController
const complete = (root: HTMLElement) => vi.waitFor(() => expect(root.textContent).toContain('Scan check complete.'))

beforeEach(() => {
  lifetime = new AbortController()
  workerMode = 'ready'
  vi.stubGlobal('Worker', Checker)
  vi.stubGlobal('ImageData', class { constructor(public data: Uint8ClampedArray) {} })
  vi.stubGlobal('createImageBitmap', bitmap.mockResolvedValue(image(225)))
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(function (this: HTMLCanvasElement) {
    return {
      canvas: this, fillRect: () => {},
      putImageData: (picture: ImageData) => colours.set(this, picture.data[0]!),
      drawImage: (picture: object) => colours.set(this, colours.get(picture) ?? 0),
      getImageData: () => ({ data: new Uint8ClampedArray(this.width * this.height * 4).fill(colours.get(this) ?? 0) }),
    } as unknown as CanvasRenderingContext2D
  })
  pdf.get.mockImplementation(async (number: number) => page(number))
  pdf.permissions.mockResolvedValue(null)
  pdf.destroy.mockResolvedValue(undefined)
  pdf.load.mockImplementation(() => ({
    promise: Promise.resolve({ numPages: 9, getPermissions: pdf.permissions, getPage: pdf.get, loadingTask: { destroy: pdf.destroy } }),
    destroy: pdf.destroy,
  }))
})
afterEach(() => {
  lifetime.abort()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  vi.resetAllMocks()
})

describe('optional checks in application review', () => {
  it('does not read on setup, samples a corrected image first, zooms both views and frees them on switch', async () => {
    const current = png(), original = png()
    const slice = vi.spyOn(current, 'slice'), other = vi.spyOn(original, 'slice')
    const dark = image(60), light = image(240)
    bitmap.mockResolvedValueOnce(dark).mockResolvedValueOnce(light)
    const a = scanQualityControl(current, lifetime.signal, original)
    const b = scanQualityControl(png(), lifetime.signal)
    document.body.append(a, b)
    expect(slice).not.toHaveBeenCalled()
    expect(other).not.toHaveBeenCalled()
    expect(sent).not.toHaveBeenCalled()
    button(a, 'Check scan quality').click()
    await complete(a)
    expect(dark.close).toHaveBeenCalledOnce()
    expect(light.close).toHaveBeenCalledOnce()
    expect(dark.close.mock.invocationCallOrder[0]).toBeLessThan(bitmap.mock.invocationCallOrder[1]!)
    expect(sent.mock.calls[0]![0]).toMatchObject([{ width: SAMPLE_EDGE, height: 360 }, { width: SAMPLE_EDGE, height: 360 }])
    const reports = a.querySelectorAll('.scan-quality-report')
    expect(reports[0]!.textContent).not.toContain('underexposure')
    expect(reports[1]!.textContent).toMatch(/Corrected copy.*underexposure/)
    expect(a.textContent).not.toContain(marker)
    const full = [...a.querySelectorAll('canvas')]
    expect(full.map(c => c.width)).toEqual([800, 800])
    button(a, 'Zoom comparison').click()
    button(a, 'Bottom right').click()
    expect(button(a, 'Bottom right').getAttribute('aria-pressed')).toBe('true')
    const zoom = [...a.querySelectorAll('canvas')]
    expect(zoom.map(c => c.width)).toEqual([267, 267])
    button(b, 'Check scan quality').click()
    expect(a.querySelector('canvas')).toBeNull()
    expect([...full, ...zoom].every(c => !c.width && !c.height)).toBe(true)
    await complete(b)
    const currentCanvas = b.querySelector('canvas')!
    vi.mocked(HTMLCanvasElement.prototype.getContext).mockReturnValueOnce(null)
    button(b, 'Zoom comparison').click()
    expect(b.textContent).toContain('Zoom is unavailable')
    expect(b.querySelector('canvas')).toBe(currentCanvas)
    expect(button(b, 'Zoom comparison').getAttribute('aria-expanded')).toBe('false')
    button(b, 'Close scan check').click()
    expect(document.activeElement).toBe(button(b, 'Check scan quality'))
    expect(currentCanvas.width).toBe(0)
  })

  it('checks just the chosen first, middle or last PDF page with both decoder and display bounds', async () => {
    const root = scanQualityControl(documentFile(), lifetime.signal)
    expect(pdf.load).not.toHaveBeenCalled()
    button(root, 'Check scan quality').click()
    await complete(root)
    expect(pdf.load.mock.calls[0]![0]).toMatchObject({
      verbosity: 0, maxImageSize: 12_000_000, canvasMaxAreaInBytes: 4 * MiB, stopAtErrors: true, useWorkerFetch: false,
    })
    expect(pdf.get.mock.calls).toEqual([[1]])
    expect(root.textContent).toContain('Page 1 of 9')
    expect(root.textContent).toContain('outside this sample are skipped')
    expect(root.textContent).toContain('underexposure')
    expect(root.querySelector('canvas')!.height).toBe(800)
    const first = root.querySelector('canvas')!
    button(root, 'Page 5').click()
    expect(first.width).toBe(0)
    expect(root.textContent).not.toContain('underexposure')
    await complete(root)
    button(root, 'Page 9').click()
    await complete(root)
    expect(pdf.get.mock.calls).toEqual([[1], [5], [9]])
    expect(pdf.stop).toHaveBeenCalledTimes(3)
    expect(pdf.destroy).toHaveBeenCalledTimes(3)
    expect(root.textContent).toContain('Page 9 of 9')
    expect(root.textContent).not.toContain('underexposure')
    const last = root.querySelector('canvas')!
    lifetime.abort()
    expect(last.height).toBe(0)
    expect(root.textContent).not.toContain('Page 9')
  })

  it('cancels a blocked renderer, skips protected and unavailable pages and allows another check', async () => {
    const root = scanQualityControl(documentFile(), lifetime.signal)
    const pending = vi.fn(() => ({ promise: new Promise(() => {}), cancel: pdf.cancel }))
    pdf.get.mockResolvedValueOnce({ ...page(1), render: pending })
    button(root, 'Check scan quality').click()
    await vi.waitFor(() => expect(pending).toHaveBeenCalledOnce())
    button(root, 'Cancel scan check').click()
    await vi.waitFor(() => expect(pdf.stop).toHaveBeenCalledOnce())
    expect(pdf.cancel).toHaveBeenCalledOnce()
    expect(pdf.destroy).toHaveBeenCalledOnce()
    expect(root.textContent).toContain('cancelled')
    expect(sent).not.toHaveBeenCalled()
    pdf.permissions.mockResolvedValueOnce([])
    button(root, 'Check scan quality').click()
    await vi.waitFor(() => expect(root.textContent).toContain('unlocked PDF'))
    pdf.get.mockRejectedValueOnce(new Error(marker))
    button(root, 'Check scan quality').click()
    await vi.waitFor(() => expect(root.textContent).toContain('Skipped. The preview'))
    expect(root.textContent).not.toContain(marker)
    button(root, 'Page 5').click()
    await complete(root)
    expect(pdf.get.mock.calls).toEqual([[1], [1], [5]])
  })

  it('handles a missing offline worker and an unavailable original, and terminates a later pending check on clear', async () => {
    const root = scanQualityControl(png(), lifetime.signal, new File([marker], 'broken.png'))
    workerMode = 'offline'
    button(root, 'Check scan quality').click()
    await vi.waitFor(() => expect(root.textContent).toContain('reload when online'))
    expect(root.textContent).not.toContain(marker)
    expect(terminated).toHaveBeenCalledOnce()
    workerMode = 'ready'
    button(root, 'Check scan quality').click()
    await complete(root)
    expect(root.textContent).toContain('Only the current file was checked.')
    workerMode = 'pending'
    button(root, 'Recheck scan quality').click()
    await vi.waitFor(() => expect(sent).toHaveBeenCalledTimes(3))
    lifetime.abort()
    await vi.waitFor(() => expect(terminated).toHaveBeenCalledTimes(3))
    expect(root.textContent).not.toContain('checked')
    expect(root.querySelector('canvas')).toBeNull()
  })

  it('rejects excessive sizes and unknown raster dimensions before full reads, PDF parsing or bitmap allocation', async () => {
    const large = documentFile()
    Object.defineProperty(large, 'size', { value: 8 * MiB + 1 })
    const read = vi.spyOn(large, 'arrayBuffer')
    for (const file of [large, png(5000, 5000), png(1, 20000), png(0), new File(['<svg/>'], 'fake.png', { type: 'image/png' })]) {
      await expect(scanQualityCanvas(file, 1, lifetime.signal, () => {})).rejects.toThrow()
    }
    expect(read).not.toHaveBeenCalled()
    expect(pdf.load).not.toHaveBeenCalled()
    expect(bitmap).not.toHaveBeenCalled()
  })

  it('closes a late bitmap without drawing it and lets a fresh check proceed', async () => {
    const first = scanQualityControl(png(), lifetime.signal)
    const second = scanQualityControl(png(), lifetime.signal)
    const late = image(40)
    let finish!: () => void
    bitmap.mockImplementationOnce(() => new Promise(resolve => { finish = () => resolve(late) }))
    button(first, 'Check scan quality').click()
    await vi.waitFor(() => expect(finish).toBeDefined())
    button(second, 'Check scan quality').click()
    finish()
    await complete(second)
    expect(late.close).toHaveBeenCalledOnce()
    expect(first.querySelector('canvas')).toBeNull()
    expect(sent).toHaveBeenCalledOnce()
  })
})

it('does not offer advice for a failed corrected preview and can recover on a setting change', async () => {
  const files = [{ name: 'dark.png', id: 'a', type: 'image/png', bytes: new Uint8Array([55]), size: 1 }]
  const run = vi.fn().mockRejectedValueOnce(new Error(marker)).mockResolvedValue(null)
  const form = photoScan.form({ signal: lifetime.signal, files, ops: { run } as unknown as OpsClient })
  const root = form.el
  await vi.waitFor(() => expect(root.textContent).toContain('no corrected preview'))
  expect(root.textContent).not.toContain(marker)
  expect(button(root, 'Check scan quality').disabled).toBe(true)
  button(root, 'Reset adjustments').click()
  await vi.waitFor(() => expect(button(root, 'Check scan quality').disabled).toBe(false))
  expect(root.textContent).not.toContain('Skipped')
  button(root, 'Check scan quality').click()
  await complete(root)
})

it('rechecks the actual corrected preview, discards pending results on edits and preserves the other photo and its order', async () => {
  const files = [55, 225].map((light, n) => ({
    name: 'same.png', id: `input${n}`, type: 'image/png', bytes: new Uint8Array([light]), size: 1,
  }))
  const ops = { run: async (_: string, [picture, options]: [RgbaImage, ScanOptions]) => ({
    ...picture, data: new Uint8ClampedArray(picture.data).fill(picture.data[0]! + (options.brightness ?? 0)),
  }) } as unknown as OpsClient
  const form = photoScan.form({ signal: lifetime.signal, files, ops })
  const root = form.el
  document.body.append(root)
  const ready = (name: string) => vi.waitFor(() => expect(button(root, name).disabled).toBe(false))
  await ready('Check scan quality')
  expect(sent).not.toHaveBeenCalled()
  button(root, 'Check scan quality').click()
  await complete(root)
  expect(root.textContent?.match(/Likely underexposure/g)).toHaveLength(2)
  const brightness = root.querySelector<HTMLInputElement>('[aria-label="Brightness"]')!
  brightness.value = '85'
  brightness.dispatchEvent(new Event('input'))
  expect(root.querySelector('.scan-quality-report')).toBeNull()
  expect(button(root, 'Recheck corrected preview').disabled).toBe(true)
  await ready('Recheck corrected preview')
  button(root, 'Recheck corrected preview').click()
  await complete(root)
  expect(root.textContent?.match(/Likely underexposure/g)).toHaveLength(1)
  expect(root.querySelectorAll('.scan-quality-report')[1]!.textContent).not.toContain('underexposure')
  button(root, 'Straighten with corners').click()
  expect(document.activeElement?.getAttribute('aria-label')).toBe('Top left corner')
  document.activeElement!.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', shiftKey: true }))
  await ready('Recheck corrected preview')
  workerMode = 'pending'
  button(root, 'Recheck corrected preview').click()
  await vi.waitFor(() => expect(sent).toHaveBeenCalledTimes(3))
  button(root, 'Next photo').click()
  await ready('Check scan quality')
  expect(terminated).toHaveBeenCalledTimes(3)
  expect(root.querySelector('.scan-quality-report')).toBeNull()
  expect(form.read().corners).toMatchObject({ input0: [{ x: 0.05, y: 0 }, { x: 1 }, { x: 1 }, { x: 0 }] })
  expect(form.read().corners?.input1).toBeUndefined()
  expect(files.map(file => file.bytes[0])).toEqual([55, 225])
  expect(form.read().brightness).toBe(85)
})
