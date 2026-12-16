import { CancelledError } from './errors'
import type { RgbaImage } from './scan-pixels'

// Browser-only glue between Blobs and the pure operations in scan-pixels.ts:
// decode a picture to pixels (respecting EXIF orientation, like image.ts
// does for Images to PDF), and encode pixels back to a Blob. Unit tests
// mock this module; the pixel work itself is tested in scan-pixels.test.ts.

function canvas(w: number, h: number): [HTMLCanvasElement, CanvasRenderingContext2D] {
  const c = document.createElement('canvas')
  c.width = w; c.height = h
  return [c, c.getContext('2d', { alpha: false })!]
}

/** Decodes an image Blob to RGBA pixels, scaled down to `maxDim` px on the longest side when given. */
export async function decodeImage(blob: Blob, maxDim?: number, signal?: AbortSignal): Promise<RgbaImage> {
  if (signal?.aborted) throw new CancelledError()
  let bmp: ImageBitmap
  try {
    bmp = await createImageBitmap(blob, { imageOrientation: 'from-image' })
  } catch {
    if (signal?.aborted) throw new CancelledError()
    bmp = await createImageBitmap(blob)
  }
  try {
    if (signal?.aborted) throw new CancelledError()
    const scale = maxDim ? Math.min(1, maxDim / Math.max(bmp.width, bmp.height)) : 1
    const w = Math.max(1, Math.round(bmp.width * scale)), h = Math.max(1, Math.round(bmp.height * scale))
    const [c, ctx] = canvas(w, h)
    try {
      ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, w, h)
      ctx.drawImage(bmp, 0, 0, w, h)
      return { width: w, height: h, data: ctx.getImageData(0, 0, w, h).data }
    } finally { c.width = c.height = 0 }
  } finally {
    bmp.close()
  }
}

async function encode(c: HTMLCanvasElement, type: string, quality?: number): Promise<Blob> {
  const blob = await new Promise<Blob | null>(res => c.toBlob(res, type, quality))
  if (!blob) throw new Error('encode')
  return blob
}

/** The worker transfers the entire pixel buffer back; do not copy it again. */
export async function encodeImage(img: RgbaImage, type: 'image/png' | 'image/jpeg', quality?: number): Promise<Blob> {
  const [c, ctx] = canvas(img.width, img.height)
  try {
    ctx.putImageData(new ImageData(img.data as Uint8ClampedArray<ArrayBuffer>, img.width, img.height), 0, 0)
    return await encode(c, type, quality)
  } finally { c.width = c.height = 0 }
}

/** OCR only tries quarter turns; canvas can do them without copying or
 * interpolating millions of individual pixels on the main thread. */
export async function rotateImageBlob(blob: Blob, degCW: number): Promise<Blob> {
  const bmp = await createImageBitmap(blob)
  try {
    const sideways = degCW % 180 !== 0
    const [c, ctx] = sideways ? canvas(bmp.height, bmp.width) : canvas(bmp.width, bmp.height)
    try {
      ctx.translate(c.width / 2, c.height / 2)
      ctx.rotate(degCW * Math.PI / 180)
      ctx.drawImage(bmp, -bmp.width / 2, -bmp.height / 2)
      return await encode(c, 'image/png')
    } finally { c.width = c.height = 0 }
  } finally { bmp.close() }
}
