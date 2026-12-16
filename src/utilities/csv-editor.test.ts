// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest'
import { ValidationError } from '../lib/errors'
import setup from './csv-editor'
import { readSheet } from './csv-editor-data'
import { csvToJson, readRows, series, statistics } from './data-csv'
import type { Run } from './types'

const marker = 'ESDY-LEAK-7f3a9c'

describe('editor CSV intake', () => {
  it.each([',', '\t', ';', '|'])('detects %j outside quotes and keeps Unicode, embedded line breaks and blank records', delimiter => {
    const d = delimiter
    const input = `\uFEFFname${d}note\r\n001${d}"હા,;|\t ""done""\r\nदूसरी"\r\n\r\n""${d}\r\nend`
    const sheet = readSheet(input)
    expect(sheet.delimiter).toBe(d)
    expect(sheet.rows).toEqual([
      ['name', 'note'], ['001', 'હા,;|\t "done"\r\nदूसरी'], ['', ''], ['', ''], ['end', ''],
    ])
    expect(sheet.padded).toEqual([3, 5])
  })

  it('keeps extra fields, empty lines and trailing empty cells; the final record terminator adds no row', () => {
    expect(readSheet('a,b\nx,y,z\n,\n\n').rows).toEqual([['a', 'b', ''], ['x', 'y', 'z'], ['', '', ''], ['', '', '']])
    expect(readSheet('\n\n""\n').rows).toEqual([[''], [''], ['']])
    expect(readSheet('a;b\nA;1,2\nB;3,4').delimiter).toBe(';')
    expect(readSheet('a,b|c\n1,2|3', '|').rows).toEqual([['a,b', 'c'], ['1,2', '3']])
  })

  it('reports record and column without quoting the malformed cell', () => {
    for (const bad of [`"${marker}`, `${marker}"end`, `"${marker}"tail`]) {
      const parse = () => readSheet(`a,b\n"one\ntwo",${bad}`, ',')
      expect(parse).toThrow(/Record 2, column 2:/)
      expect(parse).not.toThrow(marker)
    }
  })

  it('refuses oversized input, long cells and excessive rectangular expansion before opening a partial grid', () => {
    for (const input of ['x'.repeat(1_000_001), 'x'.repeat(8193), '\n'.repeat(5001), ','.repeat(64),
      ','.repeat(49) + '\n'.repeat(1001), ('x'.repeat(998) + '\n').repeat(1000)]) {
      expect(() => readSheet(input)).toThrow(ValidationError)
    }
  })
})

afterEach(() => vi.useRealTimers())

function editor(value: string) {
  vi.useFakeTimers()
  const options = document.createElement('div')
  const text = document.createElement('textarea')
  text.value = value
  document.body.append(text, options)
  const controller = new AbortController()
  const { signal } = controller
  const op = setup({ id: 'csv-editor', options, text, signal, changed: vi.fn() })
  vi.runOnlyPendingTimers()
  const cell = (r: number, c: number) => options.querySelector<HTMLTextAreaElement>(
    `textarea[aria-label="${r === 0 ? 'Header' : `Row ${r}`}, column ${c}"]`)!
  const button = (name: string) => Array.from(options.querySelectorAll('button')).find(b => b.textContent === name)!
  function click(name: string) {
    const b = button(name)
    b.focus(); b.click()
  }
  function fill(input: HTMLTextAreaElement, next: string) {
    input.focus()
    input.value = next
    input.dispatchEvent(new Event('input', { bubbles: true }))
  }
  async function run() {
    const [out] = await op.run({ text: text.value, signal, files: [], note: vi.fn(), detail: vi.fn(),
      progress: vi.fn(), ops: {} as Run['ops'] })
    expect(out).toMatchObject({ type: 'text/csv', name: 'edited.csv' })
    return (out!.bytes as Blob).text()
  }
  return { cell, button, click, fill, run, text, options, controller }
}

it('edits headers and cells, inserts and reorders both axes, undoes deletions and quotes the full CSV', async () => {
  const { cell, click, fill, run, text, options } = editor(`name;value\n${marker};8\nB;-2`)
  fill(cell(0, 2), 'Score')
  fill(cell(1, 1), 'અ, "one"\nline')
  click('Move row down')
  expect(cell(2, 1).value).toBe('અ, "one"\nline')
  click('Move column right')
  expect(cell(0, 1).value).toBe('Score')
  click('Add column')
  fill(cell(0, 3), 'extra')
  click('Add row')
  fill(cell(1, 3), '\u200b＝1')
  click('Delete column')
  expect(cell(1, 3)).toBeNull()
  click('Undo')
  click('Delete row')
  expect(cell(1, 1).value).toBe('-2')
  click('Undo')
  const raw = [['Score', 'name', 'extra'], ['', '', '\u200b＝1'], ['-2', 'B', ''], ['8', 'અ, "one"\nline', '']]
  expect(readSheet(text.value).rows).toEqual(raw)
  const csv = await run()
  expect(csv).toContain('"અ, ""one""\nline"')
  expect(csv.endsWith('\r\n')).toBe(true)
  const rows = readRows(csv)
  expect(rows[1]![2]).toBe("'\u200b＝1")
  expect(rows[2]![0]).toBe("'-2")
  expect(statistics(series(rows, true, 'Score').points).sum).toBe(6)
  expect(series(rows, true, 'Score', 'name').points.map(p => p.value)).toEqual([-2, 8])
  expect(JSON.parse(csvToJson(rows, true))[2].name).toBe('અ, "one"\nline')
  options.querySelectorAll<HTMLInputElement>('input[type=checkbox]')[1]!.click()
  expect(readRows(await run())).toEqual(raw)
})

it('keeps a single keyboard stop, groups typing for undo and navigates across pages without losing edits', async () => {
  const { options, cell, fill, run, button } = editor('number\n' + Array.from({ length: 80 }, (_, i) => i + 1).join('\n'))
  expect(options.querySelectorAll('tbody tr')).toHaveLength(25)
  const input = cell(25, 1)
  fill(input, '2'); fill(input, '250')
  input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' }))
  expect(document.activeElement).toBe(cell(26, 1))
  expect(options.querySelectorAll('textarea[tabindex="0"]')).toHaveLength(1)
  expect(readRows(await run())[25]).toEqual(['250'])
  cell(26, 1).dispatchEvent(new KeyboardEvent('keydown', { key: 'z', ctrlKey: true }))
  expect(document.activeElement).toBe(cell(25, 1))
  expect(cell(25, 1).value).toBe('25')
  expect(button('Undo').disabled).toBe(true)
  expect(readRows(await run())).toHaveLength(81)
})

it('never exports a stale grid during a debounce, and clears deferred work on disposal', async () => {
  const { text, fill, run, cell, controller } = editor('a,b\n1,2')
  fill(text, `x,y\nb,"${marker}`)
  await expect(run()).rejects.toThrow(/Record 2, column 2/)
  expect(cell(1, 1)).toBeNull()
  fill(text, 'x|y\n1|2')
  expect(readRows(await run())).toEqual([['x', 'y'], ['1', '2']])
  fill(text, 'a,b\n3,4')
  controller.abort()
  vi.runOnlyPendingTimers()
  expect(cell(1, 1)).toBeNull()
})
