// @vitest-environment jsdom
import { Canvas } from '@napi-rs/canvas'
import { afterEach, expect, it, vi } from 'vitest'
import { CancelledError, ValidationError } from '../lib/errors'
import setup from './print-sheets'
import type { Editor, Run } from './types'

afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  vi.useRealTimers()
})

function editor(id: Editor['id']) {
  let surface: Canvas
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(function (this: HTMLCanvasElement) {
    surface = new Canvas(this.width, this.height)
    return surface.getContext('2d') as unknown as CanvasRenderingContext2D
  })
  const options = document.createElement('div')
  document.body.append(options)
  const controller = new AbortController()
  const op = setup({ id, options, text: document.createElement('textarea'), signal: controller.signal, changed: vi.fn() })
  const run = (files: File[] = []) => op.run({ files, signal: controller.signal, text: '',
    ops: {} as Run['ops'], progress: vi.fn(), note: vi.fn(), detail: vi.fn() })
  return { options, op, run, controller,
    pixel: (x: number, y: number) => [...surface.getContext('2d').getImageData(5 * x, 5 * y, 1, 1).data.slice(0, 3)] }
}

it('retains counts by File on reorder and removal and rejects invalid controls before decoding', async () => {
  vi.useFakeTimers()
  const { op, options, run, controller } = editor('photo-sheets')
  const a = new File(['a'], 'ESDY-LEAK-7f3a9c.png'), b = new File(['b'], a.name)
  const counts = () => [...options.querySelectorAll<HTMLInputElement>('.sheet-copies input')]
  op.selection!([a, b])
  counts()[0]!.value = '37'
  counts()[1]!.value = '9'
  op.selection!([b, a])
  expect(counts().map(c => c.value)).toEqual(['9', '37'])
  expect(options.querySelector('.sheet-summary')!.textContent).toContain('21 copies on later pages')
  op.selection!([b])
  expect(counts()[0]!.value).toBe('9')
  counts()[0]!.value = '0'
  counts()[0]!.dispatchEvent(new Event('input', { bubbles: true }))
  expect(op.validate!()).toContain('Copies for photo 1')
  expect(op.validate!()).not.toContain(a.name)
  await expect(run([b])).rejects.toThrow(ValidationError)
  controller.abort()
  expect(vi.getTimerCount()).toBe(0)
})

it('frames oriented pixels without stretching, drops stale decodes and releases the canvas on clear', async () => {
  vi.useFakeTimers()
  const { op, options, pixel, controller } = editor('photo-sheets')
  const photo = new File(['image'], 'photo.jpg')
  const close = vi.fn(), closeOld = vi.fn()
  const src = Object.assign(new Canvas(20, 40), { close })
  const g = src.getContext('2d')
  g.fillStyle = 'red'; g.fillRect(0, 0, 20, 20)
  g.fillStyle = 'blue'; g.fillRect(0, 20, 20, 20)
  let finish!: (result: { close: () => void }) => void
  vi.stubGlobal('createImageBitmap', vi.fn().mockImplementationOnce(() => new Promise(resolve => { finish = resolve }))
    .mockResolvedValue(src))
  op.selection!([new File(['old'], 'old.jpg')])
  await vi.runOnlyPendingTimersAsync()
  op.selection!([photo])
  await vi.runOnlyPendingTimersAsync()
  expect(pixel(11, 20)).toEqual([255, 0, 0])
  options.querySelector<HTMLInputElement>('input[value="fit"]')!.click()
  await vi.runOnlyPendingTimersAsync()
  finish({ close: closeOld })
  await vi.runAllTimersAsync()
  expect(closeOld).toHaveBeenCalledOnce()
  expect(close).toHaveBeenCalledTimes(2)
  expect(pixel(11, 20)).toEqual([255, 255, 255])
  expect(pixel(27, 20)).toEqual([255, 0, 0])
  expect(pixel(27, 45)).toEqual([0, 0, 255])
  const preview = options.querySelector('canvas')!
  expect(preview.hidden).toBe(false)
  controller.abort()
  expect(preview.width).toBe(0)
  expect(preview.hidden).toBe(true)
})

it('terminates the PDF writer when a job is cancelled', async () => {
  const terminate = vi.fn()
  vi.stubGlobal('Worker', class { terminate = terminate; postMessage() {} })
  const { run, controller } = editor('omr')
  const saving = run()
  controller.abort()
  await expect(saving).rejects.toThrow(CancelledError)
  expect(terminate).toHaveBeenCalledOnce()
})

it('blocks duplicate and out-of-range adjustments and restores a valid preview on removal', () => {
  const { options, op, controller } = editor('answer-sheets')
  const set = (input: HTMLInputElement, value: string) => {
    input.value = value
    input.dispatchEvent(new Event('input', { bubbles: true }))
  }
  const controls = options.querySelector('.sheet-controls')!
  const add = controls.querySelector('button')!
  add.click(); add.click()
  const edits = controls.querySelectorAll('.sheet-adjustments fieldset')
  const question = edits[1]!.querySelector('input')!
  expect(document.activeElement).toBe(question)
  set(question, '1')
  expect(op.validate!()).toMatch(/different question/)
  set(question, '3')
  expect(op.validate!()).toBeUndefined()
  set(controls.querySelector('input')!, '2')
  expect(op.validate!()).toMatch(/different question/)
  edits[1]!.querySelector('button')!.click()
  expect(op.validate!()).toBeUndefined()
  expect(document.activeElement).toBe(add)
  expect(options.querySelector('.sheet-pager')?.textContent).toContain('Questions 1–2')
  controller.abort()
})
