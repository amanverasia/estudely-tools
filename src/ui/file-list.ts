import { h } from '../dom'
import { formatBytes } from '../lib/bytes'
import type { InputFile, Task } from '../job/task'
import { dragReorder } from './drag-reorder'

type Entry = Pick<InputFile, 'id' | 'name' | 'size' | 'pageCount'>
type Selection = Pick<Task, 'move' | 'remove'> & { inputs: Entry[] }
const metadata = (f: Entry) => formatBytes(f.size) + (f.pageCount ? ` · ${f.pageCount} page${f.pageCount === 1 ? '' : 's'}` : '')

function makeRow(f: Entry, reorderable: boolean) {
  const btn = (act: string, text: string, label: string) => h('button', { type: 'button', 'aria-label': label, 'data-act': act }, text)
  const buttons = reorderable ? [
    btn('up', 'Move up', `Move ${f.name} up`),
    btn('down', 'Move down', `Move ${f.name} down`),
  ] : []
  buttons.push(btn('remove', 'Remove', `Remove ${f.name}`))
  const meta = h('span', { class: 'meta' }, metadata(f))
  const li = h('li', { 'data-id': f.id, draggable: reorderable ? 'true' : undefined },
    h('span', { class: 'name', title: f.name }, f.name), h('span', { class: 'actions' }, ...buttons), meta)
  return { li, buttons, meta, pageCount: f.pageCount }
}

export function fileList(task: Selection, o: { reorderable: boolean; onChange(): void }) {
  const ul = h('ul', { class: 'files', 'aria-label': 'Selected files', 'aria-busy': 'false' })
  const rows = new Map<string, ReturnType<typeof makeRow>>()
  let locked = false

  function move(id: string, to: number, button?: HTMLButtonElement) {
    const row = rows.get(id)
    const target = task.inputs[to]
    // At either end, keep focus and any existing results.
    if (locked || !row || !target || target.id === id) return
    const focus = button ?? row.li.querySelector<HTMLButtonElement>('button:focus')
    task.move(id, to)
    const next = task.inputs[to + 1]
    ul.insertBefore(row.li, next ? rows.get(next.id)!.li : null)
    focus?.focus()
    o.onChange()
  }
  const index = (id: string) => task.inputs.findIndex(f => f.id === id)
  const cancelDrag = o.reorderable ? dragReorder(ul, 'id', (from, to) => move(from, index(to))) : undefined
  ul.addEventListener('click', e => {
    const button = (e.target as Element).closest('button')
    if (locked || !button) return
    const li = button.closest('li')!
    const id = li.dataset.id!
    if (button.dataset.act === 'remove') {
      cancelDrag?.()
      const adjacent = li.nextElementSibling ?? li.previousElementSibling
      task.remove(id)
      rows.delete(id)
      li.remove()
      if (!rows.size) ul.hidden = true
      adjacent?.querySelector<HTMLButtonElement>('button[data-act="remove"]')?.focus()
      o.onChange()
    } else if (o.reorderable) move(id, index(id) + (button.dataset.act === 'up' ? -1 : 1), button)
  })

  function updateLock({ li, buttons }: ReturnType<typeof makeRow>) {
    if (o.reorderable) li.draggable = !locked
    for (const button of buttons) {
      button.disabled = locked
      if (locked) button.title = 'Unavailable while a task is running'
      else button.removeAttribute('title')
    }
  }
  function setLocked(value: boolean) {
    if (value === locked) return
    locked = value
    cancelDrag?.()
    ul.setAttribute('aria-busy', String(locked))
    for (const row of rows.values()) updateLock(row)
  }

  // Intake and Clear change the selection outside this list. Match by input
  // ID, not file name, and leave existing controls and localized text intact.
  function render() {
    cancelDrag?.()
    const keep = new Set(task.inputs.map(f => f.id))
    for (const [id, row] of rows) {
      if (keep.has(id)) continue
      row.li.remove()
      rows.delete(id)
    }
    let next = ul.firstElementChild
    for (const f of task.inputs) {
      let row = rows.get(f.id)
      if (!row) {
        row = makeRow(f, o.reorderable)
        rows.set(f.id, row)
        if (locked) updateLock(row)
      } else if (row.pageCount !== f.pageCount) {
        row.pageCount = f.pageCount
        row.meta.textContent = metadata(f)
      }
      if (row.li === next) next = row.li.nextElementSibling
      else ul.insertBefore(row.li, next)
    }
    if (ul.hidden !== !rows.size) ul.hidden = !rows.size
  }
  render()
  return { el: ul, render, setLocked }
}
