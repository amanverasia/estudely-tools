import { h } from '../dom'
import { radioField } from '../ui/fields'
import { type Field, maxFields, mmToPt, moveField, newField } from './personalise-model'
import { hint, num, row, type Size } from './pixels'

export function button(label: string) {
  return h('button', { type: 'button' }, label)
}

export function fieldEditor(edit: (mapping: boolean) => void, selected: () => void) {
  const tabs = h('div', { class: 'personalise-bar', role: 'group', 'aria-label': 'Text fields' })
  const add = button('Add field'), remove = button('Remove field')
  const x = num('Left (mm)', 0, 0, 450, 0.1), y = num('Baseline from top (mm)', 0, 0, 450, 0.1)
  const width = num('Field width (mm)', 1, 1, 450, 0.1), size = num('Font size (pt)', 18, 5, 96, 0.5)
  const align = radioField<Field['align']>('Text alignment', [['left', 'Left'], ['center', 'Centre'], ['right', 'Right']], 'center')
  const mapping = h('div')
  const el = h('div', { class: 'personalise-stack' },
    h('h2', { 'data-i18n': true }, 'Text fields'), tabs, mapping, row(x, y), row(width, size), align.el,
    h('div', { class: 'personalise-bar' }, add, remove))
  type Placed = Field & { pageWidth: number }
  let fields: Placed[] = [], active = 0, headers: string[] = []
  let page: Size, column: ReturnType<typeof radioField<string>> | undefined
  const placed = (field: Field): Placed => ({ ...field, pageWidth: page.width })
  // Scale from the last explicit placement. An intermediate print width
  // (e.g. 21 while typing 210) can round or clamp the preview, not the source.
  function onPage({ pageWidth, ...f }: Placed) {
    if (page.width === pageWidth) return f
    const scale = page.width / pageWidth
    return moveField(page, { ...f, width: Math.max(1, Math.round(f.width * scale * 10) / 10) },
      f.x * scale, f.y * scale)
  }
  const current = () => {
    const field = fields[active]
    return field && onPage(field)
  }
  const valid = () => el.querySelector<HTMLInputElement>('input:invalid')?.reportValidity() ?? true

  function show(index: number) {
    active = index
    const f = current()!
    column!.set(String(f.column))
    x.input.value = String(f.x); y.input.value = String(f.y)
    width.input.value = String(f.width); size.input.value = String(f.size)
    align.set(f.align)
    for (const [i, tab] of Array.from(tabs.children).entries()) tab.setAttribute('aria-pressed', String(i === index))
  }
  function rebuild(index: number) {
    tabs.replaceChildren(...fields.map((f, i) => {
      const tab = button(`${i + 1} · `)
      tab.append(h('bdi', { translate: 'no' }, headers[f.column]))
      tab.addEventListener('click', () => {
        if (!valid()) return
        show(i); selected()
      })
      return tab
    }))
    add.disabled = fields.length >= maxFields
    remove.disabled = fields.length === 1
    show(index)
  }
  add.addEventListener('click', () => {
    if (!valid()) return
    const free = headers.findIndex((_, i) => !fields.some(f => f.column === i))
    fields.push(placed(newField(page, Math.max(0, free), fields.length)))
    rebuild(fields.length - 1)
    edit(true)
    tabs.querySelectorAll('button')[active]?.focus()
  })
  remove.addEventListener('click', () => {
    fields.splice(active, 1)
    rebuild(Math.min(active, fields.length - 1))
    edit(true)
    tabs.querySelectorAll('button')[active]?.focus()
  })
  el.addEventListener('input', event => {
    const field = fields[active]!
    const mapped = Number(column!.get()), changed = mapped !== field.column
    const geometry = event.target === x.input || event.target === y.input || event.target === width.input
      ? { x: x.get(), y: y.get(), width: width.get(), pageWidth: page.width } : {}
    fields[active] = { ...field, ...geometry, column: mapped, size: size.get(), align: align.get() }
    if (changed) tabs.children[active]!.querySelector('bdi')!.textContent = headers[mapped]!
    edit(changed)
  })
  return {
    el, current, fields: () => fields.map(onPage),
    clear() {
      tabs.replaceChildren(); mapping.replaceChildren()
      fields = []; headers = []; column = undefined
    },
    reset(sheet: Size, names: string[]) {
      page = sheet
      headers = names
      column = radioField<string>('CSV column', names.map((name, i) => [String(i), name]), '0')
      for (const label of column.el.querySelectorAll('span')) label.translate = false
      mapping.replaceChildren(column.el)
      fields = [placed(newField(page, 0, 0))]
      rebuild(0)
    },
    resize(sheet: Size) {
      page = sheet
      show(active)
    },
    move(left: number, top: number) {
      const f = current()
      if (!f || el.closest('[inert]') || el.querySelector('input:invalid')) return
      const moved = moveField(page, f, left, top)
      if (moved.x === f.x && moved.y === f.y) return
      fields[active] = placed(moved)
      x.input.value = String(moved.x); y.input.value = String(moved.y)
      edit(false)
    },
  }
}

