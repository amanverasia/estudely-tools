import { GlobalWorkerOptions, PDFWorker, getDocument, PasswordResponses, type PDFDocumentProxy } from 'pdfjs-dist'
import workerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url'
import { openWith } from './open-pdf'
import { fitScale } from './fit-scale'
import { CancelledError, MissingResourceError } from './errors'
import { PDFJS_DATA_OPTIONS } from './open-pdf'
import { RecordingBinaryDataFactory, resourceFailureCount, warmCommonResources } from './pdfjs-data'

// Browser-only: the worker URL import does not resolve in Node. Pure sizing
// lives in fit-scale.ts and the open logic in open-pdf.ts so both are unit-tested.
GlobalWorkerOptions.workerSrc = workerUrl

export { fitScale }

// One pdf.js worker for the whole page, started by warmRenderer() and then
// reused by every document. A worker that is already running needs no further
// download of its script, so rendering still works if the network goes away
// after the tool has loaded (spec section 8). Documents are destroyed through
// their loading task; with a caller-supplied worker pdf.js leaves it alive.
let shared: PDFWorker | null = null
function sharedWorker(): PDFWorker {
  if (!shared) {
    const w = shared = new PDFWorker({})
    // A worker that failed to start (e.g. offline cold start) must not be reused.
    w.promise.catch(() => { if (shared === w) shared = null })
  }
  return shared
}

export async function warmRenderer(): Promise<void> {
  await sharedWorker().promise
  void warmCommonResources(PDFJS_DATA_OPTIONS.standardFontDataUrl)
}

export const openPdf = (bytes: Uint8Array, password?: string, signal?: AbortSignal): Promise<PDFDocumentProxy> =>
  openWith<PDFDocumentProxy>({ getDocument: getDocument as never, PasswordResponses }, bytes, password, { worker: sharedWorker(), BinaryDataFactory: RecordingBinaryDataFactory, useWorkerFetch: false }, signal)

async function toBlob(canvas: HTMLCanvasElement | OffscreenCanvas, type: string, quality?: number): Promise<Blob> {
  if ('convertToBlob' in canvas) return canvas.convertToBlob({ type, quality })
  return new Promise((res, rej) => (canvas as HTMLCanvasElement).toBlob(b => (b ? res(b) : rej(new Error('canvas'))), type, quality))
}

export interface RenderedImage { blob: Blob; width: number; height: number }

async function render<T>(
  doc: PDFDocumentProxy, index: number, scaleFor: (w: number, h: number) => number,
  read: (ctx: CanvasRenderingContext2D, widthPt: number) => Promise<T> | T, signal?: AbortSignal,
): Promise<T> {
  if (signal?.aborted) throw new CancelledError()
  const page = await doc.getPage(index + 1)
  const canvas = document.createElement('canvas')
  try {
    if (signal?.aborted) throw new CancelledError()
    const base = page.getViewport({ scale: 1 })
    const viewport = page.getViewport({ scale: scaleFor(base.width, base.height) })
    canvas.width = Math.max(1, Math.floor(viewport.width))
    canvas.height = Math.max(1, Math.floor(viewport.height))
    const ctx = canvas.getContext('2d', { alpha: false })!
    ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, canvas.width, canvas.height)
    const failedBefore = resourceFailureCount()
    const task = page.render({ canvas, canvasContext: ctx, viewport })
    const cancel = () => task.cancel()
    signal?.addEventListener('abort', cancel, { once: true })
    let renderError: unknown
    try { await task.promise } catch (err) { renderError = err }
    finally { signal?.removeEventListener('abort', cancel) }
    if (signal?.aborted) throw new CancelledError()
    // Missing fonts and decoders can cause either a substitution or a failure.
    if (resourceFailureCount() > failedBefore) throw new MissingResourceError('resource')
    if (renderError) throw renderError
    const result = await read(ctx, base.width)
    if (signal?.aborted) throw new CancelledError()
    return result
  } finally {
    canvas.width = canvas.height = 0
    page.cleanup()
  }
}

const image = (type: string, quality?: number) => async ({ canvas }: CanvasRenderingContext2D): Promise<RenderedImage> =>
  ({ blob: await toBlob(canvas, type, quality), width: canvas.width, height: canvas.height })

/** The page as displayed (CropBox, /Rotate applied) plus the pixel size of the image. */
export const renderPageImage = (doc: PDFDocumentProxy, index: number, o: { dpi: number; format: 'image/png' | 'image/jpeg'; quality?: number }, signal?: AbortSignal) =>
  render(doc, index, (w, h) => fitScale(w, h, o.dpi), image(o.format, o.quality), signal)

// Deskew needs raw pixels. Avoid encoding a lossy JPEG and decoding it to
// another full-size canvas just to read the same pixels back.
export const renderPagePixels = (doc: PDFDocumentProxy, index: number, dpi: number, signal: AbortSignal) =>
  render(doc, index, (w, h) => fitScale(w, h, dpi), (ctx, widthPt) => {
    const { width, height } = ctx.canvas
    const { data } = ctx.getImageData(0, 0, width, height)
    return { pixels: { width, height, data }, actualDpi: width * 72 / widthPt }
  }, signal)

export const renderPageToBlob = async (doc: PDFDocumentProxy, index: number, o: { dpi: number; format: 'image/png' | 'image/jpeg'; quality?: number }, signal?: AbortSignal) =>
  (await renderPageImage(doc, index, o, signal)).blob

export const renderThumbnail = async (doc: PDFDocumentProxy, index: number, widthPx: number, signal?: AbortSignal, maxSide = 4096) =>
  (await render(doc, index, (w, h) => Math.min(widthPx * (globalThis.devicePixelRatio || 1) / w, maxSide / Math.max(w, h)), image('image/jpeg', 0.8), signal)).blob
