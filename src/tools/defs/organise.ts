import { h } from '../../dom'
import type { InputFile } from '../../job/task'
import type { ToolDef } from '../types'
import { numberField, radioField, textField } from '../../ui/fields'
import { parsePageList } from '../../lib/pages'
import { ValidationError } from '../../lib/errors'
import { outName } from '../../lib/names'
import type { OrganiseItem, OrganiseOptions } from '../../lib/page-workspace'
import {
  WorkspaceHistory, blankItems, deleteItems, duplicateItems, insertItems, moveItemTo, moveItems,
  reverseItems, rotateItems, type WorkspaceItem, type WorkspaceSnapshot,
} from './organise-state'
import './organise.css'

const BLANK_SIZES: Record<string, [number, number]> = {
  'a4-portrait': [595.276, 841.89],
  'a4-landscape': [841.89, 595.276],
  'a5-portrait': [419.528, 595.276],
  'letter-portrait': [612, 792],
}

// Bound the number of live cards, including after repeated Select all / Duplicate.
const WINDOW_SIZE = 60
const pageCount = (n: number) => `${n} ${n === 1 ? 'page' : 'pages'}`
type PreviewDoc = Awaited<ReturnType<typeof import('../../lib/render').openPdf>>

// The same source page can appear many times with different rotations. Render
// it once, serially with other visible pages, and turn the image on each card.
function previews(files: InputFile[], signal: AbortSignal) {
  const docs = new Map<number, PreviewDoc | null>()
  const cache = new Map<string, string | null>()
  const queue = new Set<HTMLElement>()
  let busy = false

  async function close(doc: PreviewDoc) {
    try { await doc.loadingTask.destroy() } catch { /* already closed */ }
  }

  function show(thumb: HTMLElement, url: string | null) {
    thumb.replaceChildren(url
      ? h('img', { src: url, alt: '', draggable: 'false' })
      : h('span', { class: 'nothumb' }, 'No preview'))
  }

  async function load(source: number, page: number) {
    const { openPdf, renderThumbnail } = await import('../../lib/render')
    if (signal.aborted) return null
    if (!docs.has(source)) {
      const doc = await openPdf(files[source]!.bytes, undefined, signal).catch(() => null)
      if (signal.aborted) {
        if (doc) void close(doc)
        return null
      }
      docs.set(source, doc)
    }
    const doc = docs.get(source)
    if (!doc) return null
    const blob = await renderThumbnail(doc, page, 144, signal)
    return signal.aborted ? null : URL.createObjectURL(blob)
  }

  async function pump() {
    if (busy) return
    busy = true
    try {
      for (const thumb of queue) {
        queue.delete(thumb)
        if (signal.aborted) return
        if (!thumb.isConnected) continue
        observer?.unobserve(thumb)
        const key = thumb.dataset.key!
        let url = cache.get(key)
        if (url === undefined) {
          const [source, page] = key.split(':').map(Number)
          url = await load(source!, page!).catch(() => null)
          if (signal.aborted) {
            if (url) URL.revokeObjectURL(url)
            return
          }
          cache.set(key, url)
          // Keep a few windows for quick backtracking. A large document
          // shouldn't retain every thumbnail ever seen while browsing.
          if (cache.size > 3 * WINDOW_SIZE) {
            const oldest = cache.keys().next().value!
            const oldUrl = cache.get(oldest)
            if (oldUrl) URL.revokeObjectURL(oldUrl)
            cache.delete(oldest)
          }
        }
        if (thumb.isConnected) show(thumb, url)
      }
    } finally { busy = false }
  }

  const observer = typeof IntersectionObserver === 'undefined' ? null : new IntersectionObserver(entries => {
    if (signal.aborted) return
    for (const entry of entries) {
      const thumb = entry.target as HTMLElement
      if (entry.isIntersecting) queue.add(thumb)
      else queue.delete(thumb)
    }
    void pump()
  }, { rootMargin: '500px 0px' })

  signal.addEventListener('abort', () => {
    observer?.disconnect()
    queue.clear()
    for (const url of cache.values()) if (url) URL.revokeObjectURL(url)
    cache.clear()
    for (const doc of docs.values()) if (doc) void close(doc)
    docs.clear()
  }, { once: true })

  return {
    add(thumb: HTMLElement, source: number, page: number) {
      const key = `${source}:${page}`
      thumb.dataset.key = key
      const cached = cache.get(key)
      if (cached !== undefined) show(thumb, cached)
      else if (observer) observer.observe(thumb)
      else {
        // The parent attaches the form synchronously after construction.
        queue.add(thumb)
        if (queue.size === 1) queueMicrotask(pump)
      }
    },
    remove(thumb: HTMLElement) {
      observer?.unobserve(thumb)
      queue.delete(thumb)
    },
  }
}

