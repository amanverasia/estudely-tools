import { getDocument, GlobalWorkerOptions, PasswordResponses, type PDFDocumentProxy } from 'pdfjs-dist'
import workerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url'
import { MiB } from './file-limits'
import { openWith } from './open-pdf'
import { RecordingBinaryDataFactory } from './pdfjs-data'

GlobalWorkerOptions.workerSrc = workerUrl

// No shared worker: the loading task owns this worker and destroys it on
// cancellation or after page one. Bound embedded images as well as the final
// canvas, and refuse incomplete renders rather than silently omitting a scan.
export function openPdf(bytes: Uint8Array, _password?: string, signal?: AbortSignal) {
  return openWith<PDFDocumentProxy>({ getDocument, PasswordResponses }, bytes, undefined, {
    verbosity: 0, maxImageSize: 16_777_216, canvasMaxAreaInBytes: 4 * MiB, stopAtErrors: true,
    useWorkerFetch: false, BinaryDataFactory: RecordingBinaryDataFactory, disableFontFace: true, useSystemFonts: true,
  }, signal)
}
