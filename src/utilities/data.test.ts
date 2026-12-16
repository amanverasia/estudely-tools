// @vitest-environment jsdom
import { Canvas, loadImage } from '@napi-rs/canvas'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { ValidationError } from '../lib/errors'
import { tableCsv } from '../lib/table-extract'
import { useCanvasFonts } from '../test/canvas-fonts'
import setup from './data'
import { cleanRows, csvToJson, jsonToRows, readRows, series, statistics, writeCsv } from './data-csv'
import type { Run } from './types'

afterEach(() => vi.restoreAllMocks())

describe('CSV and pasted tables', () => {
  it('preserves quoted tabs, commas, embedded newlines, quotes, leading zeroes and empty cells', () => {
    const rows = readRows('\uFEFFid\tnote\textra\r\n001\t"a\tb, ""c""\r\nd"\t\r\n', '\t')
    expect(rows).toEqual([['id', 'note', 'extra'], ['001', 'a\tb, "c"\r\nd', '']])
    expect(readRows(writeCsv(rows))).toEqual(rows)
    expect(readRows('\uFEFFname\r\n""\r\n\r\nA\r\n')).toEqual([['name'], [''], ['A']])
  })

  it('protects formula-like values on CSV output just as the PDF extractor does', () => {
    const rows = [['=1+1', '  +42', '-2', '\u200b@name', '＝x', '\ttext', '\ntext', 'plain', "'-5"]]
    expect(writeCsv(rows)).toBe(tableCsv(rows))
    expect(writeCsv(rows, false)).toBe(tableCsv(rows, false))
  })

  it('filters literally, trims before deduplication and sorts numbers without moving the header', () => {
    const rows = readRows('name,price\n Tea+,10\nTea+,10\nCoffee,3\ntea+,2\nTea+,-4')
    const result = cleanRows(rows, { header: true, trim: true, unique: true,
      filter: 'tea+', filterColumn: 'NAME', sort: 'asc', sortColumn: '2' })
    expect(result).toEqual([['name', 'price'], ['Tea+', '-4'], ['tea+', '2'], ['Tea+', '10']])
  })

  it.each(['asc', 'desc'] as const)('sorts signed numbers exactly in %s order without changing their spelling', sort => {
    const ordered = ["'-9007199254740993", '-9007199254740992', '-1e-400', '0', '1e-400', '.05',
      '2', '9007199254740992', "'+9007199254740993", '9007199254740993.01', '1e400']
    const input = sort === 'asc' ? ordered.toReversed() : ordered
    const rows = [['amount'], ...input.map(value => [value])]
    const result = cleanRows(rows, { header: true, trim: false, unique: false, filter: '', filterColumn: '', sort, sortColumn: 'amount' })
    expect(result.flat()).toEqual(['amount', ...input.toReversed()])
  })

  it('converts flat records with sparse and prototype-like keys without treating strings as numbers', () => {
    const records = csvToJson(readRows('__proto__,constructor,id\nhello,world,0001'), true)
    expect(JSON.parse(records)[0]).toEqual(JSON.parse('{"__proto__":"hello","constructor":"world","id":"0001"}'))
    expect(jsonToRows('[{"a":false,"__proto__":1},{"constructor":null,"b":"=2"}]'))
      .toEqual([['a', '__proto__', 'constructor', 'b'], ['false', '1', '', ''], ['', '', '', '=2']])
    expect(() => csvToJson([['id', 'id'], ['001', '002']], true)).toThrow(ValidationError)
    expect(() => jsonToRows('[{"nested":[1,2]}]')).toThrow(ValidationError)
  })

  it('keeps number spellings, source column order and decoded strings, with formula protection on export', () => {
    const rows = jsonToRows(String.raw`[{"10":1234567890123456.78,"2":1e-400,"n":-0,"note":"\u003d1"},
      {"n":9007199254740993,"2":1.2300E+0999,"note":"null"}]`)
    expect(rows).toEqual([['10', '2', 'n', 'note'], ['1234567890123456.78', '1e-400', '-0', '=1'],
      ['', '1.2300E+0999', '9007199254740993', 'null']])
    expect(writeCsv(rows)).toContain(`"1234567890123456.78","1e-400","'-0","'=1"`)
  })

  it('rejects repeated keys within a record, including escaped equivalents, without revealing them', () => {
    const marker = 'ESDY-LEAK-7f3a9c'
    for (const key of [marker, `\\u0045${marker.slice(1)}`]) {
      const convert = () => jsonToRows(`[{"${marker}":null,"${key}":2}]`)
      expect(convert).toThrow(/Repeated keys/)
      expect(convert).not.toThrow(marker)
    }
    expect(jsonToRows('[{"x":1},{"\\u0078":2}]')).toEqual([['x'], ['1'], ['2']])
  })

  it('uses the CSV input and expanded-cell budgets independently of the JSON tree limit', () => {
    const records = `[${'{"x":1},'.repeat(24_999)}{"x":2}]`
    expect(jsonToRows(records)).toHaveLength(25_001)
    const sparse = Array.from({ length: 499 }, (_, i) => ({ [i % 400]: i }))
    expect(jsonToRows(JSON.stringify(sparse))).toHaveLength(500)
    expect(() => jsonToRows(JSON.stringify([...sparse, {}]))).toThrow(/200,000 cells/)
    expect(() => jsonToRows(' '.repeat(2_000_000) + '[{"x":1}]')).toThrow(/2 million/)
  })

  it('rejects malformed data with fixed messages rather than echoing it', () => {
    const marker = 'ESDY-LEAK-7f3a9c'
    for (const run of [() => jsonToRows(`[${marker}]`), () => readRows(`"open,${marker}`),
      () => readRows(`a,b\n${marker}`)]) {
      expect(run).toThrow(ValidationError)
      expect(run).not.toThrow(marker)
    }
  })
})

