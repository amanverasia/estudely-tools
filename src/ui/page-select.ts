import { h } from '../dom'
import type { InputFile } from '../job/task'
import { MiB } from '../lib/file-limits'
import { formatList, parsePageList } from '../lib/pages'
import { pageGrid } from './page-grid'
import { textField } from './fields'

// A page list the person can type or click: thumbnails (select mode) above a text field, kept in
// step both ways. The text is what the tool reads; an unfinished or invalid list is left alone
// until Run reports it. Beyond a few hundred pages the grid is dropped and only the field remains.
const MAX_GRID = 300

export function pageSelect(file: InputFile, o: { label: string; value?: string; placeholder?: string; hint: string; signal: AbortSignal; bounded?: boolean }) {
  const total = file.pageCount ?? 0
  const field = textField(o.label, { value: o.value, placeholder: o.placeholder, hint: o.hint })
  if (total > MAX_GRID) return { el: h('div', {}, field.el), get: field.get, input: field.input }
  const toggle = h('button', { type: 'button', 'aria-expanded': 'false' }, 'Show page previews')
  const host = h('div')
  let grid: ReturnType<typeof pageGrid> | undefined
  const sync = () => { try { grid?.setSelected(field.input.value.trim() ? parsePageList(field.input.value, total) : []) } catch { /* not a list yet */ } }
  field.input.addEventListener('input', sync)
  function show() {
    grid = pageGrid(file, {
      mode: 'select', signal: o.signal, bounded: o.bounded,
      onChange: () => {
        const sel = grid!.selected()
        field.input.value = sel.length && sel.length === total ? 'all' : formatList(sel)
        field.input.dispatchEvent(new Event('input', { bubbles: true })) // also update warnings and discard stale previews
      },
    })
    host.replaceChildren(grid.el)
    toggle.textContent = 'Hide page previews'
    toggle.setAttribute('aria-expanded', 'true')
    sync()
  }
  function hide() {
    grid?.destroy()
    grid = undefined
    host.replaceChildren()
    toggle.textContent = 'Show page previews'
    toggle.setAttribute('aria-expanded', 'false')
  }
  toggle.addEventListener('click', () => grid ? hide() : show())
  if (!o.bounded || (total <= 24 && file.size < 32 * MiB)) show()
  return { el: h('div', {}, o.bounded ? toggle : null, host, field.el), get: field.get, input: field.input, hide }
}
