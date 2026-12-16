import { PDFArray, PDFDict, type PDFDocument, PDFHexString, PDFName, PDFNumber, PDFRef, PDFString } from 'pdf-lib'
import { ValidationError } from './errors'
import { loadPdf, saveCopy } from './pdf-ops'
import { resolveDest } from './pdf-safety'

const N = PDFName.of

/** Document order, with parents before children. Page 1 is the first page; level 0 is the root level. */
export interface BookmarkSpec { title: string; page: number; level: number }
export interface EditableBookmarks {
  entries: { title: string; page: number | null; level: number }[]
  hasOutline: boolean
  incomplete: boolean
}

// Never follow an action or send it to the form. Keep the row (and its
// children) even when it needs a local page before it can be written.
function localPage(doc: PDFDocument, item: PDFDict, pages: Map<PDFRef, number>): number | null {
  let dest = item.lookup(N('Dest'))
  if (item.has(N('A'))) {
    const action = item.lookup(N('A'))
    if (dest || !(action instanceof PDFDict) || action.lookup(N('S')) !== N('GoTo') || action.has(N('Next'))) return null
    dest = action.lookup(N('D'))
  }
  try {
    const array = resolveDest(doc, dest)
    if (!(array instanceof PDFArray)) return null
    const target = array.get(0)
    if (target instanceof PDFRef) return pages.get(target) ?? null
    // Some producers use a zero-based index instead of a page reference.
    if (target instanceof PDFNumber) {
      const i = target.asNumber()
      if (Number.isInteger(i) && i >= 0 && i < doc.getPageCount()) return i + 1
    }
  } catch { /* A malformed destination tree need not hide the other bookmarks. */ }
  return null
}

export async function readEditableBookmarks(input: Uint8Array): Promise<EditableBookmarks> {
  const doc = await loadPdf(input)
  const result: EditableBookmarks = { entries: [], hasOutline: doc.catalog.has(N('Outlines')), incomplete: false }
  if (!result.hasOutline) return result
  const root = doc.catalog.lookup(N('Outlines'))
  if (!(root instanceof PDFDict)) return { ...result, incomplete: true }

  const pages = new Map(doc.getPages().map((p, i) => [p.ref, i + 1]))
  const seen = new Set<PDFDict>([root])
  const stack: { item: PDFDict; level: number }[] = []
  // Bound the data copied into the form, including repeated references
  // to the same long title. A partial list must never be saved implicitly.
  let titleBytes = 0
  function follow(from: PDFDict, key: 'First' | 'Next', level: number) {
    const item = from.lookup(N(key))
    if (item instanceof PDFDict) stack.push({ item, level })
    else if (from.has(N(key))) result.incomplete = true
  }
  // /Count may be negative (collapsed) or just wrong. Walk only the
  // forward links, iteratively, so cycles and depth cannot trap the reader.
  follow(root, 'First', 0)
  while (stack.length) {
    const { item, level } = stack.pop()!
    if (seen.has(item)) { result.incomplete = true; continue }
    if (result.entries.length >= 10_000) { result.incomplete = true; break }
    seen.add(item)
    const text = item.lookup(N('Title'))
    let title = ''
    if (text instanceof PDFString || text instanceof PDFHexString) {
      titleBytes += text.sizeInBytes()
      if (titleBytes > 4 * 1024 * 1024) { result.incomplete = true; break }
      try { title = text.decodeText().replace(/[\r\n]+/g, ' ') } catch { /* leave blank for repair */ }
    }
    result.entries.push({ title, level, page: localPage(doc, item, pages) })
    follow(item, 'Next', level)
    follow(item, 'First', level + 1)
  }
  // A missing /Next can leave an otherwise valid /Last disconnected.
  for (const parent of seen) {
    if (!parent.has(N('Last'))) continue
    const last = parent.lookup(N('Last'))
    if (!(last instanceof PDFDict) || !seen.has(last)) result.incomplete = true
  }
  return result
}

/** Replace the outline on the source page tree. An explicit empty list removes it. */
export async function writeBookmarks(input: Uint8Array, entries: BookmarkSpec[]): Promise<Uint8Array> {
  const doc = await loadPdf(input)
  const pages = doc.getPages()
  if (!Array.isArray(entries)) throw new ValidationError('Provide a list of bookmarks.')
  if (!entries.length) {
    doc.catalog.delete(N('Outlines'))
    if (doc.catalog.lookup(N('PageMode')) === N('UseOutlines')) doc.catalog.delete(N('PageMode'))
    return saveCopy(doc)
  }

  const ctx = doc.context
  const root = ctx.obj({ Type: 'Outlines' })
  const rootRef = ctx.register(root)
  const path = [{ dict: root, ref: rootRef, index: -1 }]
  // All branches open: the visible descendant count is exactly the span
  // between a parent's position and the first entry outside its subtree.
  function close(end: number) {
    const { dict, index } = path.pop()!
    const count = end - index - 1
    if (count) dict.set(N('Count'), PDFNumber.of(count))
  }
  for (const [index, entry] of entries.entries()) {
    if (typeof entry?.title !== 'string' || !entry.title.trim()) throw new ValidationError('Give every bookmark a title.')
    const { title, page, level } = entry
    if (!Number.isInteger(page) || page < 1 || page > pages.length)
      throw new ValidationError('Each bookmark must point to a page in this PDF.')
    if (!Number.isInteger(level) || level < 0 || level >= path.length)
      throw new ValidationError('Start with a top-level bookmark and indent only one level at a time.')
    while (path.length > level + 1) close(index)
    const parent = path[level]!
    const dict = ctx.obj({ Title: PDFHexString.fromText(title), Parent: parent.ref, Dest: [pages[page - 1]!.ref, 'Fit'] })
    const ref = ctx.register(dict)
    const prev = parent.dict.get(N('Last'))
    if (prev instanceof PDFRef) {
      dict.set(N('Prev'), prev)
      ctx.lookup(prev, PDFDict).set(N('Next'), ref)
    } else parent.dict.set(N('First'), ref)
    parent.dict.set(N('Last'), ref)
    path.push({ dict, ref, index })
  }
  while (path.length) close(entries.length)
  doc.catalog.set(N('Outlines'), rootRef)
  // Drop unreachable old outline objects without touching shared destinations,
  // page annotations, forms or the document's other catalog entries.
  return saveCopy(doc)
}
