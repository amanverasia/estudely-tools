import { Canvas, ImageData, loadImage } from '@napi-rs/canvas'
import { afterEach, expect, it, vi } from 'vitest'
import { canvasCodec } from './canvas-codec'

afterEach(() => { vi.unstubAllGlobals() })

it('converts a resized image to grayscale including the last partial strip', async () => {
  // The Node canvas uses `mime` where the browser API takes `type`.
  function TestCanvas(w: number, h: number) {
    const canvas = new Canvas(w, h)
    const encode = canvas.convertToBlob.bind(canvas)
    return Object.assign(canvas, { convertToBlob: ({ type, quality }: ImageEncodeOptions) => encode({ mime: type, quality }) })
  }
  vi.stubGlobal('OffscreenCanvas', TestCanvas)
  vi.stubGlobal('ImageData', ImageData)
  vi.stubGlobal('createImageBitmap', vi.fn())
  const data = new Uint8ClampedArray(16 * 260 * 4)
  for (let i = 0; i < data.length; i += 4) data[i] = data[i + 3] = 255
  const result = await canvasCodec()!.recode({ kind: 'rgba', width: 16, height: 260, data },
    { width: 8, height: 130, quality: 0.9, grayscale: true })
  const jpeg = await loadImage(result!.jpeg)
  expect([jpeg.width, jpeg.height]).toEqual([8, 130])
  const ctx = new Canvas(8, 130).getContext('2d')
  ctx.drawImage(jpeg, 0, 0)
  for (const y of [0, 129]) {
    const rgb = [...ctx.getImageData(4, y, 1, 1).data.slice(0, 3)]
    expect(Math.max(...rgb) - Math.min(...rgb)).toBeLessThan(3)
    expect(rgb[0]).toBeGreaterThan(48)
    expect(rgb[0]).toBeLessThan(60)
  }
})

it('releases the decoded bitmap if the output canvas cannot be allocated', async () => {
  const close = vi.fn()
  const bitmap = vi.fn(async () => ({ width: 4, height: 2, close }))
  vi.stubGlobal('createImageBitmap', bitmap)
  vi.stubGlobal('OffscreenCanvas', class { constructor() { throw new Error('allocation') } })
  const source = { kind: 'jpeg' as const, width: 4, height: 2, orientation: 1, bytes: new Uint8Array(1) }
  const codec = canvasCodec()!
  expect(await codec.recode(source, { width: 1_000_000, height: 1, quality: 0.7 })).toBeNull()
  expect(bitmap).not.toHaveBeenCalled()
  await expect(codec.recode(source, { width: 4, height: 2, quality: 0.7 })).rejects.toThrow('allocation')
  expect(close).toHaveBeenCalledOnce()
})
