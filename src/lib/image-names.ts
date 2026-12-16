import { ValidationError } from './errors'
import { outName } from './names'
import { parsePageList } from './pages'

// Pure helpers for PDF -> images, kept apart from render.ts (which needs a
// browser) so they can be unit-tested in Node.
export function pageDigits(total: number): number {
  return String(Math.max(1, total)).length
}

export function imageFormatExt(format: 'image/png' | 'image/jpeg'): 'png' | 'jpg' {
  return format === 'image/png' ? 'png' : 'jpg'
}

// One run renders at most this many pages; the form warns above WARN.
export const MAX_IMAGE_PAGES = 300
export const WARN_IMAGE_PAGES = 100

// Which pages to render, with their output names. Numbers are zero-padded to
// the width of the document's page count, so names sort in page order.
export function planPageImages(spec: string, pageCount: number, fileName: string, format: 'image/png' | 'image/jpeg'): { index: number; name: string }[] {
  const digits = pageDigits(pageCount)
  const ext = imageFormatExt(format)
  const pages = parsePageList(spec, pageCount)
  if (pages.length > MAX_IMAGE_PAGES) {
    throw new ValidationError(`That would make ${pages.length} images; the limit is ${MAX_IMAGE_PAGES} per run. Use the Pages field to pick a range, for example 1-${MAX_IMAGE_PAGES}.`)
  }
  return pages.map(index => ({ index, name: outName(fileName, `page-${String(index + 1).padStart(digits, '0')}`, ext) }))
}

// Images to PDF: warn above WARN, refuse above MAX per run (all images are held in memory at once).
export const WARN_IMAGES = 50
export const MAX_IMAGES = 300
