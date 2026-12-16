// @vitest-environment jsdom
import { Canvas } from '@napi-rs/canvas'
import { afterEach, expect, it, vi } from 'vitest'
import type { OutputFile } from '../job/task'
import { qrPng } from '../utilities/qr-code'
import { resultActions } from './result-actions'

const marker = 'ESDY-LEAK-7f3a9c'
const png = 'image/png'
const output = (type: string, name = `${marker}.png`, blob = new Blob([marker], { type })): OutputFile =>
  ({ name, type, size: blob.size, blob, url: 'blob:result' })

function controls(file: OutputFile, signal?: AbortSignal) {
  const el = resultActions(file, signal)!
  expect(el.classList.contains('result-actions')).toBe(true)
  const status = el.querySelector('[role=status][aria-live=polite]')!
  const button = (label: string) => [...el.querySelectorAll('button')].find(b => b.textContent === label)!
  return { el, status, button }
}

function clipboard() {
  class Item {
    static supports = vi.fn((type: string) => type === png)
    constructor(readonly data: Record<string, Blob | Promise<Blob>>) {}
  }
  const write = vi.fn(async ([item]: Item[]) => { await item!.data[png] })
  vi.stubGlobal('ClipboardItem', Item)
  vi.stubGlobal('navigator', { clipboard: { write } })
  return { write, supports: Item.supports, item: () => write.mock.calls[0]![0][0]!.data }
}

function converter(width = 8, height = 5) {
  const image = { width, height, close: vi.fn() }
  const decode = vi.fn(async () => image)
  vi.stubGlobal('createImageBitmap', decode)
  const drawImage = vi.fn()
  const canvas = vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(function (this: HTMLCanvasElement) {
    return { canvas: this, drawImage } as unknown as CanvasRenderingContext2D
  })
  const converted = new Blob(['converted'], { type: png })
  const encode = vi.spyOn(HTMLCanvasElement.prototype, 'toBlob').mockImplementation(done => done(converted))
  return { decode, image, drawImage, canvas, converted, encode }
}

afterEach(() => { document.body.replaceChildren(); vi.restoreAllMocks(); vi.unstubAllGlobals() })

it('omits unavailable actions, including text-only clipboard or sharing and failed capability probes', () => {
  vi.stubGlobal('navigator', { clipboard: { writeText: vi.fn() }, share: vi.fn() })
  expect(resultActions(output(png))).toBeNull()
  const { supports } = clipboard()
  supports.mockReturnValue(false)
  expect(resultActions(output(png))).toBeNull()
  supports.mockImplementation(() => { throw new Error(marker) })
  expect(resultActions(output(png))).toBeNull()
  const canShare = vi.fn(() => false)
  vi.stubGlobal('navigator', { canShare, share: vi.fn() })
  expect(resultActions(output('application/pdf'))).toBeNull()
  canShare.mockImplementation(() => { throw new Error(marker) })
  expect(resultActions(output('application/pdf'))).toBeNull()
})

it('never infers a safe raster from a filename or offers conversion without a decoder', () => {
  clipboard()
  vi.stubGlobal('createImageBitmap', undefined)
  for (const type of ['application/octet-stream', 'image/svg+xml', 'image/gif', 'image/apng', 'image/jpeg', 'image/webp'])
    expect(resultActions(output(type))).toBeNull()
})

it('copies a generated QR as just its PNG on the click, without a second decode', async () => {
  const create = document.createElement.bind(document)
  vi.spyOn(document, 'createElement').mockImplementation((name: string) =>
    name === 'canvas' ? new Canvas(1, 1) as unknown as HTMLCanvasElement : create(name))
  const qr = await qrPng(marker, 512, new AbortController().signal)
  const { write, item } = clipboard()
  const { button, status } = controls(output(png, 'qr.png', qr))
  expect(write).not.toHaveBeenCalled()
  button('Copy image').click()
  expect(write).toHaveBeenCalledTimes(1)
  expect(Object.keys(item())).toEqual([png])
  expect(await item()[png]).toBe(qr)
  await vi.waitFor(() => expect(status.textContent).toMatch(/copied/i))
})

it.each(['image/jpeg', 'image/webp'])('writes immediately and supplies %s as a local PNG, releasing both surfaces', async type => {
  const { write, item } = clipboard()
  const { decode, image, drawImage, canvas, converted, encode } = converter()
  const { button, status } = controls(output(type))
  expect(decode).not.toHaveBeenCalled()
  button('Copy image').click()
  expect(write).toHaveBeenCalledTimes(1)
  expect(await item()[png]).toBe(converted)
  expect(drawImage).toHaveBeenCalledOnce()
  expect(encode.mock.calls[0]![1]).toBe(png)
  expect(image.close).toHaveBeenCalledOnce()
  expect(canvas.mock.contexts[0]).toMatchObject({ width: 0, height: 0 })
  await vi.waitFor(() => expect(status.textContent).toMatch(/copied/i))
})

