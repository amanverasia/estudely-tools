import { type FileLike, isImage, isPdf, isSupported } from '../lib/file-kind'
import { MAX_IMAGES } from '../lib/image-names'
import type { ToolId, ToolMeta, WorkerFormTool } from './types'

type M = Omit<ToolMeta, 'warm' | 'needsPageCount' | 'minFiles' | 'batch'> & { warm?: ToolMeta['warm']; minFiles?: number; needsPageCount?: boolean; batch?: boolean }
const t = (m: M): ToolMeta => ({ minFiles: 1, warm: [], needsPageCount: false, batch: false, ...m })

export const TOOLS: ToolMeta[] = [
  t({ id: 'merge', title: 'Merge PDFs', blurb: 'Combine several PDFs into one, in the order you choose.', group: 'Organise', accept: 'pdf', multiple: true, minFiles: 2, warm: ['pdf'], needsPageCount: true }),
  t({ id: 'split', title: 'Split PDF', blurb: 'Cut a PDF into several files by page ranges or every N pages.', group: 'Organise', accept: 'pdf', multiple: false, warm: ['pdf'], needsPageCount: true }),
  t({ id: 'extract', title: 'Extract pages', blurb: 'Make a new PDF from the pages you pick.', group: 'Organise', accept: 'pdf', multiple: false, warm: ['pdf'], needsPageCount: true }),
  t({ id: 'delete', title: 'Delete pages', blurb: 'Remove pages you don’t need.', group: 'Organise', accept: 'pdf', multiple: false, warm: ['pdf'], needsPageCount: true }),
  t({ id: 'reorder', title: 'Reorder pages', blurb: 'Drag or move pages into a new order.', group: 'Organise', accept: 'pdf', multiple: false, warm: ['pdf'], needsPageCount: true }),
  t({ id: 'rotate', title: 'Rotate pages', blurb: 'Turn some or all pages by 90°, 180° or 270°.', group: 'Organise', accept: 'pdf', multiple: false, warm: ['pdf'], needsPageCount: true, batch: true }),
  t({ id: 'images-to-pdf', title: 'Images to PDF', blurb: 'Turn JPEG, PNG and other images into one PDF.', group: 'Convert', accept: 'image', multiple: true, warm: ['pdf'] }),
  t({ id: 'pdf-to-images', title: 'PDF to images', blurb: 'Save each page as a PNG or JPEG.', group: 'Convert', accept: 'pdf', multiple: false, needsPageCount: true }),
  t({ id: 'ocr', title: 'Make searchable', blurb: 'Recognise scanned text in English, Hindi or Gujarati (OCR) and make it searchable.', group: 'Convert', accept: 'pdf', multiple: false, warm: ['pdf'], needsPageCount: true, batch: true }),
  t({ id: 'watermark', title: 'Add watermark', blurb: 'Stamp text such as DRAFT across every page.', group: 'Edit', accept: 'pdf', multiple: false, warm: ['pdf'], needsPageCount: true, batch: true }),
  t({ id: 'page-numbers', title: 'Page numbers', blurb: 'Number pages at the top or bottom.', group: 'Edit', accept: 'pdf', multiple: false, warm: ['pdf'], needsPageCount: true, batch: true }),
  t({ id: 'compress', title: 'Compress PDF', blurb: 'Make a PDF smaller by saving its photos again at lower quality.', group: 'Edit', accept: 'pdf', multiple: false, warm: ['pdf', 'qpdf'], needsPageCount: true, batch: true }),
  t({ id: 'protect', title: 'Add password', blurb: 'Require a password to open the PDF (AES-256).', group: 'Secure', accept: 'pdf', multiple: false, warm: ['qpdf'], needsPageCount: true, batch: true }),
  t({ id: 'unlock', title: 'Remove password', blurb: 'Remove a PDF’s password, using the password you know.', group: 'Secure', accept: 'pdf', multiple: false, warm: ['qpdf'], batch: true }),
  t({ id: 'organise', title: 'Organise pages', blurb: 'Combine documents, move, rotate, duplicate or insert pages in one workspace.', group: 'Organise', accept: 'pdf', multiple: true, needsPageCount: true, warm: ['pdf'] }),
  t({ id: 'crop', title: 'Crop PDF', blurb: 'Adjust the visible edges of a page. Hidden content remains in the PDF.', group: 'Edit', accept: 'pdf', multiple: false, needsPageCount: true, warm: ['pdf'] }),
  t({ id: 'resize', title: 'Resize PDF', blurb: 'Fit pages to a different paper size.', group: 'Edit', accept: 'pdf', multiple: false, needsPageCount: true, warm: ['pdf'] }),
  t({ id: 'n-up', title: 'N-up PDF', blurb: 'Arrange several pages on a single sheet for printing.', group: 'Organise', accept: 'pdf', multiple: false, needsPageCount: true, warm: ['pdf'] }),
  t({ id: 'booklet', title: 'Booklet maker', blurb: 'Arrange pages in folded booklet order for printing.', group: 'Organise', accept: 'pdf', multiple: false, needsPageCount: true, warm: ['pdf'] }),
  t({ id: 'interleave', title: 'Interleave PDFs', blurb: 'Alternate pages from two documents, such as front and back scans.', group: 'Organise', accept: 'pdf', multiple: true, needsPageCount: true, minFiles: 2, maxFiles: 2, warm: ['pdf'] }),
  t({ id: 'split-bookmarks', title: 'Split by bookmarks', blurb: 'Create a separate PDF for each bookmarked section.', group: 'Organise', accept: 'pdf', multiple: false, needsPageCount: true, warm: ['pdf'] }),
  t({ id: 'blank-pages', title: 'Remove blank pages', blurb: 'Review likely blank pages before removing them.', group: 'Organise', accept: 'pdf', multiple: false, needsPageCount: true, warm: ['pdf'] }),
  t({ id: 'pdf-to-text', title: 'PDF to text', blurb: 'Save selectable text from a PDF as a plain text file.', group: 'Convert', accept: 'pdf', multiple: false, needsPageCount: true, batch: true, warm: ['pdf'] }),
  t({ id: 'inspect', title: 'PDF inspector', blurb: 'Check page sizes, document properties, encryption and embedded features.', group: 'Secure', accept: 'pdf', multiple: false, warm: ['pdf'] }),
  t({ id: 'metadata', title: 'Edit metadata', blurb: 'Change the document title, author, subject and keywords.', group: 'Edit', accept: 'pdf', multiple: false, needsPageCount: true, warm: ['pdf'] }),
  t({ id: 'extract-images', title: 'Extract images', blurb: 'Save embedded pictures separately from the PDF pages.', group: 'Convert', accept: 'pdf', multiple: false, needsPageCount: true, warm: ['pdf'] }),
  t({ id: 'attachments', title: 'Extract attachments', blurb: 'Save files embedded in a PDF to your device.', group: 'Convert', accept: 'pdf', multiple: false, needsPageCount: true, warm: ['pdf'] }),
  t({ id: 'flatten', title: 'Flatten forms', blurb: 'Make supported form fields part of the page.', group: 'Edit', accept: 'pdf', multiple: false, needsPageCount: true, warm: ['pdf'] }),
  t({ id: 'fill-forms', title: 'Fill PDF forms', blurb: 'Complete fillable fields and save a copy of the document.', group: 'Edit', accept: 'pdf', multiple: false, needsPageCount: true, warm: ['pdf'] }),
  t({ id: 'editor', title: 'PDF editor', blurb: 'Add text, pictures, shapes, highlights or freehand marks.', group: 'Edit', accept: 'pdf', multiple: false, needsPageCount: true, warm: ['pdf'] }),
  t({ id: 'image-watermark', title: 'Image watermark', blurb: 'Place a logo or picture on PDF pages.', group: 'Edit', accept: 'pdf', multiple: false, needsPageCount: true, warm: ['pdf'] }),
  t({ id: 'compare', title: 'Compare PDFs', blurb: 'Match pages across two versions and check for changes, insertions and deletions.', group: 'Organise', accept: 'pdf', multiple: true, needsPageCount: true, minFiles: 2, maxFiles: 2, warm: ['pdf'] }),
  t({ id: 'deskew', title: 'Deskew scans', blurb: 'Straighten tilted scanned pages in a new PDF.', group: 'Edit', accept: 'pdf', multiple: false, needsPageCount: true, warm: ['pdf'] }),
  t({ id: 'photo-scan', title: 'Photo to scan', blurb: 'Straighten and clean up photos of documents, then save one PDF.', group: 'Convert', accept: 'image', multiple: true, warm: ['pdf'] }),
  t({ id: 'submission', title: 'Submission-ready PDF', blurb: 'Combine photos and PDFs, fit them to A4 and check a file size limit.', group: 'Convert', accept: 'mixed', multiple: true, needsPageCount: true, warm: ['pdf', 'qpdf'] }),
  t({ id: 'workflows', title: 'PDF workflows', blurb: 'Choose a recipe or arrange your own steps and run them together.', group: 'Organise', accept: 'mixed', multiple: true, needsPageCount: true, warm: ['pdf', 'qpdf'] }),
  t({ id: 'reader', title: 'PDF reader', blurb: 'Read in full screen, zoom, find text and save the current page.', group: 'Organise', accept: 'pdf', multiple: false, needsPageCount: true, warm: ['pdf'] }),
  t({ id: 'search', title: 'Search across PDFs', blurb: 'Find text in several documents, review matching pages and collect them in one PDF.', group: 'Organise', accept: 'pdf', multiple: true, needsPageCount: true, warm: ['pdf'] }),
  t({ id: 'duplicates', title: 'Find duplicate pages', blurb: 'Compare similar pages and choose which copies to remove.', group: 'Organise', accept: 'pdf', multiple: false, needsPageCount: true, warm: ['pdf'] }),
  t({ id: 'split-size', title: 'Split by size', blurb: 'Fit consecutive pages into separate PDFs using a size limit in KB.', group: 'Organise', accept: 'pdf', multiple: false, needsPageCount: true, warm: ['pdf'] }),
  t({ id: 'split-spreads', title: 'Split book scans', blurb: 'Separate two-page spreads into individual pages in reading order.', group: 'Organise', accept: 'pdf', multiple: false, needsPageCount: true, warm: ['pdf'] }),
  t({ id: 'contact-sheet', title: 'Contact sheet', blurb: 'Print a grid of numbered page thumbnails for a quick overview.', group: 'Organise', accept: 'pdf', multiple: false, needsPageCount: true, warm: ['pdf'] }),
  t({ id: 'bookmarks', title: 'Edit bookmarks', blurb: 'Add, rename, nest or move bookmarks and choose their destinations.', group: 'Edit', accept: 'pdf', multiple: false, needsPageCount: true, warm: ['pdf'] }),
  t({ id: 'tables', title: 'Extract tables', blurb: 'Select a table on a PDF page, review the rows and save a CSV.', group: 'Convert', accept: 'pdf', multiple: false, needsPageCount: true, warm: ['pdf'] }),
  t({ id: 'repair', title: 'Repair PDF', blurb: 'Try to recover readable pages by rebuilding a damaged PDF’s structure.', group: 'Edit', accept: 'pdf', multiple: false, warm: ['qpdf', 'pdf'] }),
]

