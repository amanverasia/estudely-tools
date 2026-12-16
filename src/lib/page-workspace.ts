import {
  PDFArray, PDFDict, PDFDocument, PDFHexString, PDFName, PDFNumber, PDFRef, PDFString,
  concatTransformationMatrix, degrees, popGraphicsState, pushGraphicsState, type PDFObject, type PDFPage,
} from 'pdf-lib'
import { pageContentBytes } from './page-content'
import { drawInCell, embedVisual } from './page-layout'
import { applyInfo, copyKept, infoOf, loadPdf, saveCopy } from './pdf-ops'
import { userUnit } from './pdf-stamp'
import { resolveDest } from './pdf-safety'
import { effectiveBox, toUserSpace, visualSize, type Box } from './geometry'
import { ValidationError } from './errors'

const N = (s: string) => PDFName.of(s)
const norm360 = (n: number) => ((n % 360) + 360) % 360

function checkSize(width: number, height: number, what: string) {
  if (!Number.isFinite(width) || !Number.isFinite(height) || width <= 0 || height <= 0)
    throw new ValidationError(`${what} must be a positive size.`)
}

/** Only an omitted range means all pages. Never turn an empty selection into "all". */
export function targetIndices(pageCount: number, indices?: number[]): number[] {
  if (indices === undefined) return Array.from({ length: pageCount }, (_, i) => i)
  if (!indices.length) throw new ValidationError('Select at least one page.')
  const out = new Set<number>()
  for (const i of indices) {
    if (!Number.isInteger(i) || i < 0 || i >= pageCount)
      throw new ValidationError(`Page ${i + 1} doesn't exist: this PDF has ${pageCount} pages.`)
    out.add(i)
  }
  return [...out]
}

function normRotation(rotation: number | undefined, what: string): number {
  if (rotation === undefined) return 0
  const r = norm360(rotation)
  if (!Number.isFinite(r) || r % 90 !== 0) throw new ValidationError(`${what} must be turned by 90°, 180° or 270°.`)
  return r
}

/** Splits a sheet of the given size into a cols-by-rows grid (row 0 is the top row). */
function gridCells(width: number, height: number, cols: number, rows: number, margin: number, gap: number): Box[] {
  const cw = (width - 2 * margin - (cols - 1) * gap) / cols
  const ch = (height - 2 * margin - (rows - 1) * gap) / rows
  if (!(cw > 0) || !(ch > 0)) throw new ValidationError('The margins leave no room for a page on the sheet. Use a larger sheet or fewer pages per sheet.')
  const cells: Box[] = []
  for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++)
    cells.push({ x: margin + c * (cw + gap), y: height - margin - (r + 1) * ch - r * gap, width: cw, height: ch })
  return cells
}

function sheetDefaults(width: number, height: number, margin: number | undefined, gap: number | undefined) {
  const m = margin ?? Math.min(width, height) * 0.04
  const g = gap ?? m / 2
  if (!Number.isFinite(m) || !Number.isFinite(g) || m < 0 || g < 0) throw new ValidationError('Margins and gaps cannot be negative.')
  return { m, g }
}

// ---------------------------------------------------------------------------
// Organise pages: build one PDF from an explicit list of pages drawn from
// any of the input PDFs, in the order given, each with an extra rotation.
// A page of null inserts a blank page of the given size.

export interface OrganiseItem {
  source: number            // index into inputs
  page: number | null       // 0-based page in that source, or null for a blank page
  rotation?: number         // extra clockwise turn on top of the page's own, in degrees (multiple of 90)
  width?: number            // blank pages only, in points
  height?: number           // blank pages only, in points
}
export interface OrganiseOptions { items: OrganiseItem[] }

export async function organisePages(inputs: Uint8Array[], opts: OrganiseOptions): Promise<Uint8Array> {
  return buildWorkspace(await Promise.all(inputs.map(loadPdf)), opts.items)
}

