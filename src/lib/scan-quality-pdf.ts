import { getDocument, GlobalWorkerOptions, PasswordResponses, PDFWorker, type PDFDocumentProxy } from 'pdfjs-dist'
import workerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url'
import { abortable } from './abortable'
import { EncryptedPdfError } from './errors'
import { MiB } from './file-limits'
import { openWith } from './open-pdf'
import { reviewCanvas } from './page-match-render'
import { RecordingBinaryDataFactory } from './pdfjs-data'

GlobalWorkerOptions.workerSrc = workerUrl

// As for Inspect my files, limit the embedded images as well as the output
// canvas. stopAtErrors rejects oversized images instead of checking a page
// from which pdf.js silently removed part of the scan.
export async function scanQualityPage(bytes: Uint8Array, number: number, signal: AbortSignal, onPages: (total: number) => void) {
  signal.throwIfAborted()
  const worker = new PDFWorker({ verbosity: 0 })
  try {
    const doc = await abortable(openWith<PDFDocumentProxy>({ getDocument, PasswordResponses }, bytes, undefined, {
      worker, verbosity: 0, stopAtErrors: true, maxImageSize: 12_000_000, canvasMaxAreaInBytes: 4 * MiB,
      useWorkerFetch: false, BinaryDataFactory: RecordingBinaryDataFactory, disableFontFace: true, useSystemFonts: true,
    }, signal), signal)
    try {
      if (await abortable(doc.getPermissions(), signal) !== null) throw new EncryptedPdfError()
      signal.throwIfAborted()
      const total = doc.numPages
      if (!Number.isSafeInteger(total) || total < 1) throw new Error('No pages')
      onPages(total)
      if (![1, Math.ceil(total / 2), total].includes(number)) throw new Error('Not a sample page')
      return await reviewCanvas(doc, number, 800, signal)
    } finally {
      await abortable(doc.loadingTask.destroy(), signal).catch(() => {})
    }
  } finally { worker.destroy() }
}
