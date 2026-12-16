// @vitest-environment jsdom
import { createCanvas } from '@napi-rs/canvas'
import { afterEach, expect, it, vi } from 'vitest'
import { signatureCleanup } from './signature'

afterEach(() => { vi.restoreAllMocks() })

function fixture() {
  // Give jsdom native backing pixels for both the fit and the comparison.
  const boards = new WeakMap<HTMLCanvasElement, CanvasRenderingContext2D>()
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(function (this: HTMLCanvasElement) {
    const old = boards.get(this)
    if (old && old.canvas.width === this.width && old.canvas.height === this.height) return old
    const g = createCanvas(this.width, this.height).getContext('2d') as unknown as CanvasRenderingContext2D
    boards.set(this, g)
    return g
  })
  const controller = new AbortController()
  const cleanup = signatureCleanup(controller.signal)
  document.body.append(cleanup.el)
  const slider = cleanup.el.querySelector<HTMLInputElement>('input[type=range]')!
  const toggle = cleanup.el.querySelector<HTMLInputElement>('input[type=checkbox]')!
  const before = cleanup.el.querySelector('canvas')!
  const file = new File(['a'], 'a.png')
  cleanup.preview(file)
  const image = createCanvas(120, 60)
  const g = image.getContext('2d')
  g.fillStyle = 'rgb(135,135,135)'
  g.fillRect(0, 0, 120, 60)
  g.fillStyle = '#192781'
  g.fillRect(0, 30, 120, 2)
  g.clearRect(75, 0, 10, 60)
  const draw = (width = 240, height = 60) => cleanup.draw(image as unknown as ImageBitmap, width, height)
  return { controller, cleanup, slider, toggle, before, file, draw }
}

function pixel(canvas: HTMLCanvasElement, x: number, y: number) {
  return [...canvas.getContext('2d')!.getImageData(x, y, 1, 1).data]
}

it('shows the fitted original, preserves the white margins and transparency, and can bypass cleanup', () => {
  const { controller, draw, before, toggle, slider } = fixture()
  const cleaned = draw()
  expect([before.width, before.height]).toEqual([240, 60])
  expect(pixel(before, 85, 10)).toEqual([135, 135, 135, 255])
  expect(pixel(cleaned, 85, 10)[0]).toBeGreaterThan(235)
  for (const view of [before, cleaned]) {
    for (const x of [55, 140, 185]) expect(pixel(view, x, 30)).toEqual([255, 255, 255, 255])
    for (const x of [62, 177]) {
      const [r, , b] = pixel(view, x, 30)
      expect(b! - r!).toBeGreaterThan(90)
    }
  }
  toggle.click()
  expect(slider.disabled).toBe(true)
  const untouched = draw()
  expect(untouched.getContext('2d')!.getImageData(0, 0, 240, 60).data)
    .toEqual(before.getContext('2d')!.getImageData(0, 0, 240, 60).data)
  controller.abort()
})

it('retains settings for the same signature, resets on replacement and releases the thumbnail on removal or abort', () => {
  const { controller, cleanup, slider, toggle, before, file, draw } = fixture()
  const original = slider.value
  slider.value = '25'
  cleanup.preview(file)
  const partial = draw()
  expect(pixel(partial, 85, 10)[0]).toBe(165)
  cleanup.preview(new File(['b'], 'b.png'))
  expect(slider.value).toBe(original)
  expect(before.width).toBe(0)
  draw(1800, 900)
  expect(before.width).toBeLessThan(1800)
  cleanup.preview()
  expect(before.width).toBe(0)
  cleanup.preview(file)
  toggle.click()
  const changed = vi.fn()
  cleanup.el.addEventListener('input', changed)
  cleanup.el.querySelector('button')!.click()
  expect(changed).toHaveBeenCalledOnce()
  expect(toggle.checked).toBe(true)
  expect(slider.disabled).toBe(false)
  draw()
  controller.abort()
  expect(before.width).toBe(0)
  expect(() => draw()).toThrow(/abort/i)
})