async function buildWorkspace(docs: PDFDocument[], items: OrganiseItem[]): Promise<Uint8Array> {
  if (!items.length) throw new ValidationError('The organised PDF would have no pages. Keep or add at least one page.')
  // Validate every item and group each source's pages in workspace order, so
  // each source is copied once (internal links between its kept pages survive).
  const bySource = new Map<number, number[]>()
  const rotations: number[] = []
  for (const it of items) {
    const rot = normRotation(it.rotation, 'A page')
    rotations.push(rot)
    if (!Number.isInteger(it.source) || it.source < 0 || it.source >= docs.length)
      throw new ValidationError('A page in the organiser comes from a PDF that is not selected any more. Re-select the files and try again.')
    if (it.page === null) {
      const w = it.width ?? docs[it.source]!.getPage(0)?.getWidth() ?? 595
      const h = it.height ?? docs[it.source]!.getPage(0)?.getHeight() ?? 842
      checkSize(w, h, 'A blank page')
      continue
    }
    if (!Number.isInteger(it.page) || it.page < 0 || it.page >= docs[it.source]!.getPageCount())
      throw new ValidationError(`Page ${it.page + 1} doesn't exist in one of the PDFs: it has ${docs[it.source]!.getPageCount()} pages.`)
    const group = bySource.get(it.source) ?? []
    group.push(it.page)
    bySource.set(it.source, group)
  }
  const out = await PDFDocument.create({ updateMetadata: false })
  const copied = new Map<number, PDFPage[]>()
  for (const [source, pages] of bySource) copied.set(source, await copyKept(out, docs[source]!, pages))
  const used = new Map<number, number>()
  items.forEach((it, i) => {
    if (it.page === null) {
      const first = docs[it.source]!.getPages()[0]
      const blank = out.addPage([it.width ?? first?.getWidth() ?? 595, it.height ?? first?.getHeight() ?? 842])
      if (rotations[i]) blank.setRotation(degrees(rotations[i]!))
      return
    }
    const at = used.get(it.source) ?? 0
    used.set(it.source, at + 1)
    const page = copied.get(it.source)![at]!
    const rot = rotations[i]!
    if (rot) page.setRotation(degrees(norm360(page.getRotation().angle + rot)))
    out.addPage(page)
  })
  // Documents selected but never inserted must not contribute information.
  applyInfo(out, [...bySource.keys()].map(i => infoOf(docs[i]!)))
  return saveCopy(out)
}

// ---------------------------------------------------------------------------
// Crop pages: set the CropBox by trimming margins (in points, millimetres or
// a percentage of the displayed page size) from the chosen pages.

export interface CropOptions {
  indices?: number[]        // 0-based; undefined = every page
  unit: 'pt' | 'mm' | 'percent'
  left: number; right: number; top: number; bottom: number
}

function marginPt(value: number, total: number, unit: CropOptions['unit'], side: string): number {
  if (!Number.isFinite(value) || value < 0) throw new ValidationError(`The ${side} margin cannot be negative.`)
  return unit === 'percent' ? (value / 100) * total : unit === 'mm' ? (value * 72) / 25.4 : value
}

export async function cropPages(input: Uint8Array, opts: CropOptions): Promise<Uint8Array> {
  const doc = await loadPdf(input)
  const pages = doc.getPages()
  for (const i of targetIndices(pages.length, opts.indices)) {
    const page = pages[i]!
    const box = effectiveBox(page.getCropBox(), page.getMediaBox())
    const rot = page.getRotation().angle
    const [vw, vh] = visualSize(box, rot)
    const factor = opts.unit === 'percent' ? 1 : userUnit(page)
    const l = marginPt(opts.left, vw, opts.unit, 'left') / factor
    const r = marginPt(opts.right, vw, opts.unit, 'right') / factor
    const t = marginPt(opts.top, vh, opts.unit, 'top') / factor
    const b = marginPt(opts.bottom, vh, opts.unit, 'bottom') / factor
    if (l + r >= vw || t + b >= vh)
      throw new ValidationError(`Page ${i + 1} would be cropped away entirely. Leave at least part of the page showing on every side.`)
    // The trimmed rectangle, named in the displayed orientation, converted
    // back to user space so rotated pages crop as they look.
    const [ux0, uy0] = toUserSpace(box, rot, l, b)
    const [ux1, uy1] = toUserSpace(box, rot, vw - r, vh - t)
    page.setCropBox(Math.min(ux0, ux1), Math.min(uy0, uy1), Math.abs(ux1 - ux0), Math.abs(uy1 - uy0))
  }
  return doc.save({ useObjectStreams: true })
}

// ---------------------------------------------------------------------------
// Resize pages: put the chosen pages on a new page size, scaled to fit
// (keeping their proportions, centred) or stretched to fill it exactly.
// Pages that are not chosen are copied unchanged.

