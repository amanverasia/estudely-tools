import { h } from '../dom'
import { userMessage } from '../lib/errors'
import { cellCost, checkCost, gridCost, type Sheet } from './csv-editor-data'

type Action = 'add' | 'delete' | 'back' | 'forward'
function rearrange<T>(items: T[], index: number, action: Action, empty: T) {
  const copy = items.slice()
  if (action === 'add') copy.splice(index + 1, 0, empty)
  else if (action === 'delete') copy.splice(index, 1)
  else copy.splice(index + (action === 'back' ? -1 : 1), 0, ...copy.splice(index, 1))
  return copy
}

interface Snapshot { rows: string[][]; size: number; row: number; col: number }

export function editGrid(sheet: Sheet, header: HTMLInputElement, commit: () => void) {
  // Snapshots share untouched rows. Coalesce typing in one cell into one
  // undo step and serialise the source only when the edit is committed.
  const history: Snapshot[] = []
  let row = 0, col = 0, start = Number(header.checked), editing = false
  let active: HTMLTextAreaElement | undefined
  const first = () => Number(header.checked)
  const width = () => sheet.rows[0]!.length
  const pageSize = () => Math.min(25, Math.floor(300 / width()))
  const name = (r: number, c: number) => `${r < first() ? 'Header' : `Row ${r + 1 - first()}`}, column ${c + 1}`
  const message = h('p', { 'aria-live': 'polite', class: 'csv-message' })
  const selection = h('strong', { 'aria-live': 'polite' })
  const dimensions = h('span', { class: 'blurb' })
  const range = h('span', { 'aria-live': 'polite' })
  const table = h('table', { 'aria-label': 'Editable CSV' })
  const viewport = h('div', { class: 'csv-scroll' }, table)
  function button(label: string, click: () => void) { return h('button', { type: 'button', click }, label) }
  const previous = button('Previous rows', () => focus(start - pageSize(), col))
  const next = button('Next rows', () => focus(start + pageSize(), col))
  const jump = h('input', { type: 'text', inputmode: 'numeric', 'aria-label': 'Go to row', placeholder: 'Row' })
  function go() {
    const n = Number(jump.value)
    if (!Number.isInteger(n) || n < 1 || n > sheet.rows.length - first()) {
      message.textContent = `Enter a data row number from 1 to ${sheet.rows.length - first()}.`
      return
    }
    focus(n - 1 + first(), col)
  }
  jump.addEventListener('input', e => e.stopPropagation()) // navigation does not change the output
  jump.addEventListener('keydown', e => {
    if (e.key === 'Enter' && !e.isComposing) { e.preventDefault(); go() }
  })
  const pages = h('div', { class: 'csv-tools' }, previous, range, next, jump, button('Go', go))
  const undo = button('Undo', restore)
  undo.setAttribute('aria-keyshortcuts', 'Control+Z Meta+Z')
  const up = button('Move row up', () => change('row', 'back'))
  const down = button('Move row down', () => change('row', 'forward'))
  const deleteRow = button('Delete row', () => change('row', 'delete'))
  const left = button('Move column left', () => change('column', 'back'))
  const right = button('Move column right', () => change('column', 'forward'))
  const deleteColumn = button('Delete column', () => change('column', 'delete'))
  const el = h('div', { class: 'csv-grid' },
    h('div', { class: 'csv-tools' }, selection, dimensions, undo),
    h('div', { class: 'csv-tools' }, button('Add row', () => change('row', 'add')), up, down, deleteRow),
    h('div', { class: 'csv-tools' }, button('Add column', () => change('column', 'add')), left, right, deleteColumn),
    pages, message, viewport)
  function controls() {
    selection.textContent = name(row, col)
    undo.disabled = !history.length
    up.disabled = row <= first()
    down.disabled = row < first() || row === sheet.rows.length - 1
    deleteRow.disabled = row < first() || sheet.rows.length === 1
    left.disabled = col === 0
    right.disabled = col === width() - 1
    deleteColumn.disabled = width() === 1
  }
  function remember() {
    history.push({ rows: sheet.rows, size: sheet.size, row, col })
    if (history.length > 20) history.shift()
    undo.disabled = false
  }
  function restore() {
    const last = history.pop()
    if (!last) return
    editing = false
    sheet.rows = last.rows; sheet.size = last.size
    commit()
    focus(last.row, last.col, true)
    message.textContent = 'Undid the last grid edit.'
  }
  function change(axis: 'row' | 'column', action: Action) {
    const rows = axis === 'row'
      ? rearrange(sheet.rows, row, action, Array<string>(width()).fill(''))
      : sheet.rows.map(cells => rearrange(cells, col, action, ''))
    let size: number
    try { size = gridCost(rows) } catch (err) { message.textContent = userMessage(err); return }
    remember()
    sheet.rows = rows; sheet.size = size
    commit()
    const shift = action === 'delete' ? 0 : action === 'back' ? -1 : 1
    focus(axis === 'row' ? row + shift : row, axis === 'column' ? col + shift : col, true)
  }
  function flush() {
    if (!editing) return
    editing = false
    commit()
  }
  function focus(r: number, c: number, redraw = false) {
    flush()
    row = Math.max(0, Math.min(sheet.rows.length - 1, r))
    col = Math.max(0, Math.min(width() - 1, c))
    if (redraw || (row >= first() && (row < start || row >= start + pageSize()))) draw()
    const cell = table.querySelector<HTMLTextAreaElement>(`[data-row="${row}"][data-col="${col}"]`)!
    cell.focus(); cell.select()
  }
  function navigate(e: KeyboardEvent, input: HTMLTextAreaElement) {
    if (e.isComposing || e.shiftKey || e.altKey) return
    const mod = e.metaKey || e.ctrlKey
    const before = input.selectionStart, after = input.selectionEnd
    if (mod && e.key.toLowerCase() === 'z') restore()
    else if (mod && e.key === 'Home') focus(0, 0, true)
    else if (mod && e.key === 'End') focus(sheet.rows.length - 1, width() - 1)
    else if (mod) return
    else if (e.key === 'PageUp') focus(Math.max(first(), row - pageSize()), col)
    else if (e.key === 'PageDown') focus(row + pageSize(), col)
    else if (e.key === 'ArrowLeft' && !before) focus(row, col - 1)
    else if (e.key === 'ArrowRight' && after === input.value.length) focus(row, col + 1)
    else if (e.key === 'ArrowUp' && !input.value.slice(0, before).includes('\n')) focus(row - 1, col)
    else if (e.key === 'Enter' || (e.key === 'ArrowDown' && !input.value.slice(after).includes('\n'))) {
      focus(row < first() ? start : row + 1, col)
    } else return
    e.preventDefault()
  }
  function cell(r: number, c: number) {
    const current = r === row && c === col
    const input = h('textarea', {
      'aria-label': name(r, c), cols: 12, tabindex: current ? 0 : -1, 'data-row': r, 'data-col': c,
      autocomplete: 'off', autocapitalize: 'off', spellcheck: 'false',
    })
    const lines = () => { input.rows = input.value.split('\n', 4).length }
    input.value = sheet.rows[r]![c]!
    lines()
    if (current) active = input
    input.addEventListener('focus', () => {
      if (active) active.tabIndex = -1
      active = input; input.tabIndex = 0
      row = r; col = c
      message.textContent = ''
      controls()
    })
    input.addEventListener('keydown', e => navigate(e, input))
    input.addEventListener('blur', flush)
    input.addEventListener('input', () => {
      const old = sheet.rows[r]![c]!
      if (input.value === old) return
      let size: number
      try { size = checkCost(sheet.size - cellCost(old) + cellCost(input.value)) }
      catch (err) {
        input.value = old
        message.textContent = `${userMessage(err)} Edit not applied.`
        return
      }
      if (!editing) {
        remember()
        sheet.rows = sheet.rows.slice()
        sheet.rows[r] = sheet.rows[r]!.slice()
        editing = true
      }
      sheet.rows[r]![c] = input.value
      sheet.size = size
      lines()
      message.textContent = ''
    })
    return input
  }
  function draw() {
    const count = sheet.rows.length - first()
    const size = pageSize()
    start = first() + Math.floor(Math.max(0, row - first()) / size) * size
    const end = Math.min(sheet.rows.length, start + size)
    const head = h('thead'), body = h('tbody')
    const titles = h('tr', {}, h('th', { scope: 'col' }, header.checked ? 'Header' : '#'))
    for (let c = 0; c < width(); c++) titles.append(h('th', { scope: 'col' }, header.checked ? cell(0, c) : `Column ${c + 1}`))
    head.append(titles)
    for (let r = start; r < end; r++) {
      const tr = h('tr', {}, h('th', { scope: 'row' }, String(r + 1 - first())))
      for (let c = 0; c < width(); c++) tr.append(h('td', {}, cell(r, c)))
      body.append(tr)
    }
    table.replaceChildren(head, body)
    dimensions.textContent = `${count} data ${count === 1 ? 'row' : 'rows'} × ${width()} ${width() === 1 ? 'column' : 'columns'}`
    pages.hidden = count <= size
    previous.disabled = start === first()
    next.disabled = end === sheet.rows.length
    range.textContent = `${start + 1 - first()}–${end - first()} of ${count}`
    jump.value = ''
    controls()
  }
  draw()
  return { el, draw, flush }
}
