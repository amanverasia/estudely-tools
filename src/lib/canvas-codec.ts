import { swapsAxes, undoOrientation } from './jpeg'
import { fitsImageCanvas, MAX_DECODE_PIXELS, type ImageCodec, type SourceImage } from './pdf-compress'

// The browser's own image decoder and JPEG encoder, used inside the ops worker
// through OffscreenCanvas (Chrome, Firefox 105+, Safari 16.4+). Returns null
// where OffscreenCanvas is missing, so compression then only rewrites the file.
export function canvasCodec(): ImageCodec | null {
  if (typeof OffscreenCanvas === 'undefined' || typeof createImageBitmap !== 'function') return null
  return {
    async recode(src: SourceImage, o) {
      const big = !fitsImageCanvas(src.width, src.height)
      if (!fitsImageCanvas(o.width, o.height) || src.width * src.height > MAX_DECODE_PIXELS) return null
      if (big && (src.kind !== 'jpeg' || src.orientation !== 1)) return null
      let source: ImageBitmap | OffscreenCanvas | undefined
      let out: OffscreenCanvas | undefined
      try {
        if (src.kind === 'jpeg') {
          // Keep the PDF's own /ColorSpace. The decoder does apply EXIF
          // orientation, which is undone below to recover the stored layout.
          source = await createImageBitmap(new Blob([src.bytes as BlobPart], { type: 'image/jpeg' }), {
            colorSpaceConversion: 'none',
            ...(big ? { resizeWidth: o.width, resizeHeight: o.height, resizeQuality: 'high' as const } : {}),
          })
        } else {
          source = new OffscreenCanvas(src.width, src.height)
          const ctx = source.getContext('2d')
          if (!ctx) return null
          ctx.putImageData(new ImageData(src.data as Uint8ClampedArray<ArrayBuffer>, src.width, src.height), 0, 0)
        }
        // A decoder that disagrees with the PDF's own size is not trusted. A quarter-turn orientation
        // arrives with width and height swapped, which also shows that the decoder applied it.
        const turn = src.kind === 'jpeg' ? src.orientation : 1
        const [dw, dh] = big ? [o.width, o.height] : swapsAxes(turn) ? [src.height, src.width] : [src.width, src.height]
        if (source.width !== dw || source.height !== dh) return null
        out = new OffscreenCanvas(o.width, o.height)
        const ctx = out.getContext('2d', { alpha: false, willReadFrequently: !!o.grayscale })
        if (!ctx) return null
        ctx.imageSmoothingEnabled = true
        ctx.imageSmoothingQuality = 'high'
        // Scale the stored layout to the output size, then undo the orientation the decoder applied.
        const [sw, sh] = big ? [o.width, o.height] : [src.width, src.height]
        ctx.setTransform(o.width / sw, 0, 0, o.height / sh, 0, 0)
        ctx.transform(...undoOrientation(turn, sw, sh))
        ctx.drawImage(source, 0, 0)
        if (o.grayscale) {
          // Process strips so a large photo does not require another full RGBA canvas.
          for (let y = 0; y < o.height; y += 128) {
            const strip = ctx.getImageData(0, y, o.width, Math.min(128, o.height - y))
            const d = strip.data
            for (let i = 0; i < d.length; i += 4) {
              const grey = 0.2126 * d[i]! + 0.7152 * d[i + 1]! + 0.0722 * d[i + 2]!
              d[i] = d[i + 1] = d[i + 2] = Math.round(grey)
            }
            ctx.putImageData(strip, 0, y)
          }
        }
        const blob = await out.convertToBlob({ type: 'image/jpeg', quality: o.quality })
        if (blob.type !== 'image/jpeg') return null
        return { jpeg: new Uint8Array(await blob.arrayBuffer()), width: o.width, height: o.height }
      } finally {
        if (source && 'close' in source) source.close()
        else if (source) source.width = source.height = 0
        if (out) out.width = out.height = 0
      }
    },
  }
}