export interface ResizeOptions {
  indices?: number[]        // 0-based; undefined = every page
  width: number             // points
  height: number            // points
  mode?: 'fit' | 'stretch'  // default 'fit'
}

export async function resizePages(input: Uint8Array, opts: ResizeOptions): Promise<Uint8Array> {
  checkSize(opts.width, opts.height, 'The new page size')
  const mode = opts.mode ?? 'fit'
  if (mode !== 'fit' && mode !== 'stretch') throw new ValidationError('Choose whether pages fit inside the new size or stretch to fill it.')
  const src = await loadPdf(input)
  const target = new Set(targetIndices(src.getPageCount(), opts.indices))
  const out = await PDFDocument.create({ updateMetadata: false })
  // One copy shares resources even between resized and untouched pages. Reuse
  // each page reference so links cannot retain a hidden original page.
  const pages = await copyKept(out, src, src.getPageIndices())
  pages.forEach((page, i) => {
    if (target.has(i)) {
      const visual = embedVisual(page)
      for (const key of page.node.keys()) if (key !== PDFName.Type) page.node.delete(key)
      page.setMediaBox(0, 0, opts.width, opts.height)
      page.node.set(PDFName.Resources, out.context.obj({}))
      drawInCell(page, visual, { x: 0, y: 0, width: opts.width, height: opts.height }, mode)
    }
    out.addPage(page)
  })
  applyInfo(out, [infoOf(src)])
  return saveCopy(out)
}

// ---------------------------------------------------------------------------
// N-up: several source pages per sheet, in reading order (left to right,
// then top to bottom).

export interface NUpOptions {
  indices?: number[]        // 0-based; undefined = every page
  cols: number
  rows: number
  width: number             // sheet width in points
  height: number            // sheet height in points
  margin?: number           // points, default 4% of the smaller sheet side
  gap?: number              // points between pages, default half the margin
}

/** The sheets N-up makes: lists of source pages, `perSheet` to a sheet. */
export function nUpSheets<T>(pages: T[], perSheet: number): T[][] {
  if (!Number.isInteger(perSheet) || perSheet < 1) throw new ValidationError('Pages per sheet must be a whole number of at least 1.')
  const out: T[][] = []
  for (let i = 0; i < pages.length; i += perSheet) out.push(pages.slice(i, i + perSheet))
  return out
}

export async function nUpPdf(input: Uint8Array, opts: NUpOptions): Promise<Uint8Array> {
  checkSize(opts.width, opts.height, 'The sheet size')
  if (!Number.isInteger(opts.cols) || !Number.isInteger(opts.rows) || opts.cols < 1 || opts.rows < 1 || opts.cols > 25 || opts.rows > 25 || opts.cols * opts.rows > 100)
    throw new ValidationError('Pages per sheet is too large. Use at most 100 pages on a sheet.')
  const { m, g } = sheetDefaults(opts.width, opts.height, opts.margin, opts.gap)
  const cells = gridCells(opts.width, opts.height, opts.cols, opts.rows, m, g)
  const src = await loadPdf(input)
  const indices = targetIndices(src.getPageCount(), opts.indices)
  const out = await PDFDocument.create({ updateMetadata: false })
  const pages = await copyKept(out, src, indices)
  for (const group of nUpSheets(pages, opts.cols * opts.rows)) {
    const sheet = out.addPage([opts.width, opts.height])
    group.forEach((page, slot) => drawInCell(sheet, embedVisual(page), cells[slot]!))
  }
  applyInfo(out, [infoOf(src)])
  return saveCopy(out)
}

// ---------------------------------------------------------------------------
// Booklet: impose pages two to a landscape sheet so the printed sheets fold
// into a booklet in order. The page count is padded to a multiple of four
// with blank pages.

export interface BookletOptions {
  width: number             // sheet width in points (the long side)
  height: number            // sheet height in points
  flip?: 'long' | 'short'   // edge the printer flips on; 'long' turns each landscape back 180°
  margin?: number
  gap?: number
}

export interface BookletSheet { front: [number | null, number | null]; back: [number | null, number | null] }

/** The imposition for `pageCount` pages: paddedPage(n) is null past the end (a blank). */
export function bookletSheets(pageCount: number): BookletSheet[] {
  if (!Number.isInteger(pageCount) || pageCount < 1) throw new ValidationError('This PDF has no pages to make a booklet from.')
  const padded = Math.ceil(pageCount / 4) * 4
  const at = (i: number): number | null => (i < pageCount ? i : null)
  const sheets: BookletSheet[] = []
  for (let i = 0; i < padded / 4; i++)
    sheets.push({ front: [at(padded - 1 - 2 * i), at(2 * i)], back: [at(2 * i + 1), at(padded - 2 - 2 * i)] })
  return sheets
}

