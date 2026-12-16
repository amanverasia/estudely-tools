import Papa from 'papaparse'
import { h } from '../dom'
import { userMessage } from '../lib/errors'
import { radioField } from '../ui/fields'
import { gridLimits, readSheet, type Separator, separators, type Sheet } from './csv-editor-data'
import { editGrid } from './csv-editor-grid'
import { writeCsv } from './data-csv'
import { type Setup, textOutput } from './types'
import './csv-editor.css'

function check(label: string) {
  const input = h('input', { type: 'checkbox', checked: true })
  return { input, el: h('label', { class: 'choice' }, input, h('span', {}, label)) }
}

const setup: Setup = ({ text, options, signal, changed }) => {
  text.placeholder = 'Name,Score\nA,12\nB,8'
  const delimiter = radioField<Separator | 'auto'>('Input delimiter', [
    ['auto', 'Detect'], [',', 'Comma'], ['\t', 'Tab'], [';', 'Semicolon'], ['|', 'Pipe'],
  ], 'auto')
  const header = check('First row contains column names')
  const protect = check('Protect against spreadsheet formulas')
  const info = h('div', { 'aria-live': 'polite', class: 'csv-info' })
  const host = h('div')
  const blank = h('button', { type: 'button', class: 'csv-blank' }, 'Start a blank table')
  options.append(delimiter.el, header.el, h('p', { class: 'hint' }, gridLimits),
    h('p', { class: 'hint' }, 'Grid edits update the input with quoted cells. Typing in the input or changing the delimiter resets grid undo.'),
    blank, info,
    h('p', { class: 'hint' },
      'Select a cell to edit its row or column. Add inserts after it. At cell edges, use arrows to move. Enter moves down, Shift+Enter adds a line and Tab leaves the grid. Ctrl/⌘+Z undoes a grid edit (last 20).'),
    host, h('div', { class: 'field' }, protect.el, h('span', { class: 'hint' },
      'Run saves comma-separated CSV. Protection adds an apostrophe before possible formulas, including signed numbers. Without it, formulas can run in a spreadsheet.')))
  let timer: number | undefined
  let current: { sheet: Sheet; grid: ReturnType<typeof editGrid> } | undefined
  function load(value: string) {
    window.clearTimeout(timer)
    const sheet = readSheet(value, delimiter.get())
    const grid = editGrid(sheet, header.input, () => {
      if (current?.sheet !== sheet || signal.aborted) return
      // Keep the editable source free of CSV export-only formula prefixes.
      text.value = Papa.unparse(sheet.rows, { delimiter: sheet.delimiter, quotes: true, newline: '\n' })
      changed()
    })
    current = { sheet, grid }
    info.replaceChildren(h('p', {}, `${delimiter.get() === 'auto' ? 'Detected' : 'Using'}: ${separators[sheet.delimiter]}`))
    if (sheet.padded.length) {
      const list = sheet.padded.slice(0, 5).join(', ') + (sheet.padded.length > 5 ? '…' : '')
      info.append(h('p', { class: 'notice' },
        `Uneven rows. Added empty cells to the end of shorter records (${list}, counting the first record as 1). All rows are kept.`))
    }
    host.replaceChildren(grid.el)
    return current
  }
  function refresh() {
    window.clearTimeout(timer)
    current = undefined
    host.replaceChildren()
    info.replaceChildren()
    blank.hidden = !!text.value
    if (!text.value) return
    timer = window.setTimeout(() => {
      try { load(text.value) }
      catch (err) { info.replaceChildren(h('p', { class: 'notice' }, userMessage(err))) }
    }, 140)
  }
  blank.addEventListener('click', () => {
    const choice = delimiter.get()
    const divider = choice === 'auto' ? ',' : choice
    text.value = header.input.checked ? `Column 1${divider}Column 2\n${divider}` : divider
    blank.hidden = true
    changed()
    load(text.value).grid.el.querySelector('textarea')?.focus()
  })
  text.addEventListener('input', refresh, { signal })
  delimiter.onChange(refresh)
  header.input.addEventListener('change', () => current?.grid.draw())
  signal.addEventListener('abort', () => window.clearTimeout(timer), { once: true })
  refresh()
  return {
    async run(ctx) {
      ctx.signal.throwIfAborted()
      const { sheet, grid } = current ?? load(ctx.text)
      grid.flush()
      if (sheet.padded.length) ctx.note('Shorter input rows were padded with empty cells. Review the table before saving.')
      return [textOutput(writeCsv(sheet.rows, protect.input.checked), 'edited.csv', 'text/csv')]
    },
  }
}

export default setup
