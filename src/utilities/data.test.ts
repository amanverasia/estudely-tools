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

  it('converts flat records with sparse and prototype-like keys without treating strings as numbers', () => {
    const records = csvToJson(readRows('__proto__,constructor,id\nhello,world,0001'), true)
    expect(JSON.parse(records)[0]).toEqual(JSON.parse('{"__proto__":"hello","constructor":"world","id":"0001"}'))
    expect(jsonToRows('[{"a":false,"__proto__":1},{"constructor":null,"b":"=2"}]'))
      .toEqual([['a', '__proto__', 'constructor', 'b'], ['false', '1', '', ''], ['', '', '', '=2']])
    expect(() => csvToJson([['id', 'id'], ['001', '002']], true)).toThrow(ValidationError)
    expect(() => jsonToRows('[{"nested":[1,2]}]')).toThrow(ValidationError)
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