export async function bookletPdf(input: Uint8Array, opts: BookletOptions): Promise<Uint8Array> {
  checkSize(opts.width, opts.height, 'The sheet size')
  const flip = opts.flip ?? 'short'
  if (flip !== 'long' && flip !== 'short') throw new ValidationError('Choose the long edge or the short edge the printer flips on.')
  const { m, g } = sheetDefaults(opts.width, opts.height, opts.margin, opts.gap)
  const cells = gridCells(opts.width, opts.height, 2, 1, m, g)
  const src = await loadPdf(input)
  const sheets = bookletSheets(src.getPageCount())
  const out = await PDFDocument.create({ updateMetadata: false })
  const pages = await copyKept(out, src, src.getPageIndices())
  for (const sheetSpec of sheets) {
    const sheet = out.addPage([opts.width, opts.height])
    sheetSpec.front.forEach((srcIdx, slot) => { if (srcIdx !== null) drawInCell(sheet, embedVisual(pages[srcIdx]!), cells[slot]!) })
    const back = out.addPage([opts.width, opts.height])
    // Rotate the entire back, exchanging the two halves (including any padding).
    if (flip === 'long') back.pushOperators(pushGraphicsState(), concatTransformationMatrix(-1, 0, 0, -1, opts.width, opts.height))
    sheetSpec.back.forEach((srcIdx, slot) => { if (srcIdx !== null) drawInCell(back, embedVisual(pages[srcIdx]!), cells[slot]!) })
    if (flip === 'long') back.pushOperators(popGraphicsState())
  }
  applyInfo(out, [infoOf(src)])
  return saveCopy(out)
}

// ---------------------------------------------------------------------------
// Interleave PDFs: take pages in turn from each file — a1, b1, a2, b2 — or
// `chunk` pages at a time from each.

export interface InterleaveOptions { chunk?: number /* pages taken from each file in turn, default 1 */ }

/** The interleaved order for files with the given page counts. */
export function interleaveOrder(counts: number[], chunk = 1): { source: number; page: number }[] {
  if (!Number.isInteger(chunk) || chunk < 1) throw new ValidationError('Pages at a time must be a whole number of at least 1.')
  const left = counts.slice()
  const at = counts.map(() => 0)
  const out: { source: number; page: number }[] = []
  let remaining = counts.reduce((a, b) => a + b, 0)
  while (remaining > 0) counts.forEach((_, s) => {
    for (let k = 0; k < chunk && (left[s] ?? 0) > 0; k++) {
      out.push({ source: s, page: at[s]! })
      at[s] = at[s]! + 1; left[s] = left[s]! - 1; remaining--
    }
  })
  return out
}

export async function interleavePdf(inputs: Uint8Array[], opts: InterleaveOptions = {}): Promise<Uint8Array> {
  if (inputs.length < 2) throw new ValidationError('Select at least two PDFs to interleave.')
  const docs = await Promise.all(inputs.map(loadPdf))
  const items: OrganiseItem[] = interleaveOrder(docs.map(d => d.getPageCount()), opts.chunk ?? 1)
  return buildWorkspace(docs, items)
}

// ---------------------------------------------------------------------------
// Bookmarks (the PDF outline): reading them, and splitting one file into a
// part per bookmark.

export interface BookmarkEntry { title: string; page: number /* 0-based */; depth: number }

const isStrObj = (o: PDFObject | undefined): o is PDFString | PDFHexString => o instanceof PDFString || o instanceof PDFHexString

function destPage(doc: PDFDocument, entry: PDFDict, pageRefs: Map<string, number>): number | null {
  let dest: PDFObject | undefined
  if (entry.has(N('Dest'))) dest = entry.lookup(N('Dest'))
  else {
    const a = entry.lookupMaybe(N('A'), PDFDict)
    const s = a?.lookup(N('S'))
    if (a && s instanceof PDFName && s.decodeText() === 'GoTo') dest = a.lookup(N('D'))
  }
  const arr = resolveDest(doc, dest)
  if (!(arr instanceof PDFArray)) return null
  const first = arr.get(0)
  if (first instanceof PDFRef) return pageRefs.get(first.toString()) ?? null
  if (first instanceof PDFNumber) {
    const n = first.asNumber()
    return Number.isInteger(n) && n >= 0 ? n : null
  }
  return null
}

