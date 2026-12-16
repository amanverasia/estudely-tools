import { PDFDocument, PDFName, StandardFonts, degrees, grayscale, type PDFPage } from 'pdf-lib'
import { ValidationError } from './errors'
import { effectiveBox, toUserSpace, visualSize } from './geometry'
import { targetIndices } from './page-workspace'
import { applyInfo, copyKept, infoOf, loadPdf, saveCopy, type Report } from './pdf-ops'
import { userUnit } from './pdf-stamp'
import {
  MAX_OUTPUT_MIB, MAX_PARTS, checkSheet, checkSpread, splitByteLimit, spreadCuts,
  type SheetOptions, type SizeOptions, type SpreadOptions,
} from './print-tools-options'

async function source(input: Uint8Array) {
  const doc = await loadPdf(input)
  if (!doc.getPageCount()) throw new ValidationError('This PDF has no pages.')
  return doc
}

interface Part { bytes: Uint8Array; from: number; to: number } // inclusive, zero-based

/** Measure complete copies: fonts, images and other resources can be shared across pages. */
export async function splitBySize(input: Uint8Array, opts: SizeOptions, progress?: Report): Promise<Part[]> {
  const limit = splitByteLimit(opts)
  const src = await source(input)
  const info = infoOf(src)
  const pages = src.getPageIndices()
  const parts: Part[] = []
  let from = 0, totalBytes = 0
  progress?.(0, pages.length)
  while (from < pages.length) {
    if (parts.length === MAX_PARTS)
      throw new ValidationError(`That would make more than ${MAX_PARTS} files. Increase the maximum size or split the PDF into smaller sections first.`)
    // Grow a local prefix, then bisect the first gap. Never keep rewriting
    // the entire tail of a large book when only a few pages fit per file.
    const remaining = pages.length - from
    let fit = 0, tooBig = remaining + 1
    let best: Uint8Array | undefined
    // When the source already fits, try one copy first. It still needs a
    // byte check because copying pages can change the size in either direction.
    let count = from === 0 && input.byteLength <= limit ? remaining : 1
    while (fit + 1 < tooBig) {
      const out = await PDFDocument.create({ updateMetadata: false })
      for (const page of await copyKept(out, src, pages.slice(from, from + count))) out.addPage(page)
      applyInfo(out, [info])
      const bytes = await saveCopy(out)
      if (bytes.byteLength > limit) tooBig = count
      else {
        // Keep the measured bytes rather than rebuilding the winning candidate.
        best = bytes
        fit = count
        progress?.(from + fit, pages.length)
      }
      count = tooBig <= remaining ? Math.floor((fit + tooBig) / 2) : Math.min(remaining, fit * 2)
    }
    if (!best)
      throw new ValidationError(`Page ${from + 1} exceeds the size limit on its own. Increase the maximum size or compress the PDF first.`)
    totalBytes += best.byteLength
    if (totalBytes > MAX_OUTPUT_MIB * 1024 * 1024)
      throw new ValidationError(`The parts would exceed ${MAX_OUTPUT_MIB} MiB in total. Split the PDF into smaller sections first.`)
    parts.push({ bytes: best, from, to: from + fit - 1 })
    from += fit
  }
  return parts
}

function visible(page: PDFPage) {
  const box = effectiveBox(page.getCropBox(), page.getMediaBox())
  const rotation = page.getRotation().angle % 360
  const [width, height] = visualSize(box, rotation)
  if (!(width > 0 && height > 0) || !Number.isFinite(width + height) || rotation % 90 !== 0)
    throw new ValidationError('A page has an invalid size or rotation.')
  return { box, rotation, width, height }
}

