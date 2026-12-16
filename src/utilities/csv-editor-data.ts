import { ValidationError } from '../lib/errors'

export const separators = { ',': 'Comma', '\t': 'Tab', ';': 'Semicolon', '|': 'Pipe' }
export type Separator = keyof typeof separators
export const gridLimits = 'Limits: 5,000 rows including the header, 64 columns, 50,000 cells, 8,192 characters per cell and 1,000,000 characters in the input and quoted grid.'

// Compare separators across logical records. Ignore delimiters and line
// breaks inside strings (a doubled quote changes the state twice).
function detect(text: string) {
  const candidates = Object.keys(separators) as Separator[]
  const sample: number[][] = []
  let counts = candidates.map(() => 0), quoted = false
  function finish() {
    if (!counts.some(Boolean)) return
    sample.push(counts)
    counts = candidates.map(() => 0)
  }
  for (let i = 0; i < text.length && sample.length < 32; i++) {
    const c = text[i]!
    if (c === '"') quoted = !quoted
    else if (!quoted) {
      if (c === '\r' || c === '\n') finish()
      else {
        const index = candidates.indexOf(c as Separator)
        if (index >= 0) counts[index]!++
      }
    }
  }
  finish()
  let best: Separator = ',', score = 0
  candidates.forEach((separator, i) => {
    const nonzero = sample.map(row => row[i]!).filter(Boolean)
    if (!nonzero.length) return
    const consistent = Math.max(...nonzero.map(n => nonzero.filter(v => v === n).length))
    // Prefer coverage, then a repeated field count, then the wider first row.
    const rank = nonzero.length * 10_000 + consistent * 100 + Math.min(99, nonzero[0]!)
    if (rank > score) { score = rank; best = separator }
  })
  return best
}

const maxCell = 8192
const longCell = 'A cell exceeds 8,192 characters.'
export function cellCost(value: string) {
  if (value.length > maxCell) throw new ValidationError(longCell)
  // Two quotes, a separator (or newline) and one extra per escaped quote.
  let cost = value.length + 3
  for (let i = value.indexOf('"'); i >= 0; i = value.indexOf('"', i + 1)) cost++
  return cost
}

export function checkCost(size: number) {
  if (size > 1_000_000) throw new ValidationError('The quoted grid exceeds 1,000,000 characters.')
  return size
}

function checkShape(height: number, width: number) {
  if (height > 5000 || width > 64 || width * height > 50_000) {
    throw new ValidationError('Use a smaller grid. The limit is 5,000 rows, 64 columns and 50,000 cells after padding.')
  }
}

export function gridCost(rows: string[][]) {
  checkShape(rows.length, rows[0]!.length)
  let size = 0
  for (const row of rows) for (const value of row) size += cellCost(value)
  return checkCost(size)
}

// Unlike the analysis tools, the editor must retain even completely blank
// records and reject ambiguous quotes rather than guessing at a repair.
export function readSheet(text: string, choice: Separator | 'auto' = 'auto') {
  if (text.length > 1_000_000) throw new ValidationError('Use at most 1,000,000 input characters.')
  if (text.startsWith('\uFEFF')) text = text.slice(1)
  if (!text) throw new ValidationError('Enter a table or open a CSV file first.')
  const delimiter = choice === 'auto' ? detect(text) : choice
  const rows: string[][] = []
  let pos = 0, width = 0
  const lineEnd = () => text[pos] === '\r' || text[pos] === '\n'
  while (pos < text.length) {
    const row: string[] = []
    function fail(hint: string): never {
      throw new ValidationError(`Record ${rows.length + 1}, column ${row.length + 1}: ${hint}`)
    }
    while (true) {
      const start = pos
      let value: string
      if (text[pos] === '"') {
        pos++
        while (true) {
          const quote = text.indexOf('"', pos)
          if (quote < 0) fail('Close the quoted cell with a double quote.')
          if (quote - start - 1 > maxCell * 2) fail(longCell)
          pos = quote + 1
          if (text[pos] !== '"') break
          pos++
        }
        if (pos < text.length && !lineEnd() && text[pos] !== delimiter) {
          fail('Expected a separator or line break after the closing quote. Check the delimiter or double internal quotes.')
        }
        value = text.slice(start + 1, pos - 1).replaceAll('""', '"')
      } else {
        while (pos < text.length && !lineEnd() && text[pos] !== delimiter) {
          if (text[pos] === '"') fail('Quote the whole cell and double any quotes inside it.')
          if (pos - start >= maxCell) fail(longCell)
          pos++
        }
        value = text.slice(start, pos)
      }
      if (value.length > maxCell) fail(longCell)
      row.push(value)
      width = Math.max(width, row.length)
      checkShape(rows.length + 1, width)
      if (text[pos] !== delimiter) break
      pos++
    }
    rows.push(row)
    if (text[pos] === '\r') pos++
    if (text[pos] === '\n') pos++
  }
  const padded: number[] = []
  for (const [index, row] of rows.entries()) {
    if (row.length === width) continue
    padded.push(index + 1)
    while (row.length < width) row.push('')
  }
  return { rows, delimiter, padded, size: gridCost(rows) }
}

export type Sheet = ReturnType<typeof readSheet>
