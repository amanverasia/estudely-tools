import { h } from '../dom'
import { radioField } from '../ui/fields'
import { type Box, contain, cover, draw, full, hint, num, row, type Size } from './pixels'

type Point = { x: number; y: number }
type Gesture = Point & { span: number }
type Crop = Point & (
  | { target: Size; zoom: number }
  | { keepWidth: number; keepHeight: number; ratio?: number }
)
const clamp = (v: number, min: number, max: number) => Math.min(max, Math.max(min, v))
const percent = (v: number) => Math.round(v * 100) / 100

// Coordinates are always in the oriented original, including when the
// gesture is being displayed with a smaller copy.
export function cropArea(src: Size, crop: Crop): Box {
  const { x, y } = crop
  if ('target' in crop) return cover(src, crop.target.width / crop.target.height, x, y, crop.zoom)
  if (crop.ratio) return cover(src, crop.ratio, x, y, 10000 / crop.keepWidth)
  const width = src.width * crop.keepWidth / 100, height = src.height * crop.keepHeight / 100
  return { x: (src.width - width) * x / 100, y: (src.height - height) * y / 100, width, height }
}

// Keep the source point under the initial midpoint beneath the moving
// midpoint. A one-finger drag has a constant span. Round only the final
// field values; every move starts from the same snapshot, avoiding drift.
export function moveCrop(src: Size, start: Crop, from: Gesture, to: Gesture): Crop {
  const next = { ...start }
  const factor = to.span / from.span
  if ('target' in next) next.zoom = clamp(Math.round(next.zoom * factor), 100, 500)
  else {
    const { keepWidth: w, keepHeight: h, ratio } = next
    const scale = clamp(factor, (ratio ? w : Math.max(w, h)) / 100, ratio ? w : Math.min(w, h))
    next.keepWidth = percent(w / scale)
    if (!ratio) next.keepHeight = percent(h / scale)
  }
  const a = cropArea(src, start), b = cropArea(src, next)
  const position = (offset: number, room: number, previous: number) =>
    room < 1e-7 ? previous : percent(clamp(100 * offset / room, 0, 100))
  next.x = position(a.x + from.x * a.width - to.x * b.width, src.width - b.width, start.x)
  next.y = position(a.y + from.y * a.height - to.y * b.height, src.height - b.height, start.y)
  return next
}

function output(crop: Crop, area: Box): Size {
  return 'target' in crop ? crop.target : {
    width: Math.max(1, Math.round(area.width)), height: Math.max(1, Math.round(area.height)),
  }
}

function dimensions(target?: () => Size) {
  if (target) {
    const zoom = num('Zoom (%)', 100, 100, 500)
    return {
      fields: [] as HTMLElement[], zoom,
      read: () => ({ target: target(), zoom: zoom.get() }),
      write(crop: Crop) { if ('target' in crop) zoom.input.value = String(crop.zoom) },
      reset() { zoom.input.value = '100' },
    }
  }
  const preset = radioField('Aspect ratio', [['free', 'Free'], ['1', '1:1'], ['0.75', '3:4'], ['1.5', '3:2'], ['1.77777778', '16:9']], 'free')
  const width = num('Keep width (%)', 85, 1, 100, 0.01), height = num('Keep height (%)', 85, 1, 100, 0.01)
  // Set the new dimensions before the preview handles the bubbling input.
  preset.el.addEventListener('input', () => {
    height.el.hidden = height.input.disabled = preset.get() !== 'free'
    width.input.value = '100'
  })
  return {
    fields: [preset.el, row(width, height)], zoom: undefined,
    read: () => ({ keepWidth: width.get(), keepHeight: height.get(), ratio: preset.get() === 'free' ? undefined : Number(preset.get()) }),
    write(crop: Crop) {
      if ('target' in crop) return
      width.input.value = String(crop.keepWidth)
      height.input.value = String(crop.keepHeight)
    },
    reset() {
      width.input.value = preset.get() === 'free' ? '85' : '100'
      height.input.value = '85'
    },
  }
}

