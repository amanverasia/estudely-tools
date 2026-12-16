import { h } from '../dom'
import { MAX_CELL_LENGTH } from '../lib/table-extract'

export function tablePreview() {
  const host = h('div', { class: 'table-scroll' })
  const el = h('section', { class: 'table-preview', hidden: true },
    h('h2', {}, 'CSV preview'),
    h('p', { class: 'hint' }, 'Edit cells before Run (4,096 characters each). Ctrl + arrows move between cells. Changing the page, area or dividers replaces your edits.'),
    host)
  let cells: HTMLTextAreaElement[][] = []
  let active: HTMLTextAreaElement | undefined
  function clear() {
    host.replaceChildren()
    el.hidden = true
    cells = []
    active = undefined
  }

  // One tab stop for the whole sheet. Textarea keeps punctuation and pasted
  // line breaks intact and never treats PDF text as markup.
  function field(text: string, row: number, column: number) {
    const input = h('textarea', {
      'aria-label': `Row ${row + 1}, column ${column + 1}`, rows: 1, maxlength: MAX_CELL_LENGTH,
      tabindex: -1, spellcheck: 'false', autocomplete: 'off', autocorrect: 'off', autocapitalize: 'off',
    })
    input.value = text
    input.addEventListener('focus', () => {
      if (active) active.tabIndex = -1
      active = input
      input.tabIndex = 0
    })
    input.addEventListener('keydown', e => {
      if (!e.ctrlKey && !e.metaKey) return
      const dx = e.key === 'ArrowLeft' ? -1 : e.key === 'ArrowRight' ? 1 : 0
      const dy = e.key === 'ArrowUp' ? -1 : e.key === 'ArrowDown' ? 1 : 0
      if (!dx && !dy) return
      e.preventDefault()
      cells[row + dy]?.[column + dx]?.focus()
    })
    return input
  }

  function show(rows: string[][]) {
    // A keyboard nudge or a divider correction often changes just a handful
    // of values. Reuse the controls and keep the current scroll position.
    if (rows.length === cells.length && rows[0]!.length === cells[0]!.length) {
      for (const [r, row] of rows.entries()) {
        for (const [c, value] of row.entries()) {
          const input = cells[r]![c]!
          if (input.value !== value) input.value = value
        }
      }
      return
    }
    cells = rows.map((row, r) => row.map((text, c) => field(text, r, c)))
    active = cells[0]![0]!
    active.tabIndex = 0
    const head = h('tr', {}, h('th', { scope: 'col' }, 'Row'),
      ...rows[0]!.map((_, c) => h('th', { scope: 'col' }, `Column ${c + 1}`)))
    const body = h('tbody')
    for (const [r, row] of cells.entries()) {
      body.append(h('tr', {}, h('th', { scope: 'row' }, String(r + 1)), ...row.map(input => h('td', {}, input))))
    }
    host.replaceChildren(h('table', { 'aria-label': 'CSV preview' }, h('thead', {}, head), body))
    host.scrollTop = host.scrollLeft = 0
    el.hidden = false
  }
  return { el, show, clear, read: () => cells.map(row => row.map(input => input.value)) }
}
