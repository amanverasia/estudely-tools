import { identify, read } from '../utilities/files-data'
import { bitmap, contain, draw, size } from '../utilities/pixels'
import { abortable } from './abortable'
import { withBatchRenderer } from './batch-render'
import { ValidationError } from './errors'
import { MiB } from './file-limits'
import { imageDimensions } from './inspection-image'

// createImageBitmap is not interruptible. A switch can discard a pending
// decode, but wait for its bitmap to close before starting another one.
function imageCanvas(blob: Blob, signal: AbortSignal) {
  return withBatchRenderer(signal, async () => {
    const image = await bitmap(blob, signal)
    try {
      signal.throwIfAborted()
      const src = size(image.width, image.height)
      return draw(image, { ...src, x: 0, y: 0 }, contain(src, { width: 800, height: 800 }, false), true).canvas
    } finally { image.close() }
  })
}

// Read only after an explicit click. Use the actual raster header, including
// when a packet check found a mismatch between the bytes and the file label.
export async function scanQualityCanvas(file: File, number: number, signal: AbortSignal, onPages: (total: number) => void) {
  signal.throwIfAborted()
  if (file.size > 16 * MiB) throw new ValidationError('Skipped. Choose an image of 16 MiB or less or a PDF of 8 MiB or less.')
  const format = await identify(file, signal)
  let canvas: HTMLCanvasElement
  if (format === 'PDF') {
    if (file.size > 8 * MiB) throw new ValidationError('Skipped. Choose a PDF of 8 MiB or less.')
    const { scanQualityPage } = await abortable(import('./scan-quality-pdf'), signal)
    canvas = await withBatchRenderer(signal, async () => {
      const bytes = new Uint8Array(await read(file, signal))
      if (bytes.length !== file.size) throw new Error('Incomplete PDF')
      return scanQualityPage(bytes, number, signal, onPages)
    })
  } else {
    const mime = format === 'JPEG' ? 'image/jpeg' : format === 'PNG' ? 'image/png' : format === 'WebP' ? 'image/webp' : undefined
    if (!mime || number !== 1) throw new ValidationError('Skipped. Choose a JPEG, PNG, WebP or PDF.')
    const header = await read(file.slice(0, 256 * 1024), signal)
    const src = imageDimensions(format, header)
    if (!src) throw new ValidationError('Skipped. The image dimensions could not be checked before opening it.')
    try { size(src.width, src.height) }
    catch { throw new ValidationError('Skipped. Use a smaller image within 16,384 pixels per side and 16.7 megapixels in total.') }
    canvas = await imageCanvas(file.slice(0, file.size, mime), signal)
  }
  // The control owns one visible sample until close, replacement or abort.
  const release = () => { canvas.width = canvas.height = 0 }
  if (signal.aborted) { release(); signal.throwIfAborted() }
  signal.addEventListener('abort', release, { once: true })
  return canvas
}
