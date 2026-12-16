import { h } from '../dom'
import type { RenderedImage } from '../lib/render'
import { type TableArea, WHOLE_PAGE } from '../lib/table-extract'
import { numberField, textField } from './fields'

const svg = <K extends keyof SVGElementTagNameMap>(name: K) => document.createElementNS('http://www.w3.org/2000/svg', name)
const round = (n: number) => Math.round(n * 10) / 10
const clamp = (n: number, min = 0, max = 100) => round(Math.max(min, Math.min(max, n)))

/** The image and the overlay share a box; no screen dimensions, DPI, or
 * document coordinates need to be cached across resizes. */
export function tableRegion(
  change: (area: TableArea, manual?: number[]) => number[],
  unavailable: () => void,
) {
  const edge = (side: string, value: number) => numberField(`${side} (%)`, { value, min: 0, max: 100, step: 0.1 })
  const left = edge('Left', 0), top = edge('Top', 0), right = edge('Right', 100), bottom = edge('Bottom', 100)
  const whole = h('button', { type: 'button' }, 'Whole page')
  const columns = textField('Column dividers (%)', {
    hint: 'Positions from the left edge of the page, e.g. 30, 65. Leave empty for one column.',
  })
  columns.input.maxLength = 512
  const detect = h('button', { type: 'button' }, 'Detect columns')
  const hint = h('p', { class: 'hint', id: `${left.input.id}-keys` },
    'Drag around the table or set its edges from the page’s top left. Words are selected by their centres. Focus the page to move the box with arrows or resize its bottom right with Shift + arrows.')
  const position = h('span', { class: 'sr-only', 'aria-live': 'polite' })
  const controls = h('div', { class: 'table-controls' }, hint, position,
    h('div', { class: 'table-edges' }, left.el, top.el, right.el, bottom.el), whole, columns.el, detect)
  const overlay = svg('svg')
  overlay.setAttribute('viewBox', '0 0 100 100')
  overlay.setAttribute('preserveAspectRatio', 'none')
  overlay.setAttribute('aria-hidden', 'true')
  const shade = svg('path'), outline = svg('path'), guides = svg('path')
  shade.setAttribute('class', 'table-shade')
  outline.setAttribute('class', 'table-outline')
  guides.setAttribute('class', 'table-guides')
  overlay.append(shade, outline, guides)
  const stage = h('div', { class: 'table-stage', role: 'group', tabindex: 0, 'aria-describedby': hint.id }, overlay)
  const el = h('div', { class: 'table-region', hidden: true }, stage, controls)
  let url = ''
  let cuts: number[] = []
  let drag: { id: number; x: number; y: number } | null = null

  function area(): TableArea {
    return {
      left: left.input.valueAsNumber, top: top.input.valueAsNumber,
      right: right.input.valueAsNumber, bottom: bottom.input.valueAsNumber,
    }
  }
  function draw(r: TableArea, dividers: number[]) {
    const { left: x1, top: y1, right: x2, bottom: y2 } = r
    const valid = x1 >= 0 && y1 >= 0 && x2 <= 100 && y2 <= 100 && x1 < x2 && y1 < y2
    const box = valid ? `M${x1} ${y1}H${x2}V${y2}H${x1}Z` : ''
    shade.setAttribute('d', `M0 0H100V100H0Z${box}`)
    outline.setAttribute('d', box)
    guides.setAttribute('d', dividers.map(x => `M${x} ${y1}V${y2}`).join(''))
  }
  function refresh(manual?: number[]) {
    const r = area()
    cuts = change(r, manual)
    if (!manual) columns.input.value = cuts.join(', ')
    draw(r, cuts)
  }
  function setArea(r: TableArea) {
    left.input.value = String(round(r.left))
    top.input.value = String(round(r.top))
    right.input.value = String(round(r.right))
    bottom.input.value = String(round(r.bottom))
    refresh()
  }
  for (const field of [left, top, right, bottom]) field.input.addEventListener('input', () => refresh())
  whole.addEventListener('click', () => setArea(WHOLE_PAGE))
  columns.input.addEventListener('input', () => {
    const value = columns.get().trim()
    refresh(value ? value.split(',').map(s => Number(s.trim())) : [])
  })
  detect.addEventListener('click', () => refresh())

  function point(event: PointerEvent) {
    const box = stage.getBoundingClientRect()
    return { x: clamp(100 * (event.clientX - box.left) / box.width), y: clamp(100 * (event.clientY - box.top) / box.height) }
  }
  function selection(e: PointerEvent): TableArea {
    const { x, y } = point(e)
    return { left: Math.min(x, drag!.x), top: Math.min(y, drag!.y), right: Math.max(x, drag!.x), bottom: Math.max(y, drag!.y) }
  }
  function cancelDrag() {
    if (!drag) return
    drag = null
    draw(area(), cuts)
  }
  stage.addEventListener('pointerdown', e => {
    if (drag || e.button !== 0) return
    e.preventDefault()
    stage.focus({ preventScroll: true })
    stage.setPointerCapture(e.pointerId)
    drag = { id: e.pointerId, ...point(e) }
  })
  // Don't rebuild the editable grid on each pointer move, or discard edits
  // on a tap, pinch, or cancelled selection.
  stage.addEventListener('pointermove', e => {
    if (drag?.id === e.pointerId) draw(selection(e), [])
  })
  stage.addEventListener('pointerup', e => {
    if (drag?.id !== e.pointerId) return
    const r = selection(e)
    if (r.right - r.left < 0.1 || r.bottom - r.top < 0.1) { cancelDrag(); return }
    drag = null
    setArea(r)
  })
  for (const type of ['pointercancel', 'lostpointercapture'] as const) {
    stage.addEventListener(type, e => { if (drag?.id === e.pointerId) cancelDrag() })
  }
  stage.addEventListener('keydown', e => {
    if (e.key === 'Escape') cancelDrag()
    if (drag || e.ctrlKey || e.metaKey || e.altKey) return
    const dx = e.key === 'ArrowLeft' ? -1 : e.key === 'ArrowRight' ? 1 : 0
    const dy = e.key === 'ArrowUp' ? -1 : e.key === 'ArrowDown' ? 1 : 0
    if (!dx && !dy) return
    e.preventDefault()
    const r = area()
    if (!(r.left < r.right && r.top < r.bottom)) return
    const x = clamp(dx, e.shiftKey ? r.left + 0.1 - r.right : -r.left, 100 - r.right)
    const y = clamp(dy, e.shiftKey ? r.top + 0.1 - r.bottom : -r.top, 100 - r.bottom)
    if (!x && !y) return
    setArea({
      left: e.shiftKey ? r.left : r.left + x, top: e.shiftKey ? r.top : r.top + y,
      right: r.right + x, bottom: r.bottom + y,
    })
    position.textContent = `Left ${left.get()}%, top ${top.get()}%, right ${right.get()}%, bottom ${bottom.get()}%.`
  })

  function clear() {
    drag = null
    el.hidden = true
    stage.querySelector('img')?.remove()
    if (url) URL.revokeObjectURL(url)
    url = ''
    columns.input.value = ''
    position.textContent = ''
    cuts = []
  }
  function show(image: RenderedImage, page: number) {
    url = URL.createObjectURL(image.blob)
    const img = h('img', { src: url, width: image.width, height: image.height, alt: `Page ${page}`, draggable: 'false' })
    img.addEventListener('error', () => { if (stage.contains(img)) unavailable() })
    stage.prepend(img)
    stage.setAttribute('aria-label', `Table area, page ${page}`)
    el.hidden = false
    setArea(WHOLE_PAGE)
  }
  return { el, clear, show, dragging: () => drag !== null }
}
