import type { ImageInput } from './pdf-images'
import { ValidationError } from './errors'
import { jpegOrientation } from './jpeg'
import { jpegDensity, pngDensity } from './image-density'

// PNG and JPEG embed directly (lossless). Anything else the browser can
// decode (WebP, GIF, BMP, AVIF, HEIC on Safari) is redrawn to PNG locally.
export async function normalizeImage(file: Blob | Uint8Array, o: { type?: string; onMirrorLost?: () => void } = {}): Promise<ImageInput> {
  const bytes = file instanceof Uint8Array ? file : new Uint8Array(await file.arrayBuffer())
  // PDF tools already hold the input bytes. Only the browser decoder needs a Blob.
  const source = () => file instanceof Uint8Array ? new Blob([file as BlobPart], { type: o.type }) : file
  const sig = (n: number[]) => n.every((v, i) => bytes[i] === v)
  if (sig([0xff, 0xd8, 0xff])) {
    // Mirrored EXIF orientations (2, 4, 5, 7) can't be shown by rotating alone, so
    // the browser redraws them upright (PNG). If it can't, the JPEG is kept with the
    // nearest rotation (so it stays mirrored) and the caller is told through onMirrorLost.
    if ([2, 4, 5, 7].includes(jpegOrientation(bytes))) {
      try { return await redraw(source()) } catch { o.onMirrorLost?.() /* keep the plain JPEG, and say so */ }
    }
    return { bytes, type: 'image/jpeg', dpi: jpegDensity(bytes) ?? undefined }
  }
  if (sig([0x89, 0x50, 0x4e, 0x47])) return { bytes, type: 'image/png', dpi: pngDensity(bytes) ?? undefined }
  try { return await redraw(source()) } catch {
    throw new ValidationError('This browser can’t read one of the images. Use JPEG or PNG. HEIC photos only open in Safari.')
  }
}

async function redraw(file: Blob): Promise<ImageInput> {
  const bmp = await createImageBitmap(file, { imageOrientation: 'from-image' })
  let c: OffscreenCanvas
  try {
    c = new OffscreenCanvas(bmp.width, bmp.height)
    c.getContext('2d')!.drawImage(bmp, 0, 0)
  } finally { bmp.close() }
  return { bytes: new Uint8Array(await (await c.convertToBlob({ type: 'image/png' })).arrayBuffer()), type: 'image/png' }
}
