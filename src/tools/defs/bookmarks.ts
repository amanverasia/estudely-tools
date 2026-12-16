import { h } from '../../dom'
import type { BookmarkSpec, EditableBookmarks } from '../../lib/bookmark-editor'
import { ValidationError } from '../../lib/errors'
import { outName } from '../../lib/names'
import { numberField, textField } from '../../ui/fields'
import type { ToolForm, WorkerFormTool } from '../types'
import './bookmarks.css'

// null keeps the original (including view settings); [] explicitly clears it.
type Options = BookmarkSpec[] | null

function editor(original: EditableBookmarks, pageCount: number, status: HTMLElement): ToolForm<Options> {
  const rows = original.entries.map(e => ({ ...e }))
  let selected = 0
  const list = h('ul', { class: 'bookmark-list', role: 'listbox', 'aria-label': 'Bookmarks' })
  const title = textField('Bookmark title')
  title.input.dir = 'auto'
  const page = numberField('Target page', { value: 1, min: 1, max: pageCount, hint: `Page 1 to ${pageCount}, counting from the start of the PDF.` })
  page.input.inputMode = 'numeric'
  const clear = h('input', { type: 'checkbox' })
  const replace = h('input', { type: 'checkbox' })
  const replaceLabel = 'Replace the incomplete outline with the bookmarks shown'
  const pageValid = (n: number | null): n is number => n !== null && Number.isInteger(n) && n >= 1 && n <= pageCount

  // Rows are in preorder. A branch ends just before the next entry at
  // the same or a shallower level, whether the branch is open or closed.
  function end(i: number) {
    const level = rows[i]!.level
    let j = i + 1
    while (j < rows.length && rows[j]!.level > level) j++
    return j
  }
  function previous() {
    const level = rows[selected]!.level
    let i = selected - 1
    while (i >= 0 && rows[i]!.level > level) i--
    return rows[i]?.level === level ? i : -1
  }

  function describe(i: number, li = option(i)) {
    const row = rows[i]!
    const target = pageValid(row.page) ? `Page ${row.page}` : 'Set page'
    li.replaceChildren(
      h('span', { class: 'sr-only' }, `Level ${row.level + 1}. `),
      h('bdi', {}, row.title.trim() || 'Untitled'),
      h('span', { class: 'bookmark-target' }, target),
    )
  }
  function capture() {
    const row = rows[selected]
    if (!row) return
    row.title = title.get()
    row.page = page.input.value === '' ? null : page.get()
    describe(selected)
  }
  title.input.addEventListener('input', capture)
  page.input.addEventListener('input', capture)

  function button(label: string, action: () => void) {
    const b = h('button', { type: 'button' }, label)
    b.addEventListener('click', () => { capture(); action() })
    return b
  }
  function insert(child: boolean) {
    const current = rows[selected]
    const at = current ? end(selected) : 0
    rows.splice(at, 0, { title: '', page: current?.page ?? 1, level: (current?.level ?? 0) + Number(child) })
    render(at)
    title.input.focus()
  }
  function move(before: number, change: number) {
    const group = rows.splice(selected, end(selected) - selected)
    const at = before > selected ? before - group.length : before
    for (const row of group) row.level += change
    rows.splice(at, 0, ...group)
    render(at)
  }
  const add = button('Add bookmark', () => insert(false))
  const addChild = button('Add child', () => insert(true))
  const up = button('Move up', () => move(previous(), 0))
  const down = button('Move down', () => move(end(end(selected)), 0))
  const indent = button('Indent', () => move(selected, 1))
  const outdent = button('Outdent', () => {
    // Move past the rest of the parent's children, so they keep their parent.
    let after = end(selected)
    while (after < rows.length && rows[after]!.level >= rows[selected]!.level) after++
    move(after, -1)
  })
  const remove = button('Remove bookmark', () => {
    const after = end(selected)
    for (let i = selected + 1; i < after; i++) rows[i]!.level--
    rows.splice(selected, 1)
    render(Math.min(selected, rows.length - 1))
    if (rows.length) option(selected).focus()
    else add.focus()
  })
  const workspace = h('div', { class: 'bookmark-workspace' },
    list,
    h('div', { class: 'bookmark-details' },
      title.el, page.el,
      h('div', { class: 'bookmark-actions' }, up, down, indent, outdent, addChild, remove),
      h('p', { class: 'hint' }, 'Move a bookmark with its children. Indent puts it under the previous bookmark. Removing it moves its children up one level.')))

  const option = (i: number) => list.children[i] as HTMLLIElement
  function select(i: number) {
    const row = rows[i]
    workspace.hidden = !row
    if (!row) {
      status.textContent = original.hasOutline ? 'No bookmarks left. Add one or choose “Clear all bookmarks”.' : 'This PDF has no bookmarks yet.'
      return
    }
    const old = option(selected)
    if (old) { old.tabIndex = -1; old.setAttribute('aria-selected', 'false') }
    selected = i
    const active = option(i)
    active.tabIndex = 0
    active.setAttribute('aria-selected', 'true')
    if (active.isConnected) active.scrollIntoView?.({ block: 'nearest' })
    title.input.value = row.title
    page.input.value = row.page === null ? '' : String(row.page)
    up.disabled = indent.disabled = previous() < 0
    down.disabled = rows[end(i)]?.level !== row.level
    outdent.disabled = row.level === 0
    status.textContent = `Bookmark ${i + 1} of ${rows.length} · Level ${row.level + 1}`
  }
  function choose(i: number) {
    if (!rows[i]) return
    capture()
    select(i)
    option(i).focus()
  }
  list.addEventListener('keydown', e => {
    if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); title.input.focus(); return }
    const i = e.key === 'ArrowUp' ? selected - 1 : e.key === 'ArrowDown' ? selected + 1
      : e.key === 'Home' ? 0 : e.key === 'End' ? rows.length - 1 : undefined
    if (i !== undefined) { e.preventDefault(); choose(i) }
  })
  function render(at: number) {
    const focused = document.activeElement
    const fragment = document.createDocumentFragment()
    rows.forEach((row, i) => {
      const li = h('li', { role: 'option', tabindex: -1, 'aria-selected': 'false', 'data-indent': Math.min(row.level, 4) })
      li.addEventListener('click', () => choose(i))
      describe(i, li)
      fragment.append(li)
    })
    list.replaceChildren(fragment)
    select(at)
    if (rows.length && focused instanceof HTMLButtonElement && focused.disabled) option(at).focus()
  }

  const edit = h('div', {},
    original.hasOutline ? h('p', { class: 'hint' }, 'Changes replace the outline with expanded bookmarks that show whole pages. Styles, zoom, scroll positions and actions aren’t kept.') : null,
    original.entries.some(e => e.page === null)
      ? h('p', { class: 'notice' }, 'External links, other actions and missing destinations are marked “Set page”. Choose a page in this PDF for each one or remove it.') : null,
    original.incomplete ? h('div', { class: 'notice' },
      h('p', {}, 'This outline is damaged or too large to read in full. Saving will discard any entries missing from this list.'),
      h('label', { class: 'choice' }, replace, h('span', {}, replaceLabel))) : null,
    h('div', { class: 'bookmark-actions' }, add, h('span', { class: 'hint' }, 'Adds a bookmark after the selection at the same level.')),
    workspace)
  clear.addEventListener('change', () => {
    edit.hidden = clear.checked
    if (clear.checked) status.textContent = 'Run will remove all bookmarks from the copy.'
    else select(selected)
  })
  render(0)
  return {
    el: h('div', {}, original.hasOutline ? h('label', { class: 'choice' }, clear, h('span', {}, 'Clear all bookmarks')) : null, edit),
    read() {
      if (clear.checked) return []
      capture()
      if (!rows.length) throw new ValidationError(original.hasOutline
        ? 'Choose “Clear all bookmarks” to remove the original bookmarks, or add a bookmark.'
        : 'Add a bookmark before pressing Run.')
      const entries = rows.map((row, i) => {
        if (!row.title.trim()) {
          select(i); title.input.focus()
          throw new ValidationError('Give this bookmark a title or remove it.')
        }
        if (!pageValid(row.page)) {
          select(i); page.input.focus()
          throw new ValidationError(`Choose a whole page number from 1 to ${pageCount} or remove this bookmark.`)
        }
        return { title: row.title, page: row.page, level: row.level }
      })
      if (original.incomplete && !replace.checked) {
        replace.focus()
        throw new ValidationError(`To continue, choose “${replaceLabel}”.`)
      }
      if (!original.incomplete && entries.length === original.entries.length && entries.every((e, i) => {
        const old = original.entries[i]!
        return e.title === old.title && e.page === old.page && e.level === old.level
      })) return null
      return entries
    },
  }
}

