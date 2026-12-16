import { abortable } from './abortable'
import { CancelledError, EncryptedPdfError, WrongPasswordError, CorruptPdfError } from './errors'

// Minimal structural types so this module needs neither the browser nor the
// legacy pdf.js build; render.ts passes the real getDocument/PasswordResponses.
interface LoadingTask<T> { promise: Promise<T>; destroy(): Promise<void> }
export interface PdfJsLike<T> {
  getDocument(src: Record<string, unknown>): LoadingTask<T>
  PasswordResponses: { INCORRECT_PASSWORD: number }
}

export const PDFJS_DATA_OPTIONS = {
  cMapUrl: '/pdfjs/cmaps/', cMapPacked: true,
  standardFontDataUrl: '/pdfjs/standard_fonts/',
  wasmUrl: '/pdfjs/wasm/',
  iccUrl: '/pdfjs/iccs/',
  enableXfa: false, disableAutoFetch: true, disableStream: true,
}

export async function openWith<T>(lib: PdfJsLike<T>, bytes: Uint8Array, password?: string, extra: Record<string, unknown> = {}, signal?: AbortSignal): Promise<T> {
  if (signal?.aborted) throw new CancelledError()
  const task = lib.getDocument({
    // pdf.js transfers (detaches) the buffer it is given. Always hand it a
    // copy, so the Task's bytes stay usable for the actual operation (Review Focus #4).
    data: bytes.slice(),
    password,
    ...PDFJS_DATA_OPTIONS,
    ...extra,
  })
  try {
    return await (signal ? abortable(task.promise, signal) : task.promise)
  } catch (e) {
    // Only a successful open transfers ownership of the loading task to the caller.
    // A queued replacement preview/export must not open another full copy
    // while the cancelled loading task still owns this one.
    await task.destroy().catch(() => {})
    if (signal?.aborted) throw new CancelledError()
    const err = e as { name?: string; code?: number }
    if (err.name === 'PasswordException') throw err.code === lib.PasswordResponses.INCORRECT_PASSWORD ? new WrongPasswordError('wrong') : new EncryptedPdfError('encrypted')
    throw new CorruptPdfError('unreadable')
  }
}