/** Copy both halves together so a scan's image stream is stored only once. */
export async function splitSpreads(input: Uint8Array, opts: SpreadOptions): Promise<Uint8Array> {
  checkSpread(opts)
  const src = await source(input)
  const selected = new Set(targetIndices(src.getPageCount(), opts.indices))
  const indices = src.getPageIndices().flatMap(i => selected.has(i) ? [i, i] : [i])
  const out = await PDFDocument.create({ updateMetadata: false })
  const pages = await copyKept(out, src, indices)
  for (const [at, page] of pages.entries()) {
    const index = indices[at]!
    if (selected.has(index)) {
      const { box, rotation, width, height } = visible(page)
      const { leftEnd, rightStart } = spreadCuts(opts, width * userUnit(page), index + 1)
      const first = indices[at - 1] !== index
      const left = first === (opts.order === 'ltr')
      const [x0, y0] = toUserSpace(box, rotation, left ? 0 : width * rightStart, 0)
      const [x1, y1] = toUserSpace(box, rotation, left ? width * leftEnd : width, height)
      const bounds: [number, number, number, number] = [
        Math.min(x0, x1), Math.min(y0, y1), Math.abs(x1 - x0), Math.abs(y1 - y0),
      ]
      page.setMediaBox(...bounds)
      page.setCropBox(...bounds)
      // Old print boxes may extend beyond the new sheet. Default them to its crop.
      for (const name of ['ArtBox', 'TrimBox', 'BleedBox']) page.node.delete(PDFName.of(name))
    }
    out.addPage(page)
  }
  applyInfo(out, [infoOf(src)])
  return saveCopy(out)
}

const PAPER = { a4: [595.276, 841.89], letter: [612, 792] } as const

/** Fit each visible page above its original page number, even for a blank page. */
export async function contactSheet(input: Uint8Array, opts: SheetOptions): Promise<Uint8Array> {
  checkSheet(opts)
  const src = await source(input)
  const indices = targetIndices(src.getPageCount(), opts.indices)
  const [short, long] = PAPER[opts.paper]
  const [width, height] = opts.orientation === 'portrait' ? [short, long] : [long, short]
  const margin = 20, gap = 10, caption = 16
  const cellWidth = (width - 2 * margin + gap) / opts.cols
  const cellHeight = (height - 2 * margin + gap) / opts.rows
  const cw = cellWidth - gap, ch = cellHeight - gap - caption
  const out = await PDFDocument.create({ updateMetadata: false })
  const font = await out.embedFont(StandardFonts.Helvetica)
  // Copy once to share resources across thumbnails, then embed from the same
  // context. Only the sheets are added to the page tree; saveCopy prunes the rest.
  const pages = await copyKept(out, src, indices)
  let sheet = out.addPage([width, height])
  for (const [i, page] of pages.entries()) {
    const slot = i % (opts.cols * opts.rows)
    if (i > 0 && !slot) sheet = out.addPage([width, height])
    const col = slot % opts.cols, row = Math.floor(slot / opts.cols)
    const centre = margin + col * cellWidth + cw / 2
    const bottom = height - margin - row * cellHeight - ch
    const { box, rotation, width: vw, height: vh } = visible(page)
    const scale = Math.min(cw / vw, ch / vh)
    const w = vw * scale, h = vh * scale
    const frame = { x: centre - w / 2, y: bottom + (ch - h) / 2, width: w, height: h }
    if (page.node.Contents()) {
      const image = await out.embedPage(page, {
        left: box.x, bottom: box.y, right: box.x + box.width, top: box.y + box.height,
      })
      // drawPage rotates about its origin. Map the original bottom-left to
      // the correct corner of the fitted rectangle before turning clockwise.
      const [x, y] = toUserSpace(frame, -rotation, 0, 0)
      sheet.drawPage(image, { x, y, xScale: scale, yScale: scale, rotate: degrees(-rotation) })
    }
    sheet.drawRectangle({ ...frame, borderColor: grayscale(0.72), borderWidth: 0.5 })
    const text = `Page ${indices[i]! + 1}`
    const size = Math.min(9, cw / font.widthOfTextAtSize(text, 1))
    sheet.drawText(text, { x: centre - font.widthOfTextAtSize(text, size) / 2, y: bottom - 12, size, font })
  }
  applyInfo(out, [infoOf(src)])
  return saveCopy(out)
}
