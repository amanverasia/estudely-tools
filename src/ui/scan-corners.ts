import { h } from '../dom'
import { type Pt, validScanCorners } from '../lib/scan-pixels'

const svg = <K extends keyof SVGElementTagNameMap>(tag: K) => document.createElementNS('http://www.w3.org/2000/svg', tag)
const frame: Pt[] = [{ x: 0, y: 0 }, { x: 1, y: 0 }, { x: 1, y: 1 }, { x: 0, y: 1 }]
const names = ['Top left corner', 'Top right corner', 'Bottom right corner', 'Bottom left corner']
const clamp = (v: number) => Math.min(1, Math.max(0, v))
const percent = (v: number) => `${Math.round(v * 1000) / 10}%`

// Only the mask scales in SVG units. Handles stay 44 CSS pixels across,
// including at the photo boundary, and follow the canvas through resizes.
export function scanCorners(signal: AbortSignal, changed: (corners?: Pt[]) => void) {
  const layer = svg('svg')
  layer.setAttribute('role', 'group')
  layer.setAttribute('aria-label', 'Photo corners')
  const mask = svg('svg')
  mask.setAttribute('viewBox', '0 0 1 1')
  mask.setAttribute('preserveAspectRatio', 'none')
  mask.setAttribute('aria-hidden', 'true')
  const shade = svg('path'), line = svg('polygon')
  mask.append(shade, line)
  layer.append(mask)
  const overlay = h('div', { class: 'scan-overlay', hidden: true }, layer)
  const toggle = h('button', { type: 'button', disabled: true }, 'Adjust corners')
  const position = h('span', { 'aria-live': 'polite' })
  const help = h('div', { class: 'scan-help', hidden: true },
    h('span', {}, 'Drag a corner, or tap it and then tap its new position. Use the arrow keys to move a focused corner. Hold Shift for larger steps.'), position)
  let corners: Pt[] | undefined
  let suggested: Pt[] | undefined
  let active = 0
  let drag: { id: number; origin: Pt; x: number; y: number } | undefined

  function draw() {
    if (!corners) return
    const points = corners.map(p => `${p.x},${p.y}`).join(' ')
    shade.setAttribute('d', `M0,0 H1 V1 H0 Z M${points} Z`)
    line.setAttribute('points', points)
    handles.forEach((handle, i) => {
      handle.setAttribute('aria-pressed', String(active === i))
      const point = corners![i]!
      for (const circle of handle.children) {
        circle.setAttribute('cx', `${point.x * 100}%`)
        circle.setAttribute('cy', `${point.y * 100}%`)
      }
    })
    const p = corners[active]!
    position.textContent = `${names[active]}: ${percent(p.x)} across, ${percent(p.y)} down.`
  }

  function move(x: number, y: number) {
    if (!corners || signal.aborted) return
    const next = corners.map((p, i) => i === active ? { x: clamp(x), y: clamp(y) } : p)
    if (!validScanCorners(next)) {
      position.textContent = 'Keep the corners apart and avoid crossing the edges.'
      return
    }
    corners = next
    draw()
    changed(next)
  }

  const handles = names.map((name, i) => {
    const handle = svg('g')
    handle.setAttribute('role', 'button')
    handle.setAttribute('aria-label', name)
    handle.setAttribute('tabindex', '0')
    for (const radius of [22, 10, 4]) {
      const circle = svg('circle')
      circle.setAttribute('r', String(radius))
      handle.append(circle)
    }
    function select() { active = i; draw() }
    handle.addEventListener('focus', select)
    handle.addEventListener('click', select)
    handle.addEventListener('keydown', e => {
      if (!corners) return
      if (e.key === ' ' || e.key === 'Enter') { e.preventDefault(); select(); return }
      const dx = e.key === 'ArrowLeft' ? -1 : e.key === 'ArrowRight' ? 1 : 0
      const dy = e.key === 'ArrowUp' ? -1 : e.key === 'ArrowDown' ? 1 : 0
      if (!dx && !dy) return
      e.preventDefault()
      active = i
      const step = e.shiftKey ? 0.05 : 0.005, p = corners[i]!
      move(p.x + dx * step, p.y + dy * step)
    })
    handle.addEventListener('pointerdown', e => {
      if (!corners || drag || e.button !== 0) return
      e.preventDefault()
      select()
      handle.focus({ preventScroll: true })
      drag = { id: e.pointerId, origin: corners[i]!, x: e.clientX, y: e.clientY }
      try { handle.setPointerCapture?.(e.pointerId) } catch { drag = undefined }
    })
    return handle
  })
  layer.append(...handles)
  layer.addEventListener('pointermove', e => {
    if (!drag || drag.id !== e.pointerId) return
    const { width, height } = layer.getBoundingClientRect()
    if (width && height) move(drag.origin.x + (e.clientX - drag.x) / width, drag.origin.y + (e.clientY - drag.y) / height)
  })
  const stop = (e: PointerEvent) => { if (drag?.id === e.pointerId) drag = undefined }
  layer.addEventListener('pointerup', stop)
  layer.addEventListener('pointercancel', stop)
  layer.addEventListener('lostpointercapture', stop)
  layer.addEventListener('click', e => {
    if (e.target !== layer || drag) return
    const { left, top, width, height } = layer.getBoundingClientRect()
    if (width && height) move((e.clientX - left) / width, (e.clientY - top) / height)
  })

  function set(value?: Pt[]) {
    drag = undefined
    active = 0
    corners = value
    toggle.textContent = value ? 'Reset corners' : 'Adjust corners'
    overlay.hidden = help.hidden = !value
    if (value) draw()
    else position.textContent = ''
  }
  toggle.addEventListener('click', () => {
    set(corners ? undefined : suggested ?? frame)
    changed(corners)
  }, { signal })
  signal.addEventListener('abort', () => { set(); suggested = undefined }, { once: true })
  return {
    overlay, toggle, help,
    edit() {
      if (signal.aborted || toggle.disabled) return
      if (!corners) toggle.click()
      handles[active]!.focus()
    },
    select(value?: Pt[]) {
      suggested = undefined
      toggle.disabled = true
      set(value)
    },
    ready(canEdit: boolean, detected?: Pt[]) {
      toggle.disabled = !canEdit && !corners
      if (!corners) suggested = detected
    },
  }
}
