import { h } from '../dom'
import { formatBytes } from '../lib/bytes'
import type { InputFile, Task } from '../job/task'

type Selection = Pick<Task, 'move' | 'remove'> & { inputs: Pick<InputFile, 'id' | 'name' | 'size' | 'pageCount'>[] }
export function fileList(task: Selection, o: { reorderable: boolean; onChange(): void }) {
  const ul = h('ul', { class: 'files', 'aria-label': 'Selected files' })
  let dragId: string | null = null
  let locked = false
  const LOCK_HINT = 'Unavailable while a task is running'

  function render(focus?: { id: string; act: 'up' | 'down' | 'remove' }) {
    while (ul.firstChild) ul.firstChild.remove()
    ul.hidden = task.inputs.length === 0
    task.inputs.forEach((f, i) => {
      const btn = (act: 'up' | 'down' | 'remove', text: string, label: string, edge: boolean, fn: () => void) => {
        const b = h('button', { type: 'button', 'aria-label': label, 'data-act': act, disabled: locked || undefined, title: locked ? LOCK_HINT : undefined }, text)
        // A move past either end changes nothing: no re-render, no discarded results.
        b.addEventListener('click', () => { if (!edge) fn() })
        return b
      }
      const actions = h('span', { class: 'actions' })
      if (o.reorderable) {
        actions.append(
          btn('up', 'Move up', `Move ${f.name} up`, i === 0, () => { task.move(f.id, i - 1); render({ id: f.id, act: 'up' }); o.onChange() }),
          btn('down', 'Move down', `Move ${f.name} down`, i === task.inputs.length - 1, () => { task.move(f.id, i + 1); render({ id: f.id, act: 'down' }); o.onChange() }),
        )
      }
      actions.append(btn('remove', 'Remove', `Remove ${f.name}`, false, () => {
        task.remove(f.id)
        render()
        ul.querySelectorAll<HTMLElement>('button[data-act="remove"]')[Math.min(i, task.inputs.length - 1)]?.focus()
        o.onChange()
      }))
      const meta = formatBytes(f.size) + (f.pageCount ? ` · ${f.pageCount} page${f.pageCount === 1 ? '' : 's'}` : '')
      const li = h('li', { 'data-id': f.id, draggable: o.reorderable && !locked ? 'true' : undefined },
        h('span', { class: 'name', title: f.name }, f.name), actions, h('span', { class: 'meta' }, meta))
      if (o.reorderable) {
        li.addEventListener('dragstart', e => { if (locked) { e.preventDefault(); return } dragId = f.id; e.dataTransfer?.setData('text/plain', f.id) })
        li.addEventListener('dragend', () => { dragId = null })
        li.addEventListener('dragover', e => { if (dragId) e.preventDefault() })
        li.addEventListener('drop', e => {
          e.preventDefault()
          if (locked || !dragId || dragId === f.id) return
          const id = dragId; dragId = null
          task.move(id, task.inputs.findIndex(x => x.id === f.id))
          render(); o.onChange()
        })
      }
      ul.append(li)
    })
    if (focus) ul.querySelector<HTMLElement>(`li[data-id="${focus.id}"] button[data-act="${focus.act}"]`)?.focus()
  }
  render()
  // Disables Remove/Move (and drag reorder) while a run is in progress.
  const setLocked = (l: boolean) => {
    const focused = ul.contains(document.activeElement) ? document.activeElement as HTMLButtonElement : null
    const id = focused?.closest('li')?.dataset.id
    const act = focused?.dataset.act as 'up' | 'down' | 'remove' | undefined
    locked = l; ul.setAttribute('aria-busy', String(l))
    render(id && act && !locked ? { id, act } : undefined)
  }
  return { el: ul, render, setLocked }
}
