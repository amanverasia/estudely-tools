// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest'
import setup from './applications'

afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

it('drops a late JPEG on replacement and releases the preview, capture and bitmaps on clear', async () => {
  vi.useFakeTimers()
  const createObjectURL = vi.fn(() => 'blob:preview'), revokeObjectURL = vi.fn()
  vi.stubGlobal('URL', class extends URL {
    static override createObjectURL = createObjectURL
    static override revokeObjectURL = revokeObjectURL
  })
  const a = new File(['a'], 'first.png'), b = new File(['b'], 'second.png')
  const close = vi.fn()
  vi.stubGlobal('createImageBitmap', async (file: File) => ({ width: file === a ? 4800 : 320, height: 640, close }))
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(function (this: HTMLCanvasElement) {
    return { canvas: this, drawImage() {}, fillRect() {} } as unknown as CanvasRenderingContext2D
  })
  let finish!: BlobCallback
  vi.spyOn(HTMLCanvasElement.prototype, 'toBlob').mockImplementation(done => { finish = done })
  const editor = new AbortController()
  const options = document.createElement('div')
  const op = setup({ id: 'form-photo', options, text: document.createElement('textarea'), signal: editor.signal, changed: vi.fn() })
  const stage = options.querySelector<HTMLElement>('.photo-frame')!
  stage.getBoundingClientRect = () => new DOMRect(0, 0, 140, 180)
  stage.setPointerCapture = vi.fn()
  stage.hasPointerCapture = () => true
  stage.releasePointerCapture = vi.fn()
  op.selection!([a])
  await vi.runOnlyPendingTimersAsync()
  const old = stage.querySelector('canvas')!
  expect(old.width).toBeLessThan(4800)
  const point = (type: string, pointerId: number, clientX: number) =>
    stage.dispatchEvent(new PointerEvent(type, { pointerId, clientX, clientY: 90 }))
  const initial = old.style.transform
  point('pointerdown', 1, 100)
  point('pointermove', 1, 10)
  const moved = old.style.transform
  expect(moved).not.toBe(initial)
  point('lostpointercapture', 1, 10)
  point('pointermove', 1, 120)
  expect(old.style.transform).toBe(moved)
  point('pointerdown', 3, 60)
  op.selection!([b])
  expect(stage.releasePointerCapture).toHaveBeenCalledWith(3)
  expect(old.width).toBe(0)
  finish(new Blob(['old'], { type: 'image/jpeg' }))
  await vi.runAllTimersAsync()
  expect(createObjectURL).not.toHaveBeenCalled()
  expect(close).toHaveBeenCalledOnce()
  const fresh = new Blob(['fresh'], { type: 'image/jpeg' })
  finish(fresh)
  await vi.runAllTimersAsync()
  expect(createObjectURL).toHaveBeenCalledExactlyOnceWith(fresh)
  expect(options.querySelector('figcaption')?.textContent).toContain('320 × 640 px')
  expect(close).toHaveBeenCalledTimes(2)
  editor.abort()
  expect(stage.querySelector('canvas, img')).toBeNull()
  expect(revokeObjectURL).toHaveBeenCalledExactlyOnceWith('blob:preview')
})