const def: WorkerFormTool<Options> = {
  form({ files, signal, ops }) {
    const file = files[0]!
    const status = h('p', { class: 'bookmark-status', role: 'status', 'aria-live': 'polite' }, 'Reading bookmarks…')
    const el = h('div', { class: 'bookmarks' }, status)
    let controls: ToolForm<Options> | undefined
    void ops.run('readEditableBookmarks', [file.bytes], signal).then(result => {
      if (signal.aborted) return
      controls = editor(result, file.pageCount!, status)
      el.append(controls.el)
    }).catch(() => {
      if (!signal.aborted) status.textContent = 'The bookmarks could not be read. Try selecting the PDF again.'
    })
    return {
      el,
      read() {
        if (!controls) throw new ValidationError(status.textContent!)
        return controls.read()
      },
    }
  },
  async run({ files, ops, signal, progress, warn }, entries) {
    const f = files[0]!
    if (entries === null) {
      warn('No bookmarks were changed. The original outline is kept.')
      return [{ name: outName(f.name, '', 'pdf'), type: 'application/pdf', bytes: f.bytes.slice() }]
    }
    progress(0, 0, 'Saving bookmarks…')
    const bytes = await ops.run('writeBookmarks', [f.bytes, entries], signal)
    warn(entries.length ? `Saved ${entries.length} ${entries.length === 1 ? 'bookmark' : 'bookmarks'}.` : 'Removed all bookmarks from the copy.')
    return [{ name: outName(f.name, 'bookmarks', 'pdf'), type: 'application/pdf', bytes }]
  },
}
export default def