/** Every usable outline entry in document order (parents before their children). */
export function readOutline(doc: PDFDocument): BookmarkEntry[] {
  const outlines = doc.catalog.lookupMaybe(N('Outlines'), PDFDict)
  if (!outlines) return []
  const pageRefs = new Map<string, number>()
  doc.getPages().forEach((p, i) => pageRefs.set(p.ref.toString(), i))
  const out: BookmarkEntry[] = []
  // Traverse by object identity. Titles need not exist or be unique, and a
  // malformed outline can point back to itself through either First or Next.
  const seen = new Set<PDFDict>()
  const stack = [{ node: outlines.lookupMaybe(N('First'), PDFDict), depth: 0 }]
  while (stack.length) {
    const { node, depth } = stack.pop()!
    if (!node || seen.has(node)) continue
    seen.add(node)
    stack.push({ node: node.lookupMaybe(N('Next'), PDFDict), depth })
    stack.push({ node: node.lookupMaybe(N('First'), PDFDict), depth: depth + 1 })
    const page = destPage(doc, node, pageRefs)
    if (page === null || page >= doc.getPageCount()) continue
    let title = ''
    const t = node.lookup(N('Title'))
    if (isStrObj(t)) { try { title = t.decodeText() } catch { /* use the page number */ } }
    out.push({ title: title.trim() || `Page ${page + 1}`, page, depth })
  }
  return out
}

export async function readBookmarks(input: Uint8Array): Promise<BookmarkEntry[]> {
  return readOutline(await loadPdf(input))
}

export interface BookmarkGroup { title: string; from: number; to: number /* inclusive, 0-based */; bookmarkPage: number }

/**
 * Groups pages by bookmark: each part runs from its bookmark to the page
 * before the next bookmark, and pages before the first bookmark belong to
 * the first part. Bookmarks on the same page merge.
 */
export function bookmarkGroups(entries: BookmarkEntry[], pageCount: number): BookmarkGroup[] {
  const starts = new Map<number, BookmarkEntry>()
  for (const e of entries) if (Number.isInteger(e.page) && e.page >= 0 && e.page < pageCount && !starts.has(e.page)) starts.set(e.page, e)
  const ordered = [...starts.values()].sort((a, b) => a.page - b.page)
  if (ordered.length < 2)
    throw new ValidationError('Split by bookmarks needs at least two bookmarks on different pages in this PDF.')
  return ordered.map((e, i) => ({
    title: e.title,
    from: i === 0 ? 0 : e.page,
    to: (ordered[i + 1]?.page ?? pageCount) - 1,
    bookmarkPage: e.page,
  }))
}

export interface BookmarkPart { bytes: Uint8Array; title: string; from: number; to: number }
export interface SplitBookmarksOptions { level?: 'top' | 'all' /* default 'top' */ }

export async function splitByBookmarks(input: Uint8Array, opts: SplitBookmarksOptions = {}): Promise<BookmarkPart[]> {
  const level = opts.level ?? 'top'
  if (level !== 'top' && level !== 'all') throw new ValidationError('Choose top-level bookmarks or all bookmarks.')
  const src = await loadPdf(input)
  const all = readOutline(src)
  if (!all.length) throw new ValidationError('This PDF has no bookmarks to split by.')
  const entries = level === 'top' ? all.filter(e => e.depth === 0) : all
  const groups = bookmarkGroups(entries, src.getPageCount())
  if (groups.length > 500) throw new ValidationError('That would make more than 500 files. Try top-level bookmarks or split the PDF into smaller sections first.')
  const parts: BookmarkPart[] = []
  for (const g of groups) {
    const out = await PDFDocument.create({ updateMetadata: false })
    const indices = Array.from({ length: g.to - g.from + 1 }, (_, k) => g.from + k)
    for (const p of await copyKept(out, src, indices)) out.addPage(p)
    applyInfo(out, [infoOf(src)])
    parts.push({ bytes: await saveCopy(out), title: g.title, from: g.from, to: g.to })
  }
  return parts
}

