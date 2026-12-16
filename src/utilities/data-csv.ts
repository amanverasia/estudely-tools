import Papa from 'papaparse'
import { ValidationError } from '../lib/errors'

const MAX_CELLS = 200_000
const TOO_LARGE = 'Use a smaller table. The limit is 2 million input characters and 200,000 cells.'

// Parse strings only. In particular a URL in a one-column CSV is a cell, never
// a location for Papa to download. Keep headers as ordinary text, not keys.
export function readRows(text: string, delimiter = ',', allowUneven = false) {
  if (text.length > 2_000_000) throw new ValidationError(TOO_LARGE)
  const rows: string[][] = []
  const bom = text.startsWith('\uFEFF') ? 1 : 0
  let cells = 0, start = bom
  Papa.parse<string[]>(text, {
    delimiter, download: false,
    step({ data, errors, meta }) {
      if (errors.length) throw new ValidationError('Check the quotes in your table. Double a quote inside a quoted cell.')
      // Papa's skipEmptyLines would also discard an explicitly quoted empty
      // value in a single-column CSV. Its cursor excludes any initial BOM.
      const blank = data.length === 1 && data[0] === '' && text[start] !== '"'
      start = bom + meta.cursor
      if (blank) return
      cells += data.length
      if (cells > MAX_CELLS) throw new ValidationError(TOO_LARGE)
      if (!allowUneven && rows.length && data.length !== rows[0]!.length) {
        throw new ValidationError('Use the same number of cells on each row. Quote values that contain separators or line breaks.')
      }
      rows.push(data)
    },
  })
  if (!rows.length) throw new ValidationError('Enter a table with at least one row.')
  return rows
}

// Match table-extract's policy, including invisible prefixes and full-width
// characters. Papa's built-in boolean option only checks the first character.
const FORMULA = /^[\s\p{Cc}\p{Cf}]*[=+\-@＝＋－＠\t\r\n]/u
export function writeCsv(rows: string[][], protect = true) {
  return `${Papa.unparse(rows, { quotes: true, escapeFormulae: protect && FORMULA })}\r\n`
}

export function csvToJson(rows: string[][], header: boolean) {
  const keys = header ? rows[0]! : rows[0]!.map((_, i) => `Column ${i + 1}`)
  if (keys.some(k => !k.trim()) || new Set(keys).size !== keys.length) {
    throw new ValidationError('Give each column a unique, non-empty name or turn off the header row.')
  }
  const data = header ? rows.slice(1) : rows
  // Long column names are repeated in every record, even in a tiny input CSV.
  if (JSON.stringify(keys).length * data.length > 8_000_000) {
    throw new ValidationError('Shorten the column names or convert fewer rows at a time.')
  }
  return JSON.stringify(data.map(row => Object.fromEntries(keys.map((key, i) => [key, row[i]]))), null, 2)
}

export function jsonToRows(text: string) {
  if (text.length > 2_000_000) throw new ValidationError(TOO_LARGE)
  let parsed: unknown
  try { parsed = JSON.parse(text.trim()) } catch {
    throw new ValidationError('Check the JSON syntax. Use an array of records with double-quoted keys.')
  }
  const shape = 'Use a non-empty JSON array of flat records. Values can be text, numbers, true, false or null.'
  if (!Array.isArray(parsed) || !parsed.length) throw new ValidationError(shape)
  const records = parsed as Record<string, unknown>[]
  const columns = new Set<string>()
  for (const record of records) {
    if (!record || typeof record !== 'object' || Array.isArray(record)) throw new ValidationError(shape)
    for (const [key, value] of Object.entries(record)) {
      if (value !== null && typeof value === 'object') throw new ValidationError(shape)
      if (typeof value === 'number' && (!Number.isFinite(value) || Math.abs(value) > Number.MAX_SAFE_INTEGER)) {
        throw new ValidationError('Put large numbers in quotes to preserve them as text.')
      }
      columns.add(key)
    }
    // A sparse array of records can expand dramatically into a rectangular table.
    if ((records.length + 1) * columns.size > MAX_CELLS) throw new ValidationError(TOO_LARGE)
  }
  if (!columns.size) throw new ValidationError(shape)
  const keys = [...columns]
  return [keys, ...records.map(record => keys.map(k => Object.hasOwn(record, k) ? String(record[k] ?? '') : ''))]
}

