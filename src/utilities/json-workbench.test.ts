import { afterEach, describe, expect, it, vi } from 'vitest'
import { CancelledError, ValidationError } from '../lib/errors'
import { csvToJson, jsonToRows } from './data-csv'
import { runJson } from './json-workbench'
import { type JsonRequest, processJson } from './json-workbench-core'
import { isCsvReady, jsonOutput } from './json-workbench-handoff'

const marker = 'ESDY-LEAK-7f3a9c'
const parse = (text: string, mode: JsonRequest['mode'] = 'format') => processJson({ text, mode, indent: '  ' })

describe('JSON grammar and lossless output', () => {
  it.each(['""', 'true', 'false', 'null', '-0', '1.2300E-02', '[]', '{}', '"🦋ઉદાહરણ"', '"\\uD83D\\uDE00"'])(
    'accepts a top-level %s without changing the literal', token => {
      expect(parse(`\r\n\t${token} `, 'minify').result).toBe(token)
      expect(parse(`\r\n\t${token} `, 'validate').result).toBe(`\r\n\t${token} `)
      expect(parse(token).csvReady).toBe(false)
    })

  it('keeps order, escaped duplicate keys, unsafe numbers and raw string escapes in the output and tree', () => {
    const text = String.raw`{"10":[{"a":-0,"1":1e999,"\u0061":90071992547409931234}],"2":"\n\\\"\/","a":1.00000000000000001}`
    const result = parse(text)
    expect(result.duplicates).toBe(1)
    expect(result.risky).toBe(4)
    expect(result.root.children?.map(item => item.key)).toEqual(['"10"', '"2"', '"a"'])
    expect(result.root.children![0]!.children![0]!.children!.map(item => item.token)).toEqual(['-0', '1e999', '90071992547409931234'])
    expect(result.result).toContain('\n      "\\u0061": 90071992547409931234')
    expect(parse(result.result, 'minify').result).toBe(text)
  })

  it('gives one-based line and character positions without quoting any source', () => {
    const failure = () => parse(`{\r\n "key":"${marker}",\r\n "🌱": }`)
    expect(failure).toThrow(/line 3, column 7: Expected a JSON value/)
    expect(failure).not.toThrow(marker)
    expect(() => parse('[\n  2,\n]')).toThrow(/line 3, column 1: Remove the trailing comma/)
    expect(() => parse('["ab\\ux000"]')).toThrow(/line 1, column 7/)
  })

  it('rejects malformed primitives, strings, delimiters and extra content consistently', () => {
    for (const value of ['', '  ', '1.', '.5', '01', '-.1', '-', '1e+', 'NaN', 'Infinity', 'True', 'null false',
      '[]{}', 'true,', '1\u00a0', '"\\xAA"', '"abc', '"a\nb"', '{"k":}', '[,]', '[0,]', '{a:1}', '{"a" 2}', '[[1]']) {
      expect(() => parse(value)).toThrow(ValidationError)
    }
  })

  it('bounds depth, input, value count and expanded output independently', () => {
    const nested = '['.repeat(100) + '0' + ']'.repeat(100)
    expect(parse(nested).count).toBe(101)
    expect(() => parse(`[${nested}]`)).toThrow(/100 levels/)
    expect(() => parse(' '.repeat(2_000_001))).toThrow(/2,000,000/)
    expect(() => parse(`[${'0,'.repeat(49_999)}0]`)).toThrow(/50,000 values/)
    const inflated = nested.replace('0', '0,'.repeat(20_000) + '0')
    expect(() => parse(inflated)).toThrow(/4,000,000/)
    expect(parse(inflated, 'minify').result).toBe(inflated)
  })
})

describe('CSV handoff', () => {
  it('recognises flat, sparse records and CSV-derived strings by blob even after renaming', async () => {
    const rows = [['__proto__', 'score', 'note'], ['A', '001', 'hi\nહા']]
    const parsed = parse(csvToJson(rows, true))
    const output = jsonOutput(parsed.result, parsed.csvReady)
    expect(output).toMatchObject({ name: 'records.json', type: 'application/json' })
    output.name = 'renamed.json'
    expect(isCsvReady(output.bytes)).toBe(true)
    expect(jsonToRows(await output.bytes.text())).toEqual(rows)
    expect(parse('[{"id":1,"flag":false},{"value":null}]').csvReady).toBe(true)
  })

  it('excludes non-tabular or lossy inputs and excessive sparse tables', () => {
    const wide = JSON.stringify(Array.from({ length: 450 }, (_, i) => ({ [i]: i })))
    for (const text of ['[]', '[{}]', '[null]', '[[1]]', '[{"a":1},2]', '[{"a":[]}]', '[{"x":{}}]',
      '[{"a":5,"\\u0061":3}]', '[{"n":1e999}]', '[{"n":1e-999}]', '[{"n":9999999999999999}]', wide]) {
      const data = parse(text)
      const output = jsonOutput(data.result, data.csvReady)
      expect(output.name).toBe('document.json')
      output.name = 'records.json'
      expect(isCsvReady(output.bytes)).toBe(false)
    }
  })
})

afterEach(() => vi.unstubAllGlobals())

it('cancels an in-flight job by terminating its worker, and starts a new worker on retry', async () => {
  const terminate = vi.fn()
  let attempts = 0
  vi.stubGlobal('Worker', class {
    terminate = terminate
    onmessage!: (event: { data: unknown }) => void
    postMessage(request: JsonRequest) {
      if (++attempts > 1) this.onmessage({ data: processJson(request) })
    }
  })
  const request: JsonRequest = { text: '["a"]', mode: 'minify', indent: '  ' }
  const first = new AbortController()
  const job = runJson(request, first.signal)
  first.abort()
  await expect(job).rejects.toThrow(CancelledError)
  expect(terminate).toHaveBeenCalledTimes(1)
  await expect(runJson(request, new AbortController().signal)).resolves.toMatchObject({ result: '["a"]' })
  expect(terminate).toHaveBeenCalledTimes(2)
})
