// A message that is safe and useful to show the user verbatim.
export class ValidationError extends Error { override name = 'ValidationError' }
export class EncryptedPdfError extends Error { override name = 'EncryptedPdfError' }
export class CorruptPdfError extends Error { override name = 'CorruptPdfError' }
export class UnsupportedTextError extends Error { override name = 'UnsupportedTextError' }
export class WrongPasswordError extends Error { override name = 'WrongPasswordError' }
export class MissingResourceError extends Error { override name = 'MissingResourceError' }
export class CancelledError extends Error { override name = 'CancelledError' }
export class OcrLoadError extends Error { override name = 'OcrLoadError' }
export class OcrError extends Error { override name = 'OcrError' }

const MEMORY = 'Your browser ran out of memory on this file. Try fewer or smaller files, or close other tabs.'
const BY_NAME: Record<string, (e: { message: string }) => string> = {
  ValidationError: e => e.message,
  UnsupportedTextError: e => e.message,
  EncryptedPdfError: () => 'This PDF is password-protected. Use Remove password first, then try again.',
  CorruptPdfError: () => "This file couldn't be read as a PDF. It may be damaged or not a PDF.",
  WrongPasswordError: () => "That password didn't open the PDF. Check it and try again.",
  MissingResourceError: () => 'This file needs a resource that wasn’t loaded before you went offline. Go back online, reload this page and try again.',
  CancelledError: () => 'Cancelled.',
  // The browser stopped the background worker mid-job; on a big file that is almost always memory.
  WorkerCrashedError: () => MEMORY,
  WorkerStartError: () => 'This tool’s files didn’t load. Check your connection and reload.',
  OcrLoadError: () => 'The text-recognition files didn’t load. Check your connection, reload this page and try again.',
  OcrError: () => 'Text recognition failed on this file. Your file was not sent anywhere. Try again, or try a different browser.',
}

// userMessage never includes file contents, names or passwords. Errors from
// the worker arrive as {name, message}, so match on name, not instanceof.
export function userMessage(err: unknown): string {
  const e = (err && typeof err === 'object' ? err : {}) as { name?: string; message?: string }
  const f = e.name ? BY_NAME[e.name] : undefined
  if (f) return f({ message: e.message ?? '' })
  if (e.name === 'RangeError' || /out of memory|allocation/i.test(e.message ?? '')) return MEMORY
  return 'Something went wrong while processing. Your files were not sent anywhere. Try again, or try a different browser.'
}
