import { h } from '../dom'
import type { EditorAlignment, EditorElement, LayerMove } from '../lib/editor-model'

const names = {
  text: 'Text', image: 'Image', highlight: 'Highlight', freehand: 'Drawing',
  rect: 'Rectangle', ellipse: 'Ellipse', line: 'Line', arrow: 'Arrow',
}

export function layerName(item: EditorElement) {
  const kind = item.kind === 'shape' ? item.shape : item.kind
  return `${names[kind]} ${item.id.slice(2)}`
}

interface LayerActions {
  choose(id: string, toggle: boolean): void
  multiple(): boolean
  shortcut(ev: KeyboardEvent): boolean
  reorder(how: LayerMove): void
  align(how: EditorAlignment, toPage: boolean): void
  nudge(dx: number, dy: number): void
}

// The list runs front to back, opposite to the PDF paint order. One tab
// stop, with focus independent of selection so covered items can be picked.
export function editorLayers(actions: LayerActions, id: string) {
  const count = h('span', { class: 'editor-count' })
  const list = h('ul', {
    class: 'editor-layer-list', role: 'listbox', 'aria-label': 'Layers',
    'aria-multiselectable': 'true', 'aria-describedby': `${id}-hint`,
  })
  const hint = h('p', { class: 'hint', id: `${id}-hint` }, 'Front first. Use ↑ and ↓ to browse, Space to toggle or Enter to select one.')
  const empty = h('p', { class: 'hint' }, 'Add an item to see it here.')
  let active: HTMLElement | null = null

  function activate(row: HTMLElement) {
    if (active === row) return
    if (active) active.tabIndex = -1
    active = row
    row.tabIndex = 0
  }
  list.addEventListener('focusin', ev => {
    if (ev.target instanceof HTMLElement && ev.target.dataset.id) activate(ev.target)
  })
  list.addEventListener('click', ev => {
    const row = (ev.target as Element).closest('li')
    if (!row?.dataset.id) return
    row.focus({ preventScroll: true })
    actions.choose(row.dataset.id, actions.multiple() || ev.shiftKey || ev.ctrlKey || ev.metaKey)
  })
  list.addEventListener('keydown', ev => {
    if (actions.shortcut(ev) || !active) return
    if (ev.key === 'Enter' || ev.key === ' ') {
      ev.preventDefault()
      actions.choose(active.dataset.id!, ev.key === ' ' || ev.shiftKey || ev.ctrlKey || ev.metaKey)
      return
    }
    const target = ev.key === 'ArrowUp' ? active.previousElementSibling
      : ev.key === 'ArrowDown' ? active.nextElementSibling
      : ev.key === 'Home' ? list.firstElementChild
      : ev.key === 'End' ? list.lastElementChild : undefined
    if (target === undefined) return
    ev.preventDefault()
    if (target instanceof HTMLElement) target.focus()
  })

  const order = (how: LayerMove, label: string) => {
    const btn = h('button', { type: 'button' }, label)
    btn.addEventListener('click', () => actions.reorder(how))
    return btn
  }
  const front = order('front', 'Bring to front'), back = order('back', 'Send to back')
  const forward = order('forward', 'Bring forward'), backward = order('backward', 'Send backward')
  const toPage = h('input', { type: 'checkbox' })
  const alignTitle = h('span', { class: 'label', id: `${id}-align` })
  const align = (how: EditorAlignment, label: string) => {
    const btn = h('button', { type: 'button', 'aria-label': `Align ${label.toLowerCase()}` }, label)
    btn.addEventListener('click', () => actions.align(how, toPage.checked))
    return btn
  }
  const alignment = [
    align('left', 'Left'), align('center', 'Centre'), align('right', 'Right'),
    align('top', 'Top'), align('middle', 'Middle'), align('bottom', 'Bottom'),
  ]
  const nudge = (label: string, icon: string, dx: number, dy: number) => {
    const btn = h('button', { type: 'button', title: label, 'aria-label': label }, icon)
    btn.addEventListener('click', () => actions.nudge(dx, dy))
    return btn
  }
  const nudges = [
    nudge('Move left', '←', -1, 0), nudge('Move up', '↑', 0, -1),
    nudge('Move down', '↓', 0, 1), nudge('Move right', '→', 1, 0),
  ]
  const el = h('section', { class: 'editor-layers' },
    h('div', { class: 'editor-layer-head' }, h('h2', {}, 'Layers'), count),
    empty, list, hint,
    h('div', { class: 'editor-order', role: 'group', 'aria-label': 'Layer order' }, front, back, forward, backward),
    h('span', { class: 'label' }, 'Move by 1 pt'),
    h('div', { class: 'editor-nudge', role: 'group', 'aria-label': 'Move by 1 point' }, ...nudges),
    alignTitle,
    h('div', { class: 'editor-align', role: 'group', 'aria-labelledby': alignTitle.id }, ...alignment),
    h('label', { class: 'choice' }, toPage, h('span', {}, 'Align group to page')))

  const updateTitle = () => {
    alignTitle.textContent = toPage.disabled || toPage.checked ? 'Align to page' : 'Align to selection'
  }
  toPage.addEventListener('change', updateTitle)

  function sync(items: EditorElement[], ids: ReadonlySet<string>) {
    const focus = list.contains(document.activeElement)
    const activeId = active?.dataset.id
    const index = active ? [...list.children].indexOf(active) : 0
    let current: HTMLElement | undefined, firstSelected: HTMLElement | undefined
    let raise = false, lower = false
    for (let i = 0; i < items.length; i++) {
      const item = items[items.length - 1 - i]!
      const selected = ids.has(item.id)
      const above = items[items.length - i]
      if (above && ids.has(above.id) !== selected) {
        if (selected) raise = true
        else lower = true
      }
      let row = list.children[i] as HTMLElement | undefined
      if (!row) {
        row = h('li', { role: 'option', tabindex: -1 })
        list.append(row)
      }
      const text = item.kind === 'text' ? item.text.slice(0, 64).trim().replace(/\s+/g, ' ') : ''
      const label = layerName(item) + (text ? ` · ${text}` : '')
      if (row.textContent !== label) row.textContent = label
      if (row.dataset.id !== item.id) row.dataset.id = item.id
      if (row.getAttribute('aria-selected') !== String(selected)) row.setAttribute('aria-selected', String(selected))
      if (item.id === activeId) current = row
      if (selected) firstSelected ??= row
    }
    while (list.children.length > items.length) list.lastElementChild!.remove()
    list.hidden = hint.hidden = !items.length
    empty.hidden = !!items.length
    if (items.length) {
      const fallback = list.children[Math.min(index, items.length - 1)] as HTMLElement
      const next = focus ? current ?? fallback : firstSelected ?? current ?? fallback
      // Reveal the row inside the list without scrolling the page away from
      // the pointer on the preview.
      if (!focus && (active !== next || activeId !== next.dataset.id)) {
        const bottom = next.offsetTop + next.offsetHeight
        if (next.offsetTop < list.scrollTop) list.scrollTop = next.offsetTop
        else if (bottom > list.scrollTop + list.clientHeight) list.scrollTop = bottom - list.clientHeight
      }
      activate(next)
      if (focus && next !== document.activeElement) next.focus()
    } else active = null

    count.textContent = `${ids.size} of ${items.length} selected`
    front.disabled = forward.disabled = !raise
    back.disabled = backward.disabled = !lower
    toPage.disabled = ids.size < 2
    for (const btn of [...alignment, ...nudges]) btn.disabled = !ids.size
    updateTitle()
  }
  return { el, sync, focus: () => active?.focus() }
}