it('handles permission denial before the browser reads the image, drops the conversion and permits retry', async () => {
  const { write } = clipboard()
  const { image, decode } = converter()
  write.mockImplementationOnce(() => { throw new DOMException(marker, 'NotAllowedError') })
  const { el, button, status } = controls(output('image/jpeg'))
  button('Copy image').click()
  await vi.waitFor(() => expect(status.textContent).toMatch(/allow|permission/i))
  expect(status.textContent).toMatch(/download/i)
  expect(el.textContent).not.toContain(marker)
  // Denial can win the race with lazy loading the decoder.
  expect(image.close).toHaveBeenCalledTimes(decode.mock.calls.length)
  button('Copy image').click()
  await vi.waitFor(() => expect(status.textContent).toMatch(/copied/i))
})

it('refuses an oversized conversion before allocating a canvas', async () => {
  clipboard()
  const { image, canvas } = converter(5000, 5000)
  const { el, button, status } = controls(output('image/jpeg'))
  button('Copy image').click()
  await vi.waitFor(() => expect(status.textContent).toMatch(/download/i))
  expect(el.textContent).not.toContain(marker)
  expect(canvas).not.toHaveBeenCalled()
  expect(image.close).toHaveBeenCalledOnce()
})

it('clearing during encoding rejects the pending image, frees resources and ignores stale clicks', async () => {
  const { write, item } = clipboard()
  const { image, canvas, encode, converted } = converter()
  let finish!: BlobCallback
  encode.mockImplementation(done => { finish = done })
  const controller = new AbortController()
  const { button, status } = controls(output('image/webp'), controller.signal)
  button('Copy image').click()
  await vi.waitFor(() => expect(encode).toHaveBeenCalled())
  controller.abort()
  await expect(item()[png]).rejects.toThrow()
  finish(converted)
  expect(image.close).toHaveBeenCalledOnce()
  expect(canvas.mock.contexts[0]).toMatchObject({ width: 0, height: 0 })
  expect(status.textContent).toBe('')
  button('Copy image').click()
  expect(write).toHaveBeenCalledOnce()
})

it('checks the real file, then synchronously shares only the newly named file after another check', async () => {
  const canShare = vi.fn((_data: ShareData) => true)
  const share = vi.fn(async (_data: ShareData) => {})
  vi.stubGlobal('navigator', { canShare, share })
  const file = output('application/pdf', 'original.pdf')
  const { el, button, status } = controls(file)
  document.body.append(el)
  expect(share).not.toHaveBeenCalled()
  expect(canShare.mock.calls[0]![0].files![0]).toMatchObject({ name: file.name, type: file.type, size: file.size })
  file.name = 'renamed.pdf'
  button('Share').focus()
  button('Share').click()
  expect(document.activeElement).toBe(button('Share'))
  button('Share').click()
  expect(share).toHaveBeenCalledOnce()
  const data = share.mock.calls[0]![0]
  expect(data).toBe(canShare.mock.calls[1]![0])
  expect(Object.keys(data)).toEqual(['files'])
  expect(data.files).toHaveLength(1)
  const shared = data.files![0]!
  expect(shared).toBeInstanceOf(File)
  expect(shared.name).toBe(file.name)
  expect(await shared.text()).toBe(marker)
  await vi.waitFor(() => expect(status.textContent).toBe('Share sheet opened.'))
  expect(document.activeElement).toBe(button('Share'))
  canShare.mockReturnValue(false)
  button('Share').click()
  await vi.waitFor(() => expect(status.textContent).toMatch(/download/i))
  expect(share).toHaveBeenCalledOnce()
})

it('treats native share cancellation normally, explains rejection and detaches on clear', async () => {
  const share = vi.fn().mockRejectedValueOnce(new DOMException(marker, 'AbortError')).mockRejectedValue(new Error(marker))
  vi.stubGlobal('navigator', { canShare: () => true, share })
  const controller = new AbortController()
  const { button, status, el } = controls(output('application/pdf'), controller.signal)
  button('Share').click()
  await vi.waitFor(() => expect(status.textContent).toMatch(/cancelled/i))
  expect(status.textContent).not.toMatch(/error|download/i)
  button('Share').click()
  await vi.waitFor(() => expect(status.textContent).toMatch(/download/i))
  expect(el.textContent).not.toContain(marker)
  controller.abort()
  button('Share').click()
  expect(share).toHaveBeenCalledTimes(2)
})
