import { h } from '../dom'
import { ValidationError } from '../lib/errors'
import { radioField, textField } from '../ui/fields'
import { cleanRows, csvToJson, jsonToRows, readRows, series, statistics, writeCsv } from './data-csv'
import { type Run, type Setup, textOutput } from './types'
import '../tools/defs/tables.css'

function check(label: string, hint?: string) {
  const input = h('input', { type: 'checkbox', checked: true })
  const el = h('div', { class: 'field' }, h('label', { class: 'choice' }, input, h('span', {}, label)),
    hint ? h('span', { class: 'hint' }, hint) : null)
  return { el, input }
}

function protection() {
  return check('Protect against spreadsheet formulas',
    'Adds an apostrophe before possible formulas, including signed numbers. Without it, formulas can run when you open the CSV.')
}

function preview(rows: string[][], header: boolean) {
  const count = rows.length - Number(header), columns = rows[0]!.length
  const head = rows[0]!.slice(0, 12)
  const clip = (s: string) => s.length > 120 ? `${s.slice(0, 119)}…` : s
  const names = head.map((value, i) => h('th', { scope: 'col' },
    header && value ? clip(value) : `Column ${i + 1}`))
  const body = h('tbody')
  for (const row of rows.slice(Number(header), Number(header) + 20)) {
    body.append(h('tr', {}, ...row.slice(0, 12).map(cell => h('td', {}, clip(cell)))))
  }
  const caption = `${count} data ${count === 1 ? 'row' : 'rows'} × ${columns} ${columns === 1 ? 'column' : 'columns'}`
  return h('div', { class: 'table-preview' },
    h('h3', {}, 'Table preview'),
    h('div', { class: 'table-scroll', tabindex: 0, role: 'region', 'aria-label': 'Table preview' },
      h('table', {}, h('caption', {}, caption, count > 20 || columns > 12 ? ' · Showing the first 20 rows and 12 columns at most' : ''),
        h('thead', {}, h('tr', {}, ...names)), body)))
}

function csvResult(ctx: Run, rows: string[][], header: boolean, protect: boolean, name: string) {
  const csv = writeCsv(rows, protect)
  ctx.detail(preview(rows, header))
  return [textOutput(csv, name, 'text/csv')]
}

const clean: Setup = ({ options }) => {
  const header = check('First row contains column names')
  const trim = check('Trim spaces')
  const unique = check('Remove duplicate rows')
  const filter = textField('Keep rows containing', { hint: 'Matches text regardless of case.' })
  const filterColumn = textField('Filter column', { placeholder: 'Any column' })
  const sort = radioField('Sort rows', [['none', 'Keep order'], ['asc', 'Ascending'], ['desc', 'Descending']], 'none')
  const sortColumn = textField('Sort column', { placeholder: 'First column' })
  const protect = protection()
  options.append(h('div', { class: 'field-row' }, header.el, trim.el, unique.el),
    h('p', { class: 'blurb' }, 'Choose columns by name or number, starting at 1. Leave the filter empty to keep all rows.'),
    h('div', { class: 'field-row' }, filter.el, filterColumn.el),
    h('div', { class: 'field-row' }, sort.el, sortColumn.el), protect.el)
  return {
    async run(ctx) {
      ctx.signal.throwIfAborted()
      const rows = cleanRows(readRows(ctx.text), {
        header: header.input.checked, trim: trim.input.checked, unique: unique.input.checked,
        filter: filter.get(), filterColumn: filterColumn.get(), sort: sort.get(), sortColumn: sortColumn.get(),
      })
      return csvResult(ctx, rows, header.input.checked, protect.input.checked, 'cleaned.csv')
    },
  }
}