function btn(label: string, onClick: () => void) {
  const b = h('button', { type: 'button' }, label)
  b.addEventListener('click', onClick)
  return b
}

// Each page has a single native toggle button. Reuse it when the page moves
// or its selection changes, so focus and in-flight thumbnails survive edits.
function makeCard(item: WorkspaceItem, thumbnails: ReturnType<typeof previews>) {
  const thumb = h('span', { class: 'thumb', 'aria-hidden': 'true' })
  if (item.page === null) {
    thumb.append(h('span', { class: 'organise-paper', 'data-landscape': String(item.width! > item.height!) }))
  } else thumbnails.add(thumb, item.source, item.page)
  const position = h('span', { class: 'num' })
  const caption = h('span', { class: 'cap' })
  const check = h('span', { class: 'organise-check', 'aria-hidden': 'true' })
  const button = h('button', { type: 'button', tabindex: '-1' },
    h('span', { class: 'organise-position' }, position, check), thumb, caption)
  const li = h('li', { 'data-id': item.id, draggable: 'true' }, button)
  return { li, button, thumb, caption, position }
}

const def: ToolDef<OrganiseOptions> = {
  form({ files, signal }) {
    const first = files[0]!
    let nextId = 1
    const nid = () => nextId++
    let items: WorkspaceItem[] = Array.from({ length: first.pageCount ?? 0 }, (_, page) => ({ id: nid(), source: 0, page, rotation: 0 }))
    let selected = new Set<number>()
    let active = items[0]?.id ?? null
    let anchor: number | null = null
    let dragging: number | null = null
    const thumbnails = previews(files, signal)
    const cards = new Map<number, ReturnType<typeof makeCard>>()
    // Very large inputs remain editable. Limit growth and the number of page
    // references kept in undo history, including for accidental doubling.
    const limit = Math.max(10_000, items.length)
    const history = new WorkspaceHistory(Math.max(1, Math.min(100, Math.floor(200_000 / Math.max(1, items.length)))))
    const list = h('ul', { class: 'page-grid organise-grid', 'aria-label': 'Organised pages, in order' })
    const count = h('span')
    const announce = h('span')
    const status = h('p', { class: 'organise-status', role: 'status', 'aria-atomic': 'true' }, count, announce)
    const say = (msg: string) => { announce.textContent = msg }

    function canAdd(n: number) {
      if (n + items.length <= limit) return true
      say(`That edit would exceed ${limit} pages. Select fewer pages or remove some first.`)
      return false
    }

    const snapshot = (): WorkspaceSnapshot => ({ items, selected: [...selected], active, anchor })
    function mutate(message: string, apply: () => void, takeFocus = false) {
      const before = snapshot()
      apply()
      if (before.items.length === items.length && before.items.every((it, i) => it === items[i])) return
      history.commit(before)
      say(message)
      render(takeFocus)
    }
    function restore(s: WorkspaceSnapshot | null, message: string) {
      if (!s) return
      items = s.items
      selected = new Set(s.selected)
      active = s.active ?? items[0]?.id ?? null
      anchor = s.anchor ?? null
      dragging = null
      say(message)
      render()
    }
    const undo = () => restore(history.undo(snapshot()), 'Undone.')
    const redo = () => restore(history.redo(snapshot()), 'Redone.')
    const undoBtn = btn('Undo', undo)
    const redoBtn = btn('Redo', redo)
    const rotateLeftBtn = btn('Rotate left', () => mutate('Rotated anticlockwise.', () => { items = rotateItems(items, selected, -90) }))
    const rotateRightBtn = btn('Rotate right', () => mutate('Rotated clockwise.', () => { items = rotateItems(items, selected, 90) }))
    const duplicateBtn = btn('Duplicate', () => {
      if (!canAdd(selected.size)) return
      const firstCopy = nextId
      mutate('Selected the new copies.', () => {
        items = duplicateItems(items, selected, nid)
        selected = new Set(items.filter(it => it.id >= firstCopy).map(it => it.id))
        active = anchor = firstCopy
      })
    })

    function removeSelected() {
      const at = items.findIndex(it => selected.has(it.id))
      if (at < 0) return
      mutate(`Deleted ${pageCount(selected.size)}.`, () => {
        items = deleteItems(items, selected)
        selected.clear()
        anchor = null
        active = items[Math.min(at, items.length - 1)]?.id ?? null
      }, true)
    }
    const deleteBtn = btn('Delete', removeSelected)
    const move = (ids: Set<number>, where: 'earlier' | 'later' | 'start' | 'end') => {
      mutate(`Moved ${pageCount(ids.size)} ${where === 'start' || where === 'end' ? 'to the ' : ''}${where}.`,
        () => { items = moveItems(items, ids, where) })
    }
    const earlierBtn = btn('Move earlier', () => move(selected, 'earlier'))
    const laterBtn = btn('Move later', () => move(selected, 'later'))
    const reverseBtn = btn('Reverse', () => mutate(
      selected.size ? 'Reversed the selected pages.' : 'Reversed all pages.',
      () => { items = reverseItems(items, selected) },
    ))
    function selectAll(all: boolean) {
      selected = new Set(all ? items.map(it => it.id) : [])
      anchor = all ? active : null
      say('')
      render()
    }
    const selectAllBtn = btn('Select all', () => selectAll(true))
    const selectNoneBtn = btn('Select none', () => selectAll(false))
    const toolbar = h('div', { class: 'organise-actions', role: 'group', 'aria-label': 'Page actions' },
      selectAllBtn, selectNoneBtn, rotateLeftBtn, rotateRightBtn, duplicateBtn, deleteBtn,
      earlierBtn, laterBtn, reverseBtn, undoBtn, redoBtn)

    function syncButtons() {
      undoBtn.disabled = !history.canUndo
      redoBtn.disabled = !history.canRedo
      const none = selected.size === 0
      rotateLeftBtn.disabled = rotateRightBtn.disabled = duplicateBtn.disabled = deleteBtn.disabled = none
      earlierBtn.disabled = laterBtn.disabled = none || selected.size === items.length
      reverseBtn.disabled = (selected.size || items.length) < 2
      selectAllBtn.disabled = items.length === 0
      selectNoneBtn.disabled = none
    }

    const previous = btn('Previous', () => focusAt(start - WINDOW_SIZE))
    const next = btn('Next', () => focusAt(start + WINDOW_SIZE))
    const range = h('span')
    const jump = numberField('Go to page', { value: 1, min: 1 })
    function go() {
      const n = jump.get()
      if (!Number.isInteger(n) || n < 1 || n > items.length) {
        say(`Enter a page number from 1 to ${items.length}.`)
        jump.input.focus()
        return
      }
      focusAt(n - 1)
    }
    jump.input.addEventListener('keydown', e => {
      if (e.key === 'Enter') { e.preventDefault(); go() }
    })
    const navigation = h('div', { class: 'organise-nav' }, previous, range, next, jump.el, btn('Go', go))
    let start = 0
    function labelOf(it: WorkspaceItem) {
      const base = it.page === null ? 'Blank page' : `Page ${it.page + 1}${files.length > 1 ? ` of ${files[it.source]!.name}` : ''}`
      return it.rotation ? `${base}, rotated ${it.rotation}°` : base
    }

    function render(takeFocus = false) {
      const focused = document.activeElement
      const focusGrid = takeFocus || list.contains(focused)
      const index = Math.max(0, items.findIndex(it => it.id === active))
      start = Math.floor(index / WINDOW_SIZE) * WINDOW_SIZE
      const visible = items.slice(start, start + WINDOW_SIZE)
      const ids = new Set(visible.map(it => it.id))
      for (const [id, card] of cards) {
        if (ids.has(id)) continue
        thumbnails.remove(card.thumb)
        card.li.remove()
        cards.delete(id)
      }
      visible.forEach((it, offset) => {
        const card = cards.get(it.id) ?? makeCard(it, thumbnails)
        cards.set(it.id, card)
        const { li, button, thumb, position, caption } = card
        const at = start + offset + 1
        const label = labelOf(it)
        if (li !== list.children[offset]) list.insertBefore(li, list.children[offset] ?? null)
        if (position.textContent !== String(at)) position.textContent = String(at)
        if (caption.textContent !== label) caption.textContent = label
        thumb.dataset.rotation = String(it.rotation)
        button.tabIndex = it.id === active ? 0 : -1
        button.setAttribute('aria-pressed', String(selected.has(it.id)))
        button.setAttribute('aria-label', `Select: ${label}, position ${at} of ${items.length}`)
      })
      count.textContent = items.length
        ? `${pageCount(items.length)} · ${selected.size} selected`
        : 'No pages yet. Insert pages or undo a delete.'
      navigation.hidden = items.length <= WINDOW_SIZE
      range.textContent = `${start + 1}–${start + visible.length} of ${items.length}`
      jump.input.max = String(items.length)
      jump.input.value = String(index + 1)
      previous.disabled = start === 0
      next.disabled = start + WINDOW_SIZE >= items.length
      syncButtons()
      // A toolbar action that disables its own button would drop keyboard
      // focus onto the document. Hand it to the nearest useful control.
      if (focusGrid || (focused instanceof HTMLButtonElement && toolbar.contains(focused) && focused.disabled)) {
        if (active !== null) cards.get(active)?.button.focus()
        else if (!undoBtn.disabled) undoBtn.focus()
        else insertSummary.focus()
      }
    }

    function activate(id: number) {
      if (active === id) return
      const old = active === null ? undefined : cards.get(active)
      if (old) old.button.tabIndex = -1
      active = id
      const card = cards.get(id)
      if (card) card.button.tabIndex = 0
    }
    function focusAt(index: number) {
      const it = items[Math.max(0, Math.min(index, items.length - 1))]
      if (!it) return
      activate(it.id)
      if (!cards.has(it.id)) render(true)
      else cards.get(it.id)!.button.focus()
    }
    function toggle(index: number, extend: boolean) {
      const id = items[index]!.id
      activate(id)
      const from = extend && anchor !== null && selected.has(anchor) ? items.findIndex(it => it.id === anchor) : -1
      if (from >= 0) {
        for (let i = Math.min(from, index); i <= Math.max(from, index); i++) selected.add(items[i]!.id)
      } else if (selected.has(id)) {
        selected.delete(id)
        if (anchor === id) anchor = null
      } else {
        selected.add(id)
        anchor = id
      }
      say('')
      render()
    }

    const cardId = (e: Event) => Number((e.target as Element).closest<HTMLElement>('li[data-id]')?.dataset.id)
    list.addEventListener('focusin', e => {
      const id = cardId(e)
      if (cards.has(id)) activate(id)
    })
    list.addEventListener('click', e => {
      const id = cardId(e)
      const index = items.findIndex(it => it.id === id)
      if (index >= 0) toggle(index, e.shiftKey)
    })
    list.addEventListener('dragstart', e => {
      const id = cardId(e)
      if (!cards.has(id)) return
      dragging = id
      e.dataTransfer?.setData('text/plain', String(id))
    })
    list.addEventListener('dragend', () => { dragging = null })
    list.addEventListener('dragover', e => { if (dragging !== null) e.preventDefault() })
    list.addEventListener('drop', e => {
      if (dragging === null) return
      e.preventDefault()
      const id = dragging
      dragging = null
      const to = cardId(e)
      const index = items.findIndex(it => it.id === to)
      if (index < 0 || to === id) return
      mutate(`Moved the page to position ${index + 1}.`, () => { items = moveItemTo(items, id, index); active = id }, true)
    })

    list.addEventListener('keydown', e => {
      const id = cardId(e)
      const index = items.findIndex(it => it.id === id)
      if (index < 0) return
      const mod = e.ctrlKey || e.metaKey
      if (e.key === ' ' || e.key === 'Enter') {
        e.preventDefault()
        if (!e.repeat) toggle(index, e.shiftKey)
        return
      }
      if (mod && e.key.toLowerCase() === 'a') { e.preventDefault(); selectAll(true); return }
      if (e.key === 'Escape') { e.preventDefault(); selectAll(false); return }
      if (e.key === 'Delete') { e.preventDefault(); removeSelected(); return }
      const earlier = e.key === 'ArrowUp' || e.key === 'ArrowLeft'
      const later = e.key === 'ArrowDown' || e.key === 'ArrowRight'
      if (!earlier && !later && e.key !== 'Home' && e.key !== 'End') return
      e.preventDefault()
      if (mod) {
        activate(id)
        move(selected.has(id) ? selected : new Set([id]), earlier ? 'earlier' : later ? 'later' : e.key === 'Home' ? 'start' : 'end')
        return
      }
      const columns = e.key === 'ArrowUp' || e.key === 'ArrowDown'
        ? getComputedStyle(list).gridTemplateColumns.split(' ').length : 1
      focusAt(earlier ? index - columns : later ? index + columns : e.key === 'Home' ? 0 : items.length - 1)
    })

    const insertSummary = h('summary', {}, 'Insert pages or blanks')
    const position = radioField('Insert at', [
      ['after', 'After the last selected page'], ['start', 'Start'], ['end', 'End'], ['at', 'Before page number'],
    ], 'after', 'With no selection, pages are added at the end.')
    const before = numberField('Before page', { value: 1, min: 1 })
    before.el.hidden = true
    position.onChange(() => { before.el.hidden = position.get() !== 'at' })
    const insertError = h('p', { role: 'alert', class: 'notice', hidden: true })
    function insert(build: () => WorkspaceItem[]) {
      insertError.hidden = true
      try {
        const where = position.get()
        const at = where === 'start' ? 0 : where === 'at' ? before.get() - 1
          : where === 'after' && selected.size ? items.findLastIndex(it => selected.has(it.id)) + 1 : items.length
        if (!Number.isInteger(at) || at < 0 || at > items.length) throw new ValidationError(`Enter a position from 1 to ${items.length + 1}.`)
        const added = build()
        if (!canAdd(added.length)) return
        mutate(`Inserted ${pageCount(added.length)} at position ${at + 1}.`, () => {
          items = insertItems(items, at, added)
          selected = new Set(added.map(it => it.id))
          active = anchor = added[0]!.id
        }, true)
      } catch (e) {
        insertError.textContent = e instanceof ValidationError ? e.message : 'Those pages could not be inserted.'
        insertError.hidden = false
      }
    }
    const blankSize = radioField('Blank paper', [
      ['a4-portrait', 'A4'], ['a4-landscape', 'A4 landscape'], ['a5-portrait', 'A5'], ['letter-portrait', 'US Letter'],
    ], 'a4-portrait')
    const blanks = numberField('Number of blanks', { value: 1, min: 1, max: 500 })
    const addBlanks = btn('Insert blank pages', () => insert(() => {
      const n = blanks.get()
      if (!Number.isInteger(n) || n < 1 || n > 500) throw new ValidationError('Insert between 1 and 500 blank pages at a time.')
      const [width, height] = BLANK_SIZES[blankSize.get()]!
      return blankItems(n, width, height, 0, nid)
    }))

    const sources = h('div')
    let source = 0
    const sourcePages = textField('Pages to insert', {
      value: 'all', placeholder: 'e.g. 1-3, 5', hint: 'Use all or a page list. For example, 3-1 inserts three pages in reverse order.',
    })
    function showSources() {
      source = files.length > 1 ? files.length - 1 : 0
      const picker = radioField('Insert from', files.map((f, i) => [String(i), `${f.name} (${pageCount(f.pageCount!)})`]), String(source))
      picker.onChange(() => { source = Number(picker.get()) })
      sources.replaceChildren(picker.el)
    }
    showSources()
    const addPages = btn('Insert pages', () => insert(() =>
      parsePageList(sourcePages.get(), files[source]!.pageCount!).map(page => ({ id: nid(), source, page, rotation: 0 }))))
    const insertPanel = h('details', { class: 'organise-insert', open: files.length > 1 },
      insertSummary, position.el, before.el,
      h('div', { class: 'organise-insert-group' }, sources, sourcePages.el, addPages),
      h('div', { class: 'organise-insert-group' }, blankSize.el, blanks.el, addBlanks), insertError)
    const output = radioField('Export', [['whole', 'All pages in this workspace'], ['selected', 'Selected pages only']], 'whole')
    const el = h('div', { class: 'organise' },
      h('p', { class: 'hint' }, 'Start with the first PDF. Add more files above, then insert the pages you want. Removing or reordering source files resets the workspace.'),
      toolbar, status, navigation, list,
      h('p', { class: 'hint' }, 'Drag to reorder, or select pages and use the buttons. Shift-click selects a range. Reverse works on selected pages, or all pages if none are selected.'),
      h('details', {}, h('summary', {}, 'Keyboard shortcuts'),
        h('p', {}, 'Use arrows to move focus, Space to select and Ctrl or ⌘ + arrows to move pages. Delete removes selected pages. Escape clears selection. Ctrl or ⌘ + Z undoes; add Shift to redo.')),
      insertPanel, output.el)
    el.addEventListener('keydown', e => {
      if (!(e.ctrlKey || e.metaKey) || e.altKey || (e.target as Element).matches('input, textarea')) return
      const key = e.key.toLowerCase()
      if (key !== 'z' && key !== 'y') return
      e.preventDefault()
      if (key === 'y' || e.shiftKey) redo()
      else undo()
    })
    render()
    return {
      el,
      updateFiles(next) {
        if (!files.every((file, i) => next[i] === file)) return false
        if (next.length > files.length) {
          files.push(...next.slice(files.length))
          showSources()
          insertPanel.open = true
          say('Choose the pages to insert from the new PDF.')
        }
        return true
      },
      read() {
        if (!items.length) throw new ValidationError('The workspace has no pages. Insert pages or undo the deletion.')
        const chosen = output.get() === 'selected' ? items.filter(it => selected.has(it.id)) : items
        if (!chosen.length) throw new ValidationError('Select at least one page to export.')
        const pages: OrganiseItem[] = chosen.map(({ source, page, rotation, width, height }) => ({ source, page, rotation, width, height }))
        return { items: pages }
      },
    }
  },
  async run({ files, ops, signal, progress }, { items }) {
    // Keep unneeded source documents out of the worker, including on selected-only export.
    const sources = [...new Set(items.map(it => it.source))]
    const remap = new Map(sources.map((source, i) => [source, i]))
    const pages = items.map(it => ({ ...it, source: remap.get(it.source)! }))
    progress(0, 0, 'Building the organised PDF…')
    const bytes = await ops.run('organisePages', [sources.map(i => files[i]!.bytes), { items: pages }], signal)
    return [{ name: outName(files[0]!.name, 'organised', 'pdf'), type: 'application/pdf', bytes }]
  },
}
export default def
