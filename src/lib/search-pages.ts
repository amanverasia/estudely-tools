import type { PDFDocumentProxy, PDFPageProxy } from 'pdfjs-dist'
import type { InputFile } from '../job/task'
import { abortable } from './abortable'
import { CancelledError, MissingResourceError, ValidationError } from './errors'
import { assemblePageText, type TextItemLike } from './page-text'
import { resourceFailureCount } from './pdfjs-data'
import { openPdf } from './render'

// Keep only short excerpts, never the full text of all the documents. One
// result per source page also means repeated hits cannot duplicate a page.
export const MAX_MATCHING_PAGES = 5000
const MAX_TEXT_ITEMS = 50_000
const MAX_PAGE_CHARS = 1_000_000
const RADIUS = 48

export interface PageMatch {
  source: number
  page: number
  count: number
  /** Alternating plain text and matching text, starting and ending with plain text. */
  excerpt: string[]
}

const normalise = (s: string) => s.normalize('NFKC').replace(/\u00ad/g, '').replace(/\s+/gu, ' ').trim()

function searchPattern(query: string): RegExp {
  const text = normalise(query)
  if (!text) throw new ValidationError('Enter text to search for.')
  if (text.length > 256) throw new ValidationError('Search for a shorter phrase (256 characters or fewer).')
  // Literal Unicode search. Use the match offsets in the original case: a
  // lowercased copy can have different offsets (e.g. dotted capital I).
  return new RegExp(text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'giu')
}

// Materialise short strings: a substring can otherwise retain the entire
// page's backing string, even after the page has been cleaned up.
const copy = (s: string) => Array.from(s).join('')

function matchText(text: string, pattern: RegExp, source: number, page: number): PageMatch | null {
  const excerpt: string[] = []
  let count = 0, end = 0
  for (const hit of text.matchAll(pattern)) {
    if (++count > 3) continue
    const start = hit.index!
    const gap = start - end
    const prefix = gap <= (end ? 2 : 1) * RADIUS
      ? text.slice(end, start)
      : `${end ? text.slice(end, end + RADIUS) : ''}…${text.slice(start - RADIUS, start)}`
    excerpt.push(copy(prefix), copy(hit[0]))
    end = start + hit[0].length
  }
  if (!count) return null
  excerpt.push(copy(text.slice(end, end + RADIUS)) + (end + RADIUS < text.length ? '…' : ''))
  return { source, page, count, excerpt }
}

// getTextContent() buffers the whole page before resolving. Stream the same
// items so Stop works within a page and oversized text layers can be skipped
// before sorting. Use the same line/rotation rules as PDF to text.
async function pageText(page: PDFPageProxy, signal: AbortSignal): Promise<string> {
  if (signal.aborted) throw new CancelledError()
  const stream: ReadableStream<Awaited<ReturnType<PDFPageProxy['getTextContent']>>> = page.streamTextContent()
  const reader = stream.getReader()
  const cancel = () => { void reader.cancel(new CancelledError('cancelled')).catch(() => {}) }
  signal.addEventListener('abort', cancel, { once: true })
  const items: TextItemLike[] = []
  let chars = 0
  try {
    while (!signal.aborted) {
      const { value, done } = await reader.read()
      if (done) break
      for (const item of value.items) {
        if (!('str' in item)) continue
        chars += item.str.length
        if (items.length >= MAX_TEXT_ITEMS || chars > MAX_PAGE_CHARS) {
          cancel()
          throw new Error('text limit')
        }
        items.push(item)
      }
    }
    if (signal.aborted) throw new CancelledError()
    return normalise(assemblePageText(items, page.rotate))
  } finally {
    signal.removeEventListener('abort', cancel)
    reader.releaseLock()
  }
}

export async function searchPages(
  files: InputFile[], query: string, signal: AbortSignal, progress: (done: number, total: number) => void,
  // The reader already owns a document. Borrow it instead of making another
  // copy of a large file, and leave its lifetime to the reader.
  borrow?: () => Promise<PDFDocumentProxy>,
) {
  const pattern = searchPattern(query)
  const matches: PageMatch[] = []
  const total = files.reduce((n, f) => n + f.pageCount!, 0)
  let done = 0, empty = 0, skipped = 0
  const failedBefore = resourceFailureCount()
  for (const [source, file] of files.entries()) {
    if (signal.aborted) throw new CancelledError()
    let doc: PDFDocumentProxy
    try {
      doc = borrow ? await abortable(borrow(), signal) : await openPdf(file.bytes, undefined, signal)
    } catch {
      if (signal.aborted) throw new CancelledError()
      skipped += file.pageCount!
      done += file.pageCount!
      continue
    }
    try {
      for (let page = 0; page < file.pageCount!; page++) {
        if (signal.aborted) throw new CancelledError()
        progress(++done, total)
        let text: string | undefined
        try {
          const p = await abortable(doc.getPage(page + 1), signal)
          try { text = await pageText(p, signal) } finally { p.cleanup() }
        } catch {
          if (signal.aborted) throw new CancelledError()
        }
        if (resourceFailureCount() > failedBefore) throw new MissingResourceError('resource')
        if (text === undefined) { skipped++; continue }
        if (!text) { empty++; continue }
        const hit = matchText(text, pattern, source, page)
        if (!hit) continue
        if (matches.length === MAX_MATCHING_PAGES) return { matches, empty, skipped, limited: true }
        matches.push(hit)
      }
    } finally {
      if (!borrow) await doc.loadingTask.destroy().catch(() => {})
    }
  }
  return { matches, empty, skipped, limited: false }
}