// ---------------------------------------------------------------------------
// Remove blank pages. A page counts as blank when its content makes no
// marks: no text showing, no painting strokes or fills, no image or shading
// drawn, and no annotations. Colour or graphics-state changes alone do not
// count, and a page we cannot decode is kept rather than guessed at.

// Only recognise known non-painting instructions. Unknown operators, inline
// images and malformed tokens are reason to keep the page, never to delete it.
const NON_PAINTING = new Set([
  'q', 'Q', 'cm', 'w', 'J', 'j', 'M', 'd', 'ri', 'i', 'gs',
  'm', 'l', 'c', 'v', 'y', 'h', 're', 'n', 'W', 'W*',
  'BT', 'ET', 'Tc', 'Tw', 'Tz', 'TL', 'Tf', 'Tr', 'Ts', 'Td', 'TD', 'Tm', 'T*',
  'CS', 'cs', 'SC', 'SCN', 'sc', 'scn', 'G', 'g', 'RG', 'rg', 'K', 'k',
  'MP', 'DP', 'BMC', 'BDC', 'EMC', 'BX', 'EX', 'true', 'false', 'null',
])
const pdfSpace = '\0\t\n\f\r '
const delimiter = (c: string) => pdfSpace.includes(c) || '[]()<>/%{}'.includes(c)

/** Whether a decoded content stream draws anything visible (exported for tests). */
export function hasVisibleContent(data: Uint8Array): boolean {
  const s = new TextDecoder('latin1').decode(data)
  let i = 0
  while (i < s.length) {
    const c = s[i++]!
    if (c === '%') { while (i < s.length && s[i] !== '\n' && s[i] !== '\r') i++; continue }
    if (c === '(') {
      let depth = 1
      while (depth && i < s.length) {
        const ch = s[i++]!
        if (ch === '\\') i++
        else if (ch === '(') depth++
        else if (ch === ')') depth--
      }
      if (depth) return true
      continue
    }
    if (c === '<') {
      if (s[i] === '<') { i++; continue }
      const end = s.indexOf('>', i)
      if (end < 0 || /[^0-9a-fA-F\0\t\n\f\r ]/.test(s.slice(i, end))) return true
      i = end + 1
      continue
    }
    if (delimiter(c) && c !== '/') continue
    const start = i - 1
    while (i < s.length && !delimiter(s[i]!)) i++
    if (c === '/') continue // a name operand, not an operator
    const token = s.slice(start, i)
    if (!NON_PAINTING.has(token) && !/^[+-]?(?:\d+(?:\.\d*)?|\.\d+)$/.test(token)) return true
  }
  return false
}

export function isBlankPage(doc: PDFDocument, page: PDFPage): boolean {
  if (page.node.has(PDFName.Annots)) {
    const annots = doc.context.lookup(page.node.get(PDFName.Annots))
    if (!(annots instanceof PDFArray) || annots.size() > 0) return false
  }
  const bytes = pageContentBytes(page)
  if (bytes === null) return false // undecodable: keep it
  return !hasVisibleContent(bytes)
}

/** Zero-based candidates for review. Run checks the chosen pages again before removing any. */
export async function findBlankPages(input: Uint8Array): Promise<number[]> {
  const doc = await loadPdf(input)
  return doc.getPages().flatMap((page, i) => isBlankPage(doc, page) ? [i] : [])
}

export interface RemoveBlankOptions { indices?: number[] /* 0-based; undefined = every page */ }
export interface RemoveBlankResult { bytes: Uint8Array; removed: number[] /* 1-based page numbers, in order */; kept: number }

export async function removeBlankPages(input: Uint8Array, opts: RemoveBlankOptions = {}): Promise<RemoveBlankResult> {
  const src = await loadPdf(input)
  const pages = src.getPages()
  const consider = new Set(targetIndices(pages.length, opts.indices))
  const removed: number[] = []
  const keep: number[] = []
  pages.forEach((p, i) => {
    if (consider.has(i) && isBlankPage(src, p)) removed.push(i + 1)
    else keep.push(i)
  })
  if (keep.length === 0) throw new ValidationError('Every page looks blank, so nothing would be left. The pages were kept as they are.')
  if (!removed.length) return { bytes: input.slice(), removed, kept: keep.length }
  const out = await PDFDocument.create({ updateMetadata: false })
  for (const p of await copyKept(out, src, keep)) out.addPage(p)
  applyInfo(out, [infoOf(src)])
  return { bytes: await saveCopy(out), removed, kept: keep.length }
}