// A single movable target for the active field keeps small or overlapping
// fields operable on a phone. The numeric inputs provide a non-drag alternative.
export function previewStage(move: (x: number, y: number) => void) {
  const canvas = h('canvas', { role: 'img', 'aria-label': 'Personalised page preview' })
  const help = hint('Drag the guide or focus it and use the arrows to move 1 mm. Hold Shift for 5 mm. The guide does not print.')
  help.id = 'personalise-help'
  const handle = h('button', { type: 'button', class: 'personalise-handle', 'aria-label': 'Move selected field',
    'aria-describedby': help.id, 'aria-keyshortcuts': 'ArrowLeft ArrowRight ArrowUp ArrowDown', hidden: true })
  const guide = h('div', { class: 'personalise-guide', hidden: true })
  const paper = h('div', { class: 'personalise-paper' }, canvas, guide, handle)
  const viewport = h('div', { class: 'personalise-window', role: 'region', 'aria-label': 'Preview area' }, paper)
  const zoom = button('Enlarge preview'), toggle = button('Hide guide')
  let visible = true
  const place = h('span', { class: 'sr-only', 'aria-live': 'polite' })
  const el = h('div', { class: 'personalise-stack' }, viewport, h('div', { class: 'personalise-bar' }, zoom, toggle, place), help)
  let field: Field | undefined, page: Size
  let start: { id: number; left: number; top: number; x: number; y: number } | undefined
  zoom.addEventListener('click', () => {
    const large = viewport.classList.toggle('enlarged')
    zoom.textContent = large ? 'Fit page' : 'Enlarge preview'
    if (large) viewport.tabIndex = 0
    else viewport.removeAttribute('tabindex')
  })
  toggle.addEventListener('click', () => {
    visible = !visible
    toggle.textContent = visible ? 'Hide guide' : 'Show guide'
    handle.hidden = guide.hidden = help.hidden = !visible
  })
  handle.addEventListener('keydown', e => {
    if (!field || e.altKey || e.ctrlKey || e.metaKey || e.isComposing) return
    const step = e.shiftKey ? 5 : 1
    const dx = e.key === 'ArrowLeft' ? -step : e.key === 'ArrowRight' ? step : 0
    const dy = e.key === 'ArrowUp' ? -step : e.key === 'ArrowDown' ? step : 0
    if (!dx && !dy) return
    e.preventDefault()
    move(field.x + dx, field.y + dy)
  })
  handle.addEventListener('pointerdown', e => {
    if (!field || e.button !== 0 || start) return
    e.preventDefault()
    handle.focus({ preventScroll: true })
    try { handle.setPointerCapture(e.pointerId) } catch { return }
    start = { id: e.pointerId, left: field.x, top: field.y, x: e.clientX, y: e.clientY }
  })
  handle.addEventListener('pointermove', e => {
    if (!start || start.id !== e.pointerId) return
    const rect = canvas.getBoundingClientRect()
    if (rect.width && rect.height) move(start.left + (e.clientX - start.x) * page.width / rect.width,
      start.top + (e.clientY - start.y) * page.height / rect.height)
  })
  function stop() {
    if (start && handle.hasPointerCapture(start.id)) handle.releasePointerCapture(start.id)
    start = undefined
  }
  for (const type of ['pointerup', 'pointercancel', 'lostpointercapture']) handle.addEventListener(type, stop)
  return {
    el, canvas,
    clear() { stop(); field = undefined; canvas.width = canvas.height = 0; handle.hidden = guide.hidden = true },
    position(sheet: Size, target?: Field) {
      field = target; page = sheet
      toggle.hidden = !target
      handle.hidden = guide.hidden = help.hidden = !target || !visible
      if (!target) return
      // The dashed guide has the real dimensions. The separate, invisible
      // hit area stays at least 44 px even beside a page edge.
      guide.style.left = `${100 * target.x / page.width}%`
      guide.style.top = `${100 * target.y / page.height}%`
      handle.style.left = `min(${guide.style.left}, 100% - 44px)`
      handle.style.top = `clamp(30px, ${guide.style.top}, 100% - 14px)`
      guide.style.width = handle.style.width = `${100 * target.width / page.width}%`
      guide.style.height = handle.style.height = `${150 * target.size / mmToPt / page.height}%`
      if (!start) place.textContent = `${target.x} mm · ${target.y} mm`
    },
  }
}
