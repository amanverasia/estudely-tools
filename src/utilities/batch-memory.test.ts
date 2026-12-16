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

function photos(count: number) {
  vi.useFakeTimers()
  const files = Array.from({ length: count }, (_, i) => new File(['synthetic'], `${i}.jpg`, { type: 'image/jpeg' }))
  const editor = new AbortController()
  const options = document.createElement('div')
  document.body.append(options)
  const memory = { active: 0, peak: 0, encoding: 0, peakEncodes: 0, liveAtEncode: 0 }
  const canvases = new Set<HTMLCanvasElement>()
  const bitmap = vi.fn(async () => {
    memory.peak = Math.max(memory.peak, ++memory.active)
    return { width: 4096, height: 3072, close() { memory.active-- } }
  })
  vi.stubGlobal('createImageBitmap', bitmap)
  vi.stubGlobal('URL', { createObjectURL: vi.fn(() => 'blob:preview'), revokeObjectURL: vi.fn() })
  vi.spyOn(HTMLCanvasElement.prototype, 'toDataURL').mockReturnValue('data:image/webp')
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(function (this: HTMLCanvasElement) {
    canvases.add(this)
    return { canvas: this, drawImage: vi.fn(), fillRect: vi.fn() } as unknown as CanvasRenderingContext2D
  })
  vi.spyOn(HTMLCanvasElement.prototype, 'toBlob').mockImplementation((callback, type) => {
    memory.liveAtEncode = Math.max(memory.liveAtEncode, memory.active)
    memory.peakEncodes = Math.max(memory.peakEncodes, ++memory.encoding)
    setTimeout(() => { memory.encoding--; callback(new Blob(['encoded'], { type })) }, 100)
  })
  const tool = setup({ id: 'bulk-images', options, signal: editor.signal, text: document.createElement('textarea'), changed: vi.fn() })
  tool.selection!(files)
  const run = (signal = new AbortController().signal) => tool.run({
    files, signal, text: '', ops: {} as OpsClient, progress: vi.fn(), detail: vi.fn(), note: vi.fn(),
  })
  return { run, editor, memory, options, canvases, bitmap }
}

it('never overlaps a 4096 × 3072 first-image preview with the eight-photo job, even inside the encoder', async () => {
  const { run, editor, options, memory, canvases } = photos(8)
  await vi.advanceTimersByTimeAsync(240) // the debounced preview is still encoding
  expect(memory.encoding).toBe(1)
  const batch = run()
  await vi.runAllTimersAsync()
  const outputs = await batch
  expect(outputs).toHaveLength(8)
  expect(memory).toEqual({ active: 0, peak: 1, encoding: 0, peakEncodes: 1, liveAtEncode: 0 })
  expect([...canvases].every(c => c.width * c.height === 0)).toBe(true)
  expect(options.querySelector('img')).toBeNull()
  editor.abort()
})

it('reuses a finished preview only for matching settings, keeps absolute numbering and releases its URL before Run', async () => {
  const { run, editor, options, bitmap } = photos(10)
  const input = (pattern: string) => {
    const label = [...options.querySelectorAll('label')].find(l => l.textContent === pattern)!
    return label.control as HTMLInputElement
  }
  input('Work in smaller groups to use less memory').click()
  input('Sequential name prefix').value = 'batch'
  await vi.runAllTimersAsync()
  expect(options.querySelector('img')).toBeTruthy()
  const first = run()
  await vi.runAllTimersAsync()
  expect((await first).map(o => o.name)).toEqual(Array.from({ length: 8 }, (_, i) => `batch-00${i + 1}.webp`))
  expect(bitmap).toHaveBeenCalledTimes(8)
  expect(URL.revokeObjectURL).toHaveBeenCalledOnce()
  options.querySelector('button')!.click()
  await vi.runAllTimersAsync()
  expect(input('First photo').value).toBe('9')
  expect(input('Last photo').value).toBe('10')
  // A value can also change without dispatching an input event.
  input('Longest side (px)').value = '400'
  const last = run()
  await vi.runAllTimersAsync()
  expect((await last).map(o => o.name)).toEqual(['batch-009.webp', 'batch-010.webp'])
  expect(bitmap).toHaveBeenCalledTimes(11)
  expect(URL.revokeObjectURL).toHaveBeenCalledTimes(2)
  editor.abort()
})

it('cancels an in-flight encode, clears the form and runs again without a stale preview or overlapping canvases', async () => {
  const { run, editor, memory, canvases, bitmap, options } = photos(4)
  const ac = new AbortController()
  const pending = run(ac.signal)
  await vi.advanceTimersByTimeAsync(20)
  expect(memory.encoding).toBe(1)
  const cancelled = expect(pending).rejects.toMatchObject({ name: 'AbortError' })
  ac.abort()
  editor.abort()
  // Reuse the same fake native encoder so concurrency counts span both forms.
  const next = new AbortController()
  const replacement = setup({ id: 'bulk-images', options: document.createElement('div'), text: document.createElement('textarea'), signal: next.signal, changed: vi.fn() })
  const files = [new File(['again'], 'synthetic.jpg')]
  replacement.selection!(files)
  const fresh = replacement.run({ files, signal: next.signal, ops: {} as OpsClient, text: '', progress: vi.fn(), detail: vi.fn(), note: vi.fn() })
  await vi.runAllTimersAsync()
  await cancelled
  expect(await fresh).toHaveLength(1)
  expect(bitmap).toHaveBeenCalledTimes(2)
  expect(memory.peakEncodes).toBe(1)
  expect(memory.active).toBe(0)
  expect([...canvases].every(c => !c.width)).toBe(true)
  expect(options.querySelector('img')).toBeNull()
  expect(URL.createObjectURL).not.toHaveBeenCalled()
  next.abort()
})