const convert: Setup = ({ options, text, signal }) => {
  const direction = radioField('Conversion', [['json', 'CSV to JSON'], ['csv', 'JSON to CSV']], 'json')
  const header = check('First row contains column names', 'CSV cells stay as text, including leading zeroes.')
  const protect = protection()
  const hint = h('p', { class: 'blurb' }, 'Use an array of flat records. Missing or null values become empty cells.')
  function update() {
    const toJson = direction.get() === 'json'
    header.el.hidden = !toJson
    protect.el.hidden = hint.hidden = toJson
    text.placeholder = toJson ? 'Name,Score\nA,12\nB,8' : '[{"Name":"A","Score":12},{"Name":"B","Score":8}]'
  }
  let chosen = false
  direction.onChange(() => { chosen = true; update() })
  function detect() {
    if (chosen) return
    direction.set(/^\s*\[\s*\{/.test(text.value) ? 'csv' : 'json')
    update()
  }
  text.addEventListener('input', detect, { signal })
  detect()
  options.append(direction.el, header.el, hint, protect.el)
  return {
    async run(ctx) {
      ctx.signal.throwIfAborted()
      if (direction.get() === 'json') {
        const json = csvToJson(readRows(ctx.text), header.input.checked)
        return [textOutput(json, 'records.json', 'application/json')]
      }
      return csvResult(ctx, jsonToRows(ctx.text), true, protect.input.checked, 'records.csv')
    },
  }
}

const numbers: Setup = ({ id, options }) => {
  const header = check('First row contains column names')
  const value = textField('Value column', { placeholder: 'Automatic', hint: 'Name or number, starting at 1.' })
  const label = textField('Label column', { placeholder: 'First column', hint: 'Name or number, starting at 1.' })
  const kind = radioField('Chart type', [['bar', 'Bar'], ['line', 'Line']], 'bar')
  const title = textField('Chart title', { placeholder: 'Value column name' })
  const chart = id === 'chart'
  options.append(header.el, h('div', { class: 'field-row' }, chart ? label.el : null, value.el),
    h('p', { class: 'blurb' }, 'Automatic uses the first column with numbers', chart ? ' after the labels, if available' : '',
      '. Blank and non-numeric cells are skipped.'))
  if (chart) options.append(h('div', { class: 'field-row' }, kind.el, title.el))
  return {
    async run(ctx) {
      ctx.signal.throwIfAborted()
      const data = series(readRows(ctx.text), header.input.checked, value.get(), chart ? label.get() : undefined)
      if (chart) {
        const { drawChart } = await import('./data-chart')
        const bytes = await drawChart(data.points, title.get().trim() || data.title, kind.get(), ctx.signal)
        if (data.skipped) ctx.note(`Skipped ${data.skipped} blank or non-numeric values.`)
        const rows = [['Label', data.title], ...data.points.map(p => [p.label, String(p.value)])]
        ctx.detail(h('details', {}, h('summary', {}, 'Chart data'), preview(rows, true)))
        return [{ type: 'image/png', name: 'chart.png', bytes }]
      }
      const stats = statistics(data.points)
      const lines = Object.entries(stats).map(([key, n]) =>
        `${key[0]!.toUpperCase()}${key.slice(1)}: ${Number.isInteger(n) ? n : Number(n.toPrecision(15))}`)
      const report = [`Column: ${data.title}`, ...lines, `Skipped (blank or non-numeric): ${data.skipped}`]
      return [textOutput(report.join('\n'), 'statistics.txt')]
    },
  }
}

const setup: Setup = editor => {
  editor.text.placeholder = 'Name,Score\nA,12\nB,8'
  switch (editor.id) {
    case 'clean-csv': return clean(editor)
    case 'csv-json': return convert(editor)
    case 'chart': case 'stats': return numbers(editor)
    case 'table-csv': {
      const protect = protection()
      editor.text.placeholder = 'Name\tScore\nA\t12\nB\t8'
      editor.options.append(h('p', { class: 'blurb' }, 'Paste cells separated by tabs, with each row on a new line.'), protect.el)
      return {
        async run(ctx) {
          ctx.signal.throwIfAborted()
          return csvResult(ctx, readRows(ctx.text, '\t'), false, protect.input.checked, 'table.csv')
        },
      }
    }
    default: throw new ValidationError('Choose a data tool.')
  }
}
export default setup