export function toolMeta(id: string): ToolMeta | undefined {
  return TOOLS.find(m => m.id === id)
}

// Tool definitions live in ./defs/<id>.ts and are loaded on demand. The glob
// is empty until those files exist, which is not an error.
const mods = import.meta.glob<{ default: WorkerFormTool }>(['./defs/*.ts', '!./defs/*.test.ts', '!./defs/organise-state.ts'])

export async function loadTool(id: ToolId): Promise<WorkerFormTool> {
  const load = mods[`./defs/${id}.ts`]
  if (!load) throw new Error('tool not built')
  return (await load()).default
}

// Handoffs carry all the files of the chosen kind, never just the first in a batch.
export function nextTools(source: string, outputs: (FileLike & { protected?: boolean })[]): ToolMeta[] {
  if (!outputs.length || !outputs.every(isSupported)) return []
  // Image-only PDF tools and the two mixed pipelines share this limit.
  if (outputs.length > MAX_IMAGES && outputs.filter(isImage).length > MAX_IMAGES) return []
  const kind = outputs.every(isPdf) ? 'pdf' : outputs.every(isImage) ? 'image' : 'mixed'
  const locked = source === 'protect' || outputs.some(o => o.protected)
  return TOOLS.filter(t => (t.accept === kind || t.accept === 'mixed') && t.id !== source &&
    (outputs.length === 1 || t.multiple || t.batch) && outputs.length >= t.minFiles && outputs.length <= (t.maxFiles ?? Infinity) &&
    (locked ? t.id === 'unlock' || t.id === 'inspect' : t.id !== 'unlock'))
}
