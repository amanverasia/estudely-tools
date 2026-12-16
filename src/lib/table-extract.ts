import type { PageViewport, PDFPageProxy } from 'pdfjs-dist'
import { CancelledError, ValidationError } from './errors'

// The edges and dividers use percentages of the displayed page, measured
// from the top left. Keep distances in points until the last step: a word
// space has to mean the same thing on a wide and a tall page.
export interface TableArea { left: number; top: number; right: number; bottom: number }
export const WHOLE_PAGE: TableArea = { left: 0, top: 0, right: 100, bottom: 100 }
interface Word { text: string; left: number; right: number; y: number; size: number; space: boolean }
export interface TableText { width: number; height: number; words: Word[] }
type TextChunk = Awaited<ReturnType<PDFPageProxy['getTextContent']>>
type TextItem = Extract<TextChunk['items'][number], { str: string }>

const MAX_ITEMS = 25_000
const MAX_CHARACTERS = 500_000
const MAX_COLUMNS = 40
const MAX_CELLS = 2_000
export const MAX_CELL_LENGTH = 4096
const PAGE_LIMIT = 'This page has too much text to read here. Try another page.'

function placeWords(item: TextItem, viewport: PageViewport, words: Word[]) {
  if (!item.str.trim()) return
  // Compose the baseline with pdf.js's viewport (CropBox, Rotate and UserUnit).
  const [a, b, c, d, x, y] = item.transform
  const [px, py] = viewport.convertToViewportPoint(x, y)
  const v = viewport.transform
  const vertical = item.dir === 'ttb'
  const angle = Math.atan2(v[1]! * a + v[3]! * b, v[0]! * a + v[2]! * b) + (vertical ? Math.PI / 2 : 0)
  const cos = Math.cos(angle), sin = Math.sin(angle)
  const scale = viewport.userUnit * viewport.scale
  const size = Math.hypot(c, d) * scale
  const length = Math.abs(vertical ? item.height : item.width) * scale
  if (![px, py, angle, size, length].every(Number.isFinite) || !size) return

  // Estimate the ink centre above the baseline. For a horizontal run with
  // spaces, approximate word positions by character count (no glyph boxes in
  // TextItem). Leave rotated and bidirectional runs in pdf.js's own order.
  function add(text: string, start: number, end: number, space: boolean) {
    if (words.length >= MAX_ITEMS) throw new ValidationError(PAGE_LIMIT)
    const along = length * (start + end) / (2 * item.str.length)
    const half = Math.abs(cos) * length * (end - start) / (2 * item.str.length)
    const centre = px + along * cos + size * 0.35 * sin
    words.push({ text, left: centre - half, right: centre + half, y: py + along * sin - size * 0.35 * cos, size, space })
  }
  if (item.dir !== 'ltr' || cos < 0.99) {
    add(item.str.trim(), 0, item.str.length, false)
    return
  }
  for (const match of item.str.matchAll(/\S+/gu)) {
    add(match[0], match.index, match.index + match[0].length, match.index > 0)
  }
}

/** Read only one page and stop the pdf.js stream on cancellation or overflow,
 * rather than accumulating an unbounded getTextContent() result. */
export async function readTableText(page: Pick<PDFPageProxy, 'getViewport' | 'streamTextContent'>, signal: AbortSignal): Promise<TableText> {
  if (signal.aborted) throw new CancelledError()
  const viewport = page.getViewport({ scale: 1 })
  const words: Word[] = []
  const reader = (page.streamTextContent() as ReadableStream<TextChunk>).getReader()
  // pdf.js requires an Error as the cancellation reason. A cancelled reader
  // ends a pending read immediately, even if the worker is still unwinding.
  const stop = () => { void reader.cancel(new CancelledError()).catch(() => {}) }
  signal.addEventListener('abort', stop, { once: true })
  let count = 0, chars = 0
  try {
    while (true) {
      const { value, done } = await reader.read()
      if (signal.aborted) throw new CancelledError()
      if (done) break
      count += value.items.length
      if (count > MAX_ITEMS) throw new ValidationError(PAGE_LIMIT)
      for (const item of value.items) {
        if (!('str' in item)) continue
        chars += item.str.length
        if (chars > MAX_CHARACTERS) throw new ValidationError(PAGE_LIMIT)
        placeWords(item, viewport, words)
      }
    }
    return { width: viewport.width, height: viewport.height, words }
  } catch (err) {
    if (!signal.aborted) stop()
    throw err
  } finally {
    signal.removeEventListener('abort', stop)
    reader.releaseLock()
  }
}