// Application photos have a fixed output. Crop image uses the same frame
// but zooms by changing how much of the original to keep.
export function cropFrame(signal: AbortSignal, target?: () => Size) {
  const x = num('Horizontal position (%)', 50, 0, 100, 0.01)
  const y = num('Vertical position (%)', 50, 0, 100, 0.01)
  const dims = dimensions(target)
  const read = (): Crop => ({ x: x.get(), y: y.get(), ...dims.read() })
  const help = hint('Drag the image to move it. Pinch with two fingers to zoom. With the frame focused, use the arrow keys to move and + or − to zoom.')
  help.id = `${x.input.id}-help`
  const stage = h('div', { class: 'photo-frame', role: 'group', tabindex: 0, 'aria-label': 'Crop frame', 'aria-describedby': help.id })
  const zoomOut = h('button', { type: 'button' }, 'Zoom out')
  const zoomIn = h('button', { type: 'button' }, 'Zoom in')
  const reset = h('button', { type: 'button' }, 'Reset crop')
  const position = h('span', { class: 'sr-only', 'aria-live': 'polite' })
  const controls = h('div', { class: 'photo-controls', hidden: true }, stage,
    h('div', { class: 'field-row' }, zoomOut, zoomIn, reset), help, position)
  const caption = h('figcaption', { 'aria-live': 'polite' })
  const el = h('div', { class: 'photo-framing' }, ...dims.fields, dims.zoom ? row(x, y, dims.zoom) : row(x, y),
    h('figure', { class: 'preview' }, controls, caption))
  let source: Size | undefined, thumb: HTMLCanvasElement | undefined
  const pointers = new Map<number, PointerEvent>()
  let start: { crop: Crop; at: Gesture } | undefined

  function update(src?: ImageBitmap) {
    if (src && !thumb) {
      const box = contain(src, { width: 1600, height: 1600 }, false)
      thumb = full(src, { width: Math.max(1, box.width), height: Math.max(1, box.height) }).canvas
      thumb.setAttribute('aria-hidden', 'true')
      source = { width: src.width, height: src.height }
      stage.append(thumb)
      controls.hidden = false
    }
    if (!source || !thumb) return
    const crop = read(), area = cropArea(source, crop), dest = output(crop, area)
    stage.style.aspectRatio = `${dest.width} / ${dest.height}`
    stage.style.maxWidth = `${52 * dest.width / dest.height}vh`
    thumb.style.transform = `translate(${-100 * area.x / area.width}%, ${-100 * area.y / area.height}%) scale(${source.width / area.width}, ${source.height / area.height})`
    zoomOut.disabled = 'target' in crop ? crop.zoom <= 100 : crop.keepWidth >= 100 || (!crop.ratio && crop.keepHeight >= 100)
    zoomIn.disabled = 'target' in crop ? crop.zoom >= 500 : crop.keepWidth <= 1 || (!crop.ratio && crop.keepHeight <= 1)
  }
  function changed() {
    // Use the normal editor path to discard stale downloads and remeasure KB.
    stage.dispatchEvent(new Event('input', { bubbles: true }))
    if (!start) {
      const crop = read()
      const scale = 'target' in crop ? `Zoom ${crop.zoom}%.` : `Keep width ${crop.keepWidth}%.`
      position.textContent = `Horizontal ${crop.x}%, vertical ${crop.y}%. ${scale}`
    }
  }
  function move(crop: Crop, from: Gesture, to: Gesture) {
    if (!source || stage.hidden || stage.closest('[inert]')) return
    const next = moveCrop(source, crop, from, to)
    // A tap or a drag against a fixed edge shouldn't invalidate a download.
    const a = cropArea(source, read()), b = cropArea(source, next)
    if (a.x === b.x && a.y === b.y && a.width === b.width && a.height === b.height) return
    x.input.value = String(next.x); y.input.value = String(next.y)
    dims.write(next)
    changed()
  }
  function gesture(): Gesture {
    const points = [...pointers.values()]
    const a = points[0]!, b = points[1] ?? a
    const rect = stage.getBoundingClientRect()
    return {
      x: ((a.clientX + b.clientX) / 2 - rect.left) / rect.width,
      y: ((a.clientY + b.clientY) / 2 - rect.top) / rect.height,
      span: Math.max(1, Math.hypot(b.clientX - a.clientX, b.clientY - a.clientY)),
    }
  }
  function cancel() {
    start = undefined
    const ids = [...pointers.keys()]
    pointers.clear()
    for (const id of ids) if (stage.hasPointerCapture?.(id)) stage.releasePointerCapture(id)
  }
  stage.addEventListener('pointerdown', e => {
    if (e.button !== 0 || pointers.size >= 2 || !source || stage.hidden) return
    e.preventDefault()
    stage.focus({ preventScroll: true })
    try { stage.setPointerCapture(e.pointerId) } catch { /* Inactive pointer; handle events inside the frame only. */ }
    pointers.set(e.pointerId, e)
    start = { crop: read(), at: gesture() }
  }, { signal })
  stage.addEventListener('pointermove', e => {
    if (!start || !pointers.has(e.pointerId)) return
    pointers.set(e.pointerId, e)
    move(start.crop, start.at, gesture())
  }, { signal })
  stage.addEventListener('pointerup', e => {
    if (!pointers.delete(e.pointerId)) return
    // Continue panning from the remaining finger, without a jump.
    start = pointers.size ? { crop: read(), at: gesture() } : undefined
  }, { signal })
  for (const type of ['pointercancel', 'lostpointercapture'] as const)
    stage.addEventListener(type, e => { if (pointers.has(e.pointerId)) cancel() }, { signal })
  stage.addEventListener('pointerleave', e => {
    if (pointers.has(e.pointerId) && !stage.hasPointerCapture?.(e.pointerId)) cancel()
  }, { signal })
  stage.addEventListener('blur', cancel, { signal })
  const centre = { x: 0.5, y: 0.5, span: 1 }
  function zoom(factor: number) { move(read(), centre, { ...centre, span: factor }) }
  zoomIn.addEventListener('click', () => zoom(1.2), { signal })
  zoomOut.addEventListener('click', () => zoom(1 / 1.2), { signal })
  function resetFields() {
    cancel()
    x.input.value = y.input.value = '50'
    dims.reset()
  }
  reset.addEventListener('click', () => { resetFields(); changed() }, { signal })
  stage.addEventListener('keydown', e => {
    if (e.key === 'Escape') cancel()
    if (start || e.ctrlKey || e.altKey || e.metaKey) return
    const dx = e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : 0
    const dy = e.key === 'ArrowDown' ? 1 : e.key === 'ArrowUp' ? -1 : 0
    if (e.key === '+' || e.key === '=') zoom(1.2)
    else if (e.key === '-') zoom(1 / 1.2)
    else if (dx || dy) {
      const step = e.shiftKey ? 0.1 : 0.01
      move(read(), centre, { x: centre.x + dx * step, y: centre.y + dy * step, span: 1 })
    } else return
    e.preventDefault()
  }, { signal })
  return {
    el, stage, caption, update,
    clear() {
      resetFields()
      if (thumb) { thumb.width = 0; thumb.remove() }
      thumb = source = undefined
      controls.hidden = true; position.textContent = ''
    },
    draw(src: ImageBitmap, white: boolean) {
      const crop = read(), area = cropArea(src, crop)
      return draw(src, area, output(crop, area), white)
    },
  }
}
