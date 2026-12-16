// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest'
import type { OpsClient } from '../job/ops-client'
import setup from './images'

afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  document.body.replaceChildren()
})

function delayedEncoder() {
  vi.useFakeTimers()
  const close = vi.fn()
  const decode = vi.fn(async () => ({ width: 384, height: 384, close }))
  vi.stubGlobal('createImageBitmap', decode)
  vi.stubGlobal('URL', { createObjectURL: vi.fn(() => 'blob:preview'), revokeObjectURL: vi.fn() })
  vi.spyOn(HTMLCanvasElement.prototype, 'toDataURL').mockReturnValue('data:image/webp')
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(function (this: HTMLCanvasElement) {
    return { canvas: this, drawImage() {}, fillRect() {} } as unknown as CanvasRenderingContext2D
  })
  const samples: { quality: number; blob: Blob; canvas: HTMLCanvasElement }[] = []
  let active = 0, peak = 0
  vi.spyOn(HTMLCanvasElement.prototype, 'toBlob').mockImplementation(function (this: HTMLCanvasElement, callback, type, quality) {
    const q = Math.round(Number(quality) * 100)
    const blob = new Blob([new Uint8Array(2000 + q)], { type })
    samples.push({ quality: q, blob, canvas: this })
    peak = Math.max(peak, ++active)
    setTimeout(() => { active--; callback(blob) }, samples.length === 1 ? 500 : 1)
  })
  function form() {
    const editor = new AbortController()
    const options = document.createElement('div')
    document.body.append(options)
    const op = setup({ id: 'target-size', options, text: document.createElement('textarea'), signal: editor.signal, changed: vi.fn() })
    const files = [new File(['synthetic'], 'photo.png', { type: 'image/png' })]
    const max = options.querySelectorAll<HTMLInputElement>('.portal-limits input[type=number]')[1]!
    max.value = '1'
    op.selection!(files)
    const detail = vi.fn()
    const run = (signal = new AbortController().signal) => op.run({
      files, signal, text: '', ops: {} as OpsClient, progress: vi.fn(), detail, note: vi.fn(),
    })
    return { editor, options, max, run, detail }
  }
  return { form, samples, decode, close, peak: () => peak }
}

it.each([0, 240, 800])('runs one JPEG search when Run starts %i ms after selection (queued, encoding or ready)', async delay => {
  const { form, samples, decode, close } = delayedEncoder()
  const { editor, options, run, detail } = form()
  await vi.advanceTimersByTimeAsync(delay)
  if (delay === 240) expect(samples).toHaveLength(1)
  if (delay === 800) expect(options.querySelector('img')).toBeTruthy()
  const pending = run()
  await vi.runAllTimersAsync()
  const outputs = await pending
  expect(samples.map(s => s.quality)).toEqual([100, 92, 80, 65, 45, 25, 10, 1])
  expect(decode).toHaveBeenCalledOnce()
  expect(close).toHaveBeenCalledOnce()
  expect(samples[0]!.canvas.width).toBe(0)
  expect(outputs).toHaveLength(1)
  expect(outputs[0]!.name).toBe('photo-target-size.jpg')
  expect(outputs[0]!.bytes).toBe(samples.at(-1)!.blob)
  expect(detail.mock.calls[0]![0].textContent).toContain('Above maximum')
  expect(options.querySelector('img')).toBeNull()
  expect(URL.revokeObjectURL).toHaveBeenCalledTimes(delay === 800 ? 1 : 0)
  editor.abort()
})

it('discards an obsolete search, drains the native encode and does not restart the debounce during Run', async () => {
  const { form, samples, peak } = delayedEncoder()
  const { max, editor, run, detail } = form()
  await vi.advanceTimersByTimeAsync(240)
  max.value = '3'
  max.dispatchEvent(new Event('input', { bubbles: true }))
  const pending = run()
  await vi.runAllTimersAsync()
  const outputs = await pending
  expect(peak()).toBe(1)
  expect(samples.map(s => s.quality)).toEqual([100, 100])
  expect(outputs[0]!.bytes).toBe(samples[1]!.blob)
  expect(detail.mock.calls[0]![0].textContent).toContain('Within range')
  expect(URL.createObjectURL).not.toHaveBeenCalled()
  editor.abort()
})

it('checks the actual size limits again before taking a finished preview', async () => {
  const { form, samples } = delayedEncoder()
  const { max, editor, run } = form()
  await vi.runAllTimersAsync()
  expect(URL.createObjectURL).toHaveBeenCalledExactlyOnceWith(samples.at(-1)!.blob)
  max.value = '3' // changed without an input event
  const pending = run()
  await vi.runAllTimersAsync()
  expect((await pending)[0]!.bytes).toBe(samples[8]!.blob)
  expect(samples[8]!.quality).toBe(100)
  expect(URL.revokeObjectURL).toHaveBeenCalledOnce()
  editor.abort()
})

it.each([false, true])('drains a cancelled encode across Clear and a fresh Run (preview taken over: %s)', async take => {
  const { form, samples, peak, close } = delayedEncoder()
  const first = form()
  await vi.advanceTimersByTimeAsync(240)
  const job = new AbortController()
  const cancelled = take ? expect(first.run(job.signal)).rejects.toMatchObject({ name: 'AbortError' }) : undefined
  job.abort()
  first.editor.abort()
  const next = form()
  next.max.value = '3'
  const pending = next.run()
  await vi.runAllTimersAsync()
  await cancelled
  expect((await pending)[0]!.bytes).toBe(samples[1]!.blob)
  expect(samples).toHaveLength(2)
  expect(peak()).toBe(1)
  expect(close).toHaveBeenCalledTimes(2)
  expect(first.detail).not.toHaveBeenCalled()
  expect(URL.createObjectURL).not.toHaveBeenCalled()
  next.editor.abort()
})