const middle = (word: Word) => (word.left + word.right) / 2

function groupRows(page: TableText, area: TableArea): Word[][] {
  const chosen = page.words.filter(word => {
    const x = 100 * middle(word) / page.width, y = 100 * word.y / page.height
    return x >= area.left && x <= area.right && y >= area.top && y <= area.bottom
  })
  // Drawing order and hasEOL often follow individual cells, not whole rows.
  const rows: Word[][] = []
  for (const word of chosen.sort((a, b) => a.y - b.y)) {
    const row = rows.at(-1)
    const first = row?.[0]
    if (row && first && word.y - first.y <= 0.45 * Math.min(first.size, word.size)) row.push(word)
    else rows.push([word])
  }
  for (const row of rows) row.sort((a, b) => a.left - b.left)
  return rows
}

// Find a common cut through overlapping wide gaps. A missing cell contributes
// one longer gap, not a new column; a spanning title doesn't erase other rows'
// gaps. Narrow gaps within a cell are dealt with separately when joining words.
function detectColumns(rows: Word[][], width: number): number[] {
  const gaps: { start: number; end: number }[] = []
  for (const row of rows) {
    let prev = row[0]!
    for (const word of row) {
      if (word.left - prev.right >= 0.8 * Math.min(prev.size, word.size)) {
        gaps.push({ start: prev.right, end: word.left })
      }
      if (word.right > prev.right) prev = word
    }
  }
  gaps.sort((a, b) => a.start - b.start)
  const cuts: number[] = []
  for (let i = 0; i < gaps.length;) {
    let { start, end } = gaps[i++]!
    while (i < gaps.length && gaps[i]!.start <= end) {
      start = gaps[i]!.start
      end = Math.min(end, gaps[i++]!.end)
    }
    cuts.push(Number((50 * (start + end) / width).toFixed(3)))
  }
  return cuts
}

export function extractTable(page: TableText, area: TableArea, manual?: number[]) {
  if (![area.left, area.right, area.top, area.bottom].every(n => n >= 0 && n <= 100)
    || area.left >= area.right || area.top >= area.bottom) {
    throw new ValidationError('Use edges from 0 to 100. Left must be before right, and top before bottom.')
  }
  const lines = groupRows(page, area)
  const dividers = manual ?? detectColumns(lines, page.width)
  if (dividers.length >= MAX_COLUMNS || (dividers.length + 1) * lines.length > MAX_CELLS) {
    throw new ValidationError('Choose a smaller area or fewer dividers. The preview is limited to 40 columns and 2,000 cells.')
  }
  if (dividers.some((n, i) => !(n > (dividers[i - 1] ?? area.left) && n < area.right))) {
    throw new ValidationError('Enter increasing divider positions between the left and right edges, separated by commas.')
  }
  const rows = lines.map(line => {
    const cells = Array<string>(dividers.length + 1).fill('')
    const previous: Word[] = []
    for (const word of line) {
      const x = 100 * middle(word) / page.width
      let column = 0
      while (column < dividers.length && x >= dividers[column]!) column++
      const prev = previous[column]
      const space = prev && (word.space || word.left - prev.right > 0.15 * Math.min(prev.size, word.size))
      cells[column] += (space ? ' ' : '') + word.text
      previous[column] = word
    }
    return cells
  })
  checkSize(rows)
  return { rows, dividers }
}

function checkSize(rows: string[][]) {
  let chars = 0
  for (const row of rows) {
    for (const cell of row) {
      chars += cell.length
      if (cell.length > MAX_CELL_LENGTH || chars > MAX_CHARACTERS) {
        throw new ValidationError('Choose a smaller area or shorten the text. The limit is 4,096 characters per cell and 500,000 per table.')
      }
    }
  }
}

// CSV quoting alone doesn't stop spreadsheets interpreting formulas. Include
// leading whitespace, format characters (e.g. BOM), and full-width prefixes.
const FORMULA = /^[\s\p{Cc}\p{Cf}]*[=+\-@＝＋－＠\t\r\n]/u

export function tableCsv(rows: string[][], protect = true): string {
  checkSize(rows)
  if (!rows.some(row => row.some(cell => cell.trim()))) throw new ValidationError('There is no text to export.')
  function quote(cell: string) {
    const prefix = protect && FORMULA.test(cell) ? "'" : ''
    return `"${prefix}${cell.replaceAll('"', '""')}"`
  }
  return `${rows.map(row => row.map(quote).join(',')).join('\r\n')}\r\n`
}
