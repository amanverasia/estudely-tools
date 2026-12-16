// @vitest-environment jsdom
import { readFileSync } from 'node:fs'
import { Canvas, ImageData, loadImage } from '@napi-rs/canvas'
import { afterEach, expect, it, vi } from 'vitest'
import { CancelledError } from '../lib/errors'
import setup from './background'
import { loadMatteModel } from './background-client'
import { matte, type MatteInput, type MatteMessage } from './background-matte'
import type { Run } from './types'

const marker = 'ESDY-LEAK-7f3a9c'
const table = readFileSync('public/models/matte.json', 'utf8')

afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals() })

function tool() {
  const lifetime = new AbortController(), job = new AbortController()
  const options = document.createElement('div')
  document.body.append(options)
  const image = new Canvas(64, 40)
  const g = image.getContext('2d')
  g.fillStyle = '#ffffff'; g.fillRect(0, 0, 64, 40)
  g.fillStyle = '#808080'; g.fillRect(10, 6, 44, 28)
  g.fillStyle = '#000000'; g.fillRect(11, 7, 42, 26)
  g.fillStyle = '#ffffff'; g.fillRect(22, 12, 20, 16)
  const file = new File([new Uint8Array(image.toBuffer('image/png'))], `${marker}.png`, { type: 'image/png' })
  const operation = setup({ id: 'background', options, signal: lifetime.signal, changed: vi.fn(), text: document.createElement('textarea') })
  const ctx: Run = { files: [file], text: '', signal: job.signal, ops: {} as Run['ops'], progress: vi.fn(), note: vi.fn(), detail: vi.fn() }
  operation.selection?.(ctx.files)
  return { operation, ctx, options, job, lifetime }
}

function browser() {
  const request = vi.fn().mockImplementation(async () => new Response(table))
  vi.stubGlobal('fetch', request)
  const close = vi.fn()
  const decode = vi.fn(async (file: Blob) => Object.assign(await loadImage(Buffer.from(await file.arrayBuffer())), { close }))
  vi.stubGlobal('createImageBitmap', decode)
  vi.stubGlobal('ImageData', ImageData)
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(function (this: HTMLCanvasElement) {
    return new Canvas(this.width, this.height).getContext('2d') as unknown as CanvasRenderingContext2D
  })
  const terminate = vi.fn()
  vi.stubGlobal('Worker', class {
    terminate = terminate
    onmessage?: (event: { data: MatteMessage }) => void
    postMessage(input: MatteInput) {
      const result = matte(input, progress => this.onmessage?.({ data: { progress } }))
      this.onmessage?.({ data: result })
    }
  })
  return { request, decode, close, terminate }
}

async function readPng(blob: Blob) {
  const decoded = await loadImage(Buffer.from(await blob.arrayBuffer()))
  const g = new Canvas(decoded.width, decoded.height).getContext('2d')
  g.drawImage(decoded, 0, 0)
  return (x: number) => g.getImageData(x, 20, 1, 1).data[3]!
}

it('requires opt-in, uses a fixed asset request and re-encodes the original offline on refinement', async () => {
  const { request, decode, close, terminate } = browser()
  const { operation, ctx, options, lifetime } = tool()
  expect(options.textContent).toContain('about 2 KB')
  expect(operation.validate?.()).toMatch(/model/)
  await expect(operation.run(ctx)).rejects.toThrow(/model/)
  expect(decode).not.toHaveBeenCalled()
  options.querySelector<HTMLInputElement>('.matte-model input')!.click()
  expect(request).not.toHaveBeenCalled()
  expect(operation.validate?.()).toBeUndefined()
  const [first] = await operation.run(ctx)
  expect(request).toHaveBeenCalledExactlyOnceWith('/models/matte.json', {
    mode: 'same-origin', credentials: 'omit', redirect: 'error', cache: 'no-cache', signal: ctx.signal,
  })
  expect(first?.type).toBe('image/png')
  const alpha = await readPng(first!.bytes as Blob)
  expect(alpha(3)).toBe(0)
  expect(alpha(10)).toBeGreaterThan(115)
  expect(alpha(10)).toBeLessThan(140)
  expect(alpha(14)).toBe(255)
  expect(alpha(32)).toBe(255)
  expect(ctx.progress).toHaveBeenCalledWith('Tracing the edges…', 60, 100)
  request.mockRejectedValue(new Error('offline'))
  options.querySelector<HTMLInputElement>('input[type=checkbox]')!.click()
  const [second] = await operation.run({ ...ctx, signal: new AbortController().signal })
  expect((await readPng(second!.bytes as Blob))(32)).toBe(0)
  expect(request).toHaveBeenCalledTimes(1)
  expect(close).toHaveBeenCalledTimes(2)
  expect(terminate).not.toHaveBeenCalled()
  lifetime.abort()
  expect(terminate).toHaveBeenCalledOnce()
})

it('cancels the pending fetch, rejects corrupt or absent weights and never exposes a raw error', async () => {
  const { request, decode } = browser()
  const { operation, ctx, options, job } = tool()
  request.mockImplementationOnce((_url, { signal }) => new Promise((_resolve, reject) => {
    signal.addEventListener('abort', () => reject(new Error(marker)))
  }))
  options.querySelector<HTMLInputElement>('.matte-model input')!.click()
  const loading = operation.run(ctx)
  job.abort()
  await expect(loading).rejects.toThrow(CancelledError)
  expect(decode).not.toHaveBeenCalled()
  const invalid = JSON.parse(table)
  invalid.alpha[6][13] = 256
  request.mockRejectedValueOnce(new Error(marker))
    .mockResolvedValueOnce(new Response('', { status: 404 }))
    .mockResolvedValueOnce(new Response(JSON.stringify(invalid)))
    .mockResolvedValueOnce(new Response('<html>'))
  for (let i = 0; i < 4; i++) {
    const pending = loadMatteModel(new AbortController().signal)
    await expect(pending).rejects.toThrow(/Reconnect/)
    await expect(pending).rejects.not.toThrow(marker)
  }
})

it('terminates inference on cancel and ignores a late result, then retries with the loaded model', async () => {
  const { request } = browser()
  const working = Worker
  const terminate = vi.fn()
  let finish!: () => void
  vi.stubGlobal('Worker', class {
    terminate = terminate
    onmessage?: (event: { data: MatteMessage }) => void
    postMessage(input: MatteInput) {
      const callback = this.onmessage!
      finish = () => callback({ data: matte(input) })
    }
  })
  const { ctx, options, job, operation, lifetime } = tool()
  options.querySelector<HTMLInputElement>('.matte-model input')!.click()
  const running = operation.run(ctx)
  await vi.waitFor(() => expect(finish).toBeTypeOf('function'))
  job.abort()
  finish()
  await expect(running).rejects.toThrow(CancelledError)
  expect(terminate).toHaveBeenCalledOnce()
  expect(ctx.detail).not.toHaveBeenCalled()
  vi.stubGlobal('Worker', working)
  const retry = await operation.run({ ...ctx, signal: new AbortController().signal })
  expect(retry[0]?.type).toBe('image/png')
  expect(request).toHaveBeenCalledOnce()
  lifetime.abort()
})

it('explains missing capabilities and avoids the asset request', async () => {
  const { request } = browser()
  vi.stubGlobal('Worker', undefined)
  const { operation, ctx } = tool()
  expect(operation.validate?.()).toContain('unavailable')
  await expect(operation.run(ctx)).rejects.toThrow(/module workers/)
  expect(request).not.toHaveBeenCalled()
})
