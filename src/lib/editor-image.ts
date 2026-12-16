import { ValidationError } from './errors'
import { normalizeImage } from './image'
import { jpegOrientation } from './jpeg'
import type { ImageInput } from './pdf-images'

// Main-thread image preparation for the editor and the image watermark.
// normalizeImage() keeps a JPEG's bytes as-is except for mirrored EXIF
// orientations, but a JPEG rotated 90/180/270 degrees by EXIF would then be
// drawn sideways in the PDF. Those are redrawn upright to PNG here (the
// browser's decoder applies the orientation); if redraw is impossible the
// original is kept and `rotated` reports it so the caller can warn.

export async function prepareEditorImage(file: Blob, o: { onRotatedKept?: () => void } = {}): Promise<ImageInput> {
  const image = await normalizeImage(file)
  if (image.type !== 'image/jpeg') return image
  const orientation = jpegOrientation(image.bytes)
  if (orientation === 1) return image
  try {
    const bmp = await createImageBitmap(file, { imageOrientation: 'from-image' })
    try {
      const c = new OffscreenCanvas(bmp.width, bmp.height)
      c.getContext('2d')!.drawImage(bmp, 0, 0)
      const blob = await c.convertToBlob({ type: 'image/png' })
      return { bytes: new Uint8Array(await blob.arrayBuffer()), type: 'image/png' }
    } finally { bmp.close() }
  } catch {
    o.onRotatedKept?.()
    return image
  }
}

export const IMAGE_FILE_HINT = 'Choose a PNG or JPEG image. Other images your browser can open are converted to PNG.'
export { ValidationError }
