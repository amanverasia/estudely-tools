import Papa from 'papaparse'
import { ValidationError } from '../lib/errors'
import { inputLimit, parseJsonRecords, tableCellLimit, tableSizeError } from './json-workbench-core'

// Parse strings only. In particular a URL in a one-column CSV is a cell, never
// a location for Papa to download. Keep headers as ordinary text, not keys.
export function readRows(text: string, delimiter = ',', allowUneven = false) {
  if (text.length > inputLimit) throw new ValidationError(tableSizeError)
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
      if (cells > tableCellLimit) throw new ValidationError(tableSizeError)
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
  const { columns, records } = parseJsonRecords(text)
  const rows = [[...columns.keys()]]
  for (const record of records) {
    const row = Array<string>(columns.size).fill('')
    for (const { key, token } of record.children!) {
      // Only strings need unescaping. Numeric tokens must never pass through Number.
      if (token !== 'null') row[columns.get(JSON.parse(key!))!] = token.startsWith('"') ? JSON.parse(token) : token
    }
    rows.push(row)
  }
  return rows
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

interface Decimal { sign: number; digits: string; order: number }

// Keep the significant digits and the position of the decimal point relative
// to them. Sorting needs neither a floating-point conversion nor zero padding.
function numeric(cell: string): Decimal | undefined {
  // Extract tables protects signed numbers with a leading apostrophe. Accept
  // that prefix only for numeric analysis, leaving the actual cell untouched.
  const value = cell.trim().replace(/^'\s*(?=[+-])/, '')
  const match = /^([+-]?)(\d*)(?:\.(\d*))?(?:e([+-]?\d+))?$/i.exec(value)
  if (!match || (!match[2] && !match[3])) return undefined
  const whole = match[2]!, digits = whole + (match[3] ?? '')
  const first = digits.search(/[1-9]/)
  if (first < 0) return { sign: 0, digits: '', order: 0 }
  let end = digits.length
  while (digits[end - 1] === '0') end--
  const exponent = Number(match[4] ?? 0)
  const order = exponent + (whole.length - first)
  if (!Number.isSafeInteger(exponent) || !Number.isSafeInteger(order)) {
    throw new ValidationError('A number has an exponent too large to compare exactly.')
  }
  return { sign: match[1] === '-' ? -1 : 1, digits: digits.slice(first, end), order }
}

function compareNumbers(x: Decimal, y: Decimal) {
  const digits = x.digits === y.digits ? 0 : x.digits < y.digits ? -1 : 1
  return x.sign - y.sign || x.sign * (x.order - y.order || digits)
}

const MIN_NORMAL = 2 ** -1022

function analysisValue({ sign, digits, order }: Decimal) {
  if (!sign) return 0
  // The report displays 15 significant digits for fractions. Whole numbers
  // can use the full safe integer range. Exclude underflow and subnormals.
  const exponent = order - digits.length
  const n = Number(`${digits}e${exponent}`)
  if (n < MIN_NORMAL || n > Number.MAX_SAFE_INTEGER || (exponent < 0 && digits.length > 15)) {
    throw new ValidationError('A value or result is too large, too small or would lose precision. Use safe integers or decimals with at most 15 significant digits.')
  }
  return sign * n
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
    const keyed = result.map(row => ({ row, number: numeric(row[index]!) }))
    keyed.sort((a, b) => {
      const x = a.number, y = b.number
      const order = x === undefined && y === undefined ? collator.compare(a.row[index]!, b.row[index]!)
        : x === undefined ? 1 : y === undefined ? -1 : compareNumbers(x, y)
      return sort === 'asc' ? order : -order
    })
    for (const [i, { row }] of keyed.entries()) result[i] = row
  }
  if (header) result.unshift(tidy(rows[0]!))
  return result
}

export interface Point { label: string; value: number }

export function series(rows: string[][], header: boolean, choice: string, labels?: string) {
  const data = header ? rows.slice(1) : rows
  const chart = labels !== undefined
  const label = labels?.trim() ? column(rows, header, labels) : 0
  function auto() {
    const hasNumbers = (i: number) => data.some(row => numeric(row[i]!) !== undefined)
    // Prefer columns to the right of the labels, then earlier columns. A
    // single numeric column can still use row numbers as its labels.
    for (let i = chart ? label + 1 : 0; i < rows[0]!.length; i++) if (hasNumbers(i)) return i
    for (let i = 0; i < label; i++) if (hasNumbers(i)) return i
    return label
  }
  const index = choice.trim() ? column(rows, header, choice) : auto()
  const points: Point[] = []
  for (const [i, row] of data.entries()) {
    const number = numeric(row[index]!)
    if (!number) continue
    const value = analysisValue(number)
    const name = chart && (index !== label || labels?.trim()) ? row[label]!.trim() : ''
    points.push({ label: name || String(i + 1), value })
  }
  if (!points.length) throw new ValidationError('Choose a column containing numbers. Use a decimal point and no currency symbols.')
  const title = (header && rows[0]![index]!.trim()) || `Column ${index + 1}`
  return { title, points, skipped: data.length - points.length }
}

// Even two individually safe decimals can lose their difference in binary
// arithmetic. Accepted values round-trip through String and have bounded
// exponents, so sum integer coefficients at a common decimal scale.
function decimalSum(values: number[], halve = false) {
  let total = 0n, scale = 0
  for (const value of values) {
    if (value === 0) continue
    const number = numeric(String(value))
    if (!number) throw new ValidationError('Use finite numbers for statistics.')
    const places = number.digits.length - number.order
    if (places > scale) {
      total *= 10n ** BigInt(places - scale)
      scale = places
    }
    total += BigInt(number.sign) * BigInt(number.digits) * 10n ** BigInt(scale - places)
  }
  if (halve) { total *= 5n; scale++ }
  return analysisValue(numeric(`${total}e-${scale}`)!)
}

export function statistics(points: Point[]) {
  const values = points.map(p => p.value).sort((a, b) => a - b)
  const count = values.length
  const mid = Math.floor(count / 2)
  const median = count % 2 ? values[mid]! : decimalSum([values[mid - 1]!, values[mid]!], true)
  const sum = decimalSum(values), mean = sum / count
  if (sum !== 0 && Math.abs(mean) < MIN_NORMAL) throw new ValidationError('The mean is too small to calculate without losing precision.')
  return { count, sum, mean, median, minimum: values[0]!, maximum: values[count - 1]! }
}
