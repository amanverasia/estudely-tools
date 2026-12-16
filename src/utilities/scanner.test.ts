// @vitest-environment jsdom
import { Canvas, ImageData, loadImage } from '@napi-rs/canvas'
import { afterEach, expect, it, vi } from 'vitest'
import { scanner } from './scanner'
import { scannerCamera } from './scanner-camera'
import type { Editor, Run } from './types'

const marker = 'ESDY-LEAK-7f3a9c'
let lifetime: AbortController
function controls() {
  lifetime = new AbortController()
  const options = document.createElement('div')
  document.body.append(options)
  const editor: Editor = { id: 'read-qr', options, text: document.createElement('textarea'), signal: lifetime.signal,
    changed: vi.fn(), acceptFiles: vi.fn() }
  return editor
}

afterEach(() => {
  lifetime?.abort()
  vi.useRealTimers()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

it('lists only recognised native formats and keeps detected text out of details, names and errors', async () => {
  const value = `https://example.invalid/${marker}\n<img src=x>`
  const detect = vi.fn().mockResolvedValueOnce([{ format: 'unknown', rawValue: marker }, { format: 'code_128', rawValue: value }])
    .mockRejectedValueOnce(new Error(marker))
  vi.stubGlobal('BarcodeDetector', class {
    static async getSupportedFormats() { return ['qr_code', 'code_128', 'itf', marker] }
    detect = detect
  })
  const create = document.createElement.bind(document)
  vi.spyOn(document, 'createElement').mockImplementation((name: string) =>
    name === 'canvas' ? new Canvas(1, 1) as unknown as HTMLCanvasElement : create(name))
  vi.stubGlobal('ImageData', ImageData)
  vi.stubGlobal('createImageBitmap', async (file: Blob) =>
    Object.assign(await loadImage(Buffer.from(await file.arrayBuffer())), { close() {} }))
  const editor = controls()
  const op = scanner(editor)
  const blank = new Canvas(160, 100)
  const file = new File([new Uint8Array(blank.toBuffer('image/png'))], `${marker}.png`, { type: 'image/png' })
  const detail = vi.fn()
  const ctx: Run = { files: [file], text: '', ops: {} as Run['ops'], signal: editor.signal, detail, note: vi.fn(), progress: vi.fn() }
  const [output] = await op.run(ctx)
  expect(detect).toHaveBeenCalledWith(expect.objectContaining({ width: 160, height: 100 }))
  expect(editor.options.textContent).toContain('Code 128, ITF')
  expect(editor.options.textContent).not.toContain(marker)
  expect(detail.mock.calls[0]![0].textContent).toBe('Symbology: Code 128')
  expect(output!.name).toBe('barcode-content.txt')
  expect(await (output!.bytes as Blob).text()).toBe(value)
  const failed = op.run(ctx)
  await expect(failed).rejects.toThrow('No code found')
  await expect(failed).rejects.not.toThrow(marker)
})

function stream() {
  const tracks = [0, 1].map(() => Object.assign(new EventTarget(), { stop: vi.fn() }))
  return { getTracks: () => tracks }
}

function cameraDevice(getUserMedia: () => Promise<ReturnType<typeof stream>>) {
  vi.stubGlobal('navigator', { mediaDevices: { getUserMedia } })
  vi.spyOn(HTMLMediaElement.prototype, 'play').mockResolvedValue(undefined)
  vi.spyOn(HTMLVideoElement.prototype, 'videoWidth', 'get').mockReturnValue(1920)
  vi.spyOn(HTMLVideoElement.prototype, 'videoHeight', 'get').mockReturnValue(1080)
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({
    drawImage: vi.fn(), getImageData: vi.fn(() => new ImageData(160, 100)),
  } as unknown as CanvasRenderingContext2D)
}

function camera(getUserMedia: () => Promise<ReturnType<typeof stream>>) {
  cameraDevice(getUserMedia)
  const editor = controls()
  const scan = vi.fn().mockResolvedValue(undefined)
  const capture = vi.fn()
  scannerCamera(editor, scan, capture)
  const video = editor.options.querySelector('video')!
  const toggle = editor.options.querySelector('button')!
  const message = editor.options.querySelector('[role=status]')!
  return { scan, capture, video, toggle, message }
}

it('submits the matching still through file selection without a second native detection or a stale result', async () => {
  const granted = stream()
  cameraDevice(async () => granted)
  vi.stubGlobal('ImageData', ImageData)
  const detect = vi.fn().mockResolvedValueOnce([{ format: 'code_39', rawValue: marker }])
  vi.stubGlobal('BarcodeDetector', class {
    static async getSupportedFormats() { return ['code_39'] }
    detect = detect
  })
  vi.spyOn(HTMLCanvasElement.prototype, 'toBlob').mockImplementation(done => done(new Blob(['still'], { type: 'image/png' })))
  const editor = controls()
  const form = document.createElement('form')
  document.body.append(form)
  form.append(editor.options)
  const submit = vi.fn((event: Event) => event.preventDefault())
  form.addEventListener('submit', submit)
  const ctx: Run = { files: [], text: '', ops: {} as Run['ops'], signal: editor.signal, detail: vi.fn(), note: vi.fn(), progress: vi.fn() }
  editor.acceptFiles = files => { ctx.files = files; op.selection?.(files) }
  const op = scanner(editor)
  form.querySelector('button')!.click()
  await vi.waitFor(() => expect(submit).toHaveBeenCalledOnce())
  expect(ctx.files).toMatchObject([{ name: 'camera.png', type: 'image/png' }])
  for (const track of granted.getTracks()) expect(track.stop).toHaveBeenCalledOnce()
  const [out] = await op.run(ctx)
  expect(await (out!.bytes as Blob).text()).toBe(marker)
  expect(detect).toHaveBeenCalledOnce()
  editor.acceptFiles([new File(['other'], 'camera.png', { type: 'image/png' })])
  await expect(op.run(ctx)).rejects.toThrow('Choose a photo')
})

it.each(['NotAllowedError', 'NotFoundError', 'NotReadableError'])('handles %s safely and permits retry', async name => {
  const request = vi.fn().mockRejectedValue(new DOMException(marker, name))
  const { toggle, video, message } = camera(request)
  expect(request).not.toHaveBeenCalled()
  toggle.click()
  await vi.waitFor(() => expect(message.textContent).toMatch(/select an image/i))
  expect(message.textContent).not.toContain(marker)
  expect(video.hidden).toBe(true)
  expect(toggle.textContent).toBe('Start camera')
  toggle.click()
  expect(request).toHaveBeenCalledTimes(2)
})

it('stops late grants without disconnecting a newer session, then releases all tracks on pagehide', async () => {
  const old = stream(), current = stream()
  let grant!: (value: typeof old) => void
  const request = vi.fn().mockImplementationOnce(() => new Promise(resolve => { grant = resolve })).mockResolvedValue(current)
  const { video, toggle } = camera(request)
  toggle.click()
  toggle.click()
  toggle.click()
  await vi.waitFor(() => expect(video.srcObject).toBe(current))
  grant(old)
  await vi.waitFor(() => { for (const track of old.getTracks()) expect(track.stop).toHaveBeenCalledOnce() })
  expect(video.srcObject).toBe(current)
  for (const track of current.getTracks()) expect(track.stop).not.toHaveBeenCalled()
  window.dispatchEvent(new Event('pagehide'))
  expect(video.srcObject).toBeNull()
  for (const track of current.getTracks()) expect(track.stop).toHaveBeenCalledOnce()
})

it('stops a grant that arrives after editor teardown before playing or scanning anything', async () => {
  const granted = stream()
  const { toggle, scan } = camera(async () => granted)
  toggle.click()
  lifetime.abort()
  await vi.waitFor(() => { for (const track of granted.getTracks()) expect(track.stop).toHaveBeenCalledOnce() })
  expect(HTMLMediaElement.prototype.play).not.toHaveBeenCalled()
  expect(scan).not.toHaveBeenCalled()
})

it('stops an unmatched scan on timeout and cancels any further work', async () => {
  vi.useFakeTimers()
  const granted = stream()
  const { toggle, scan, capture, video, message } = camera(async () => granted)
  toggle.click()
  await vi.advanceTimersByTimeAsync(20_000)
  expect(scan.mock.calls.length).toBeGreaterThan(1)
  expect(message.textContent).toContain('No code found')
  expect(video.srcObject).toBeNull()
  for (const track of granted.getTracks()) expect(track.stop).toHaveBeenCalledOnce()
  expect(capture).not.toHaveBeenCalled()
  expect(vi.getTimerCount()).toBe(0)
})

it('stops immediately on a match and discards the still if cleared during encoding', async () => {
  const granted = stream()
  const { toggle, scan, capture } = camera(async () => granted)
  scan.mockResolvedValue({ format: 'QR code', value: marker })
  let finish!: BlobCallback
  const encode = vi.spyOn(HTMLCanvasElement.prototype, 'toBlob').mockImplementation(done => { finish = done })
  toggle.click()
  await vi.waitFor(() => expect(encode).toHaveBeenCalledOnce())
  for (const track of granted.getTracks()) expect(track.stop).toHaveBeenCalledOnce()
  lifetime.abort()
  finish(new Blob([marker], { type: 'image/png' }))
  await Promise.resolve()
  await Promise.resolve()
  expect(capture).not.toHaveBeenCalled()
  for (const track of granted.getTracks()) expect(track.stop).toHaveBeenCalledOnce()
})