describe('numeric CSV columns', () => {
  it.each(['Region', '2'])('prefers numeric columns after %s, with an explicit override and a fallback', label => {
    const rows = readRows('ID,Region,Score\n101,North,7\n102,South,9')
    expect(series(rows, true, '', label)).toEqual({ title: 'Score', skipped: 0,
      points: [{ label: 'North', value: 7 }, { label: 'South', value: 9 }] })
    const ids = { title: 'ID', skipped: 0, points: [{ label: 'North', value: 101 }, { label: 'South', value: 102 }] }
    expect(series(rows, true, 'ID', label)).toEqual(ids)
    expect(series(readRows('ID,Region,Note\n101,North,a\n102,South,b'), true, '', label)).toEqual(ids)
    expect(series(rows, true, '').title).toBe('ID')
  })

  it('refuses lossy numeric analysis instead of counting rounded values or skipping them', () => {
    for (const value of ['9007199254740993', "'-9007199254740992", '1234567890123456.78', '1e-400', '1e-320', '1e400']) {
      const rows = readRows(`label,amount\nA,0\nB,${value}`)
      expect(() => series(rows, true, '')).toThrow(/precision/)
      expect(() => series(rows, true, 'amount', 'label')).toThrow(/precision/)
    }
    expect(() => series(readRows('amount\n9007199254740993\n-9007199254740992'), true, '')).toThrow(/precision/)
  })

  it('keeps safe opposite signs and small nonzero values distinct, and rejects an unsafe total', () => {
    const stats = (values: string) => statistics(series(readRows(`amount\n${values}`), true, '').points)
    expect(stats("'+9007199254740991\n'-9007199254740990")).toMatchObject({ sum: 1, mean: 0.5, median: 0.5 })
    expect(stats('12345678901234.5\n-12345678901234.4')).toMatchObject({ sum: 0.1, mean: 0.05, median: 0.05 })
    expect(stats('1e-300\n0')).toMatchObject({ sum: 1e-300, mean: 5e-301, median: 5e-301 })
    expect(() => stats('9007199254740991\n2')).toThrow(/precision/)
    expect(() => stats('1e-307\n0\n0\n0\n0')).toThrow(/precision/)
  })

  it('reads signed values from a protected PDF table, and skips blanks and non-numbers', () => {
    const csv = tableCsv([['Day', 'Change'], ['M', '-8'], ['T', '+4'], ['W', ''], ['T', '3.5'], ['F', '5x'], ['S', '0']])
    const data = series(readRows(csv), true, 'Change', '1')
    expect(data.skipped).toBe(2)
    expect(data.points.map(p => p.label)).toEqual(['M', 'T', 'T', 'S'])
    expect(statistics(data.points)).toEqual({ count: 4, sum: -0.5, mean: -0.125, median: 1.75, minimum: -8, maximum: 4 })
  })

  it('can use a single headerless column and rejects a column with no numbers', () => {
    const data = series(readRows('8\n2\n4'), false, '')
    expect(statistics(data.points).median).toBe(4)
    expect(() => series(readRows('no\n0xF\nNaN'), true, '1')).toThrow(ValidationError)
  })
})

it('previews untrusted table cells as text nodes and returns only a CSV', async () => {
  const signal = new AbortController().signal
  const op = setup({ id: 'clean-csv', options: document.createElement('div'), signal,
    text: document.createElement('textarea'), changed: vi.fn() })
  const detail = document.createElement('div')
  const out = await op.run({ text: 'label,total\n<img src=x>,2\n <img src=x>,2', files: [], signal,
    ops: {} as Run['ops'], note: vi.fn(), progress: vi.fn(), detail: el => detail.append(el) })
  expect(out).toMatchObject([{ type: 'text/csv' }])
  expect(detail.querySelector('table')?.textContent).toContain('<img src=x>')
  expect(detail.querySelector('img')).toBeNull()
  expect(detail.querySelectorAll('tbody tr')).toHaveLength(1)
})

it.each(['bar', 'line'] as const)('renders a signed %s chart with labels in the PNG', async kind => {
  useCanvasFonts('Regular', 'Bold')
  const { drawChart } = await import('./data-chart')
  const create = document.createElement.bind(document)
  vi.spyOn(document, 'createElement').mockImplementation((name: string) =>
    name === 'canvas' ? new Canvas(1, 1) as unknown as HTMLCanvasElement : create(name))
  const signal = new AbortController().signal
  const points = [{ label: 'North', value: -4 }, { label: 'South', value: 8 }]
  const blob = await drawChart(points, 'Net change', kind, signal)
  const image = await loadImage(Buffer.from(await blob.arrayBuffer()))
  const ctx = new Canvas(image.width, image.height).getContext('2d')
  ctx.drawImage(image, 0, 0)
  const hasInk = (y: number, height: number) => ctx.getImageData(0, y, image.width, height).data.some(v => v < 100)
  expect(hasInk(0, 80)).toBe(true) // title
  expect(hasInk(100, image.height - 320)).toBe(true) // plot
  expect(hasInk(image.height - 180, 180)).toBe(true) // category labels
})
