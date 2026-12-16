import { AnnotationMode, getDocument, GlobalWorkerOptions, OPS, PasswordResponses, PDFWorker, Util, type PDFDocumentProxy, type PDFPageProxy } from 'pdfjs-dist'
import workerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url'
import { abortable } from './abortable'
import { CancelledError, EncryptedPdfError } from './errors'
import { openWith } from './open-pdf'
import { RecordingBinaryDataFactory } from './pdfjs-data'

GlobalWorkerOptions.workerSrc = workerUrl

const area = (rect: number[]) => (rect[2]! - rect[0]!) * (rect[3]! - rect[1]!)

interface DrawingChunk {
  fnArray: number[]
  argsArray: (unknown[] | null)[]
  lastChunk: boolean
}

// PDF.js 6.4.299 exposes a stream for text but buffers the whole page in
// getOperatorList. Use the same worker stream as PDFPageProxy._pumpOperatorList
// without the accumulating page cache. These pages are never edited or remapped.
// If the pinned transport changes, skip sampling rather than falling back to
// collecting a whole list. The integration tests exercise the real transport.
function drawingStream(page: PDFPageProxy): ReadableStream<DrawingChunk> {
  const transport = page._transport
  const { renderingIntent, cacheKey } = transport.getRenderingIntent('display', AnnotationMode.DISABLE, null, false, true)
  if (!Number.isInteger(page._id) || !Number.isInteger(renderingIntent) || typeof cacheKey !== 'string')
    throw new Error('Unavailable PDF drawing stream')
  const pageIndex = page.pageNumber - 1
  return transport.messageHandler.sendWithStream('GetOperatorList', {
    pageId: pageIndex, pageIndex, pageProxyId: page._id, intent: renderingIntent, cacheKey,
  })
}

async function* drawingChunks(stream: ReadableStream<DrawingChunk>, signal: AbortSignal) {
  const reader = stream.getReader()
  let remaining = 10_000, last = false
  try {
    while (true) {
      const { value, done } = await abortable(reader.read(), signal)
      if (done) {
        if (!last) throw new Error('Incomplete PDF page')
        return
      }
      const { fnArray, argsArray, lastChunk } = value
      if (last || typeof lastChunk !== 'boolean' || !Array.isArray(fnArray) || !Array.isArray(argsArray)
        || fnArray.length !== argsArray.length || (!lastChunk && !fnArray.length)) throw new Error('Invalid PDF drawing stream')
      remaining -= fnArray.length
      if (remaining < 0) throw new Error('Complex PDF page')
      last = lastChunk
      yield value
    }
  } finally {
    // Early text, overflow and cancellation all stop the producer. Its cancel
    // acknowledgement may never arrive once the disposable worker is torn down.
    if (!last) void reader.cancel(new CancelledError()).catch(() => {})
    reader.releaseLock()
  }
}

// A resource dictionary alone can include unused images. Look for a real image
// draw at page scale and reject even invisible text layers. No text is retained.
export async function imagePage(view: number[], stream: ReadableStream<DrawingChunk>, signal: AbortSignal) {
  const threshold = area(view) / 2
  const stack: number[][] = []
  const identity = [1, 0, 0, 1, 0, 0]
  let matrix = identity, image = false
  for await (const { fnArray, argsArray } of drawingChunks(stream, signal)) {
    for (const [i, op] of fnArray.entries()) {
      if (op === OPS.beginText || op === OPS.showText) return false
      if (op === OPS.save || op === OPS.paintFormXObjectBegin) {
        stack.push(matrix)
        const form = op === OPS.paintFormXObjectBegin && argsArray[i]?.[0]
        if (form) matrix = Util.transform(matrix, form)
      } else if (op === OPS.restore || op === OPS.paintFormXObjectEnd) matrix = stack.pop() ?? identity
      else if (op === OPS.transform) matrix = Util.transform(matrix, argsArray[i])
      else if (op === OPS.paintImageXObject || op === OPS.paintInlineImageXObject) {
        // The image paints a unit square. Check both its placed area (the
        // determinant) and the part of its bounding box that overlaps the page.
        const placed = Math.abs(matrix[0]! * matrix[3]! - matrix[1]! * matrix[2]!)
        if (!(threshold > 0 && placed >= threshold)) continue
        const bounds = [Infinity, Infinity, -Infinity, -Infinity]
        Util.axialAlignedBoundingBox([0, 0, 1, 1], matrix, bounds)
        const overlap = Util.intersect(view, bounds)
        if (overlap && area(overlap) >= threshold) image = true
      }
    }
  }
  return image
}

export async function samplePdf(bytes: Uint8Array, parent: AbortSignal) {
  parent.throwIfAborted()
  const signal = AbortSignal.any([parent, AbortSignal.timeout(10_000)])
  // Own this worker so a slow inspection can be terminated without disturbing
  // the shared renderer used by tools. Keep pdf.js diagnostics off for inputs.
  const worker = new PDFWorker({ verbosity: 0 })
  try {
    const doc = await openWith<PDFDocumentProxy>({ getDocument, PasswordResponses }, bytes, undefined, {
      worker, verbosity: 0, stopAtErrors: true, maxImageSize: 12_000_000, canvasMaxAreaInBytes: 4 * 1024 * 1024,
      useWorkerFetch: false, BinaryDataFactory: RecordingBinaryDataFactory, disableFontFace: true, useSystemFonts: true,
    }, signal)
    try {
      // Owner-only encryption can open without a prompt, but editing tools still reject it.
      if (await abortable(doc.getPermissions(), signal) !== null) return 'protected'
      const sample = new Set([1, Math.ceil(doc.numPages / 2), doc.numPages])
      for (const number of sample) {
        signal.throwIfAborted()
        const page = await abortable(doc.getPage(number), signal)
        try {
          if (!await imagePage(page.view, drawingStream(page), signal)) return 'other'
        } finally { page.cleanup() }
      }
      return `${sample.size} of ${doc.numPages} ${doc.numPages === 1 ? 'page' : 'pages'} checked`
    } finally {
      await abortable(doc.loadingTask.destroy(), signal).catch(() => {})
    }
  } catch (error) {
    if (error instanceof EncryptedPdfError) return 'protected'
    throw error
  } finally { worker.destroy() }
}