function column(rows: string[][], header: boolean, choice: string) {
  const key = choice.trim().toLowerCase()
  if (/^\d+$/.test(key)) {
    const index = Number(key) - 1
    if (index >= 0 && index < rows[0]!.length) return index
  } else if (header) {
    const names = rows[0]!.map(name => name.trim().toLowerCase())
    const index = names.indexOf(key)
    if (index >= 0 && names.lastIndexOf(key) === index) return index
  }
  throw new ValidationError('Choose a column by its number (starting at 1) or a unique header name.')
}

function numeric(cell: string) {
  // Extract tables protects signed numbers with a leading apostrophe. Accept
  // that prefix only for numeric analysis, leaving the actual cell untouched.
  const value = cell.trim().replace(/^'\s*(?=[+-])/, '')
  if (!/^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?$/i.test(value)) return undefined
  const n = Number(value)
  return Number.isFinite(n) ? n : undefined
}

interface Cleaning {
  header: boolean; trim: boolean; unique: boolean
  filter: string; filterColumn: string; sort: 'none' | 'asc' | 'desc'; sortColumn: string
}

export function cleanRows(rows: string[][], opts: Cleaning) {
  const { header, trim, unique, sort } = opts
  const query = opts.filter.toLowerCase()
  const filterBy = query && opts.filterColumn.trim() ? column(rows, header, opts.filterColumn) : undefined
  const seen = new Set<string>()
  const result: string[][] = []
  const contains = (s: string) => s.toLowerCase().includes(query)
  const tidy = (row: string[]) => trim ? row.map(s => s.trim()) : row
  for (let i = header ? 1 : 0; i < rows.length; i++) {
    const row = tidy(rows[i]!)
    if (query && !(filterBy === undefined ? row.some(contains) : contains(row[filterBy]!))) continue
    if (unique) {
      const key = JSON.stringify(row)
      if (seen.has(key)) continue
      seen.add(key)
    }
    result.push(row)
  }
  if (!result.length) throw new ValidationError('No data rows remain. Check the filter and header row.')
  if (sort !== 'none') {
    const index = column(rows, header, opts.sortColumn.trim() || '1')
    const collator = new Intl.Collator(undefined, { numeric: true })
    result.sort((a, b) => {
      const x = numeric(a[index]!), y = numeric(b[index]!)
      const order = x === undefined && y === undefined ? collator.compare(a[index]!, b[index]!)
        : x === undefined ? 1 : y === undefined ? -1 : x - y
      return sort === 'asc' ? order : -order
    })
  }
  if (header) result.unshift(tidy(rows[0]!))
  return result
}

export interface Point { label: string; value: number }

export function series(rows: string[][], header: boolean, choice: string, labels?: string) {
  const data = header ? rows.slice(1) : rows
  const chart = labels !== undefined
  const label = labels?.trim() ? column(rows, header, labels) : 0
  // For charts prefer a numeric column other than the category labels.
  const auto = () => rows[0]!.findIndex((_, i) => (!chart || i !== label) &&
    data.some(row => numeric(row[i]!) !== undefined))
  const index = choice.trim() ? column(rows, header, choice) : Math.max(0, auto())
  const points: Point[] = []
  for (const [i, row] of data.entries()) {
    const value = numeric(row[index]!)
    if (value === undefined) continue
    const name = chart && (index !== label || labels?.trim()) ? row[label]!.trim() : ''
    points.push({ label: name || String(i + 1), value })
  }
  if (!points.length) throw new ValidationError('Choose a column containing numbers. Use a decimal point and no currency symbols.')
  const title = (header && rows[0]![index]!.trim()) || `Column ${index + 1}`
  return { title, points, skipped: data.length - points.length }
}

export function statistics(points: Point[]) {
  const values = points.map(p => p.value).sort((a, b) => a - b)
  const count = values.length
  const mid = Math.floor(count / 2)
  const median = count % 2 ? values[mid]! : values[mid - 1]! / 2 + values[mid]! / 2
  // Compensate for small values lost when adding numbers of different magnitudes.
  let sum = 0, correction = 0
  for (const n of values) {
    const next = sum + n
    correction += Math.abs(sum) >= Math.abs(n) ? (sum - next) + n : (n - next) + sum
    sum = next
  }
  sum += correction
  if (!Number.isFinite(sum)) throw new ValidationError('The total is too large to calculate here.')
  return { count, sum, mean: sum / count, median, minimum: values[0]!, maximum: values[count - 1]! }
}
