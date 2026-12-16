import { h } from '../../dom'
import type { ToolDef } from '../types'
import { numberField, radioField, textField } from '../../ui/fields'
import { cropPreview, type DisplaySize } from '../../ui/crop-preview'
import { parsePageList } from '../../lib/pages'
import { ValidationError } from '../../lib/errors'
import { outName } from '../../lib/names'
import type { CropOptions } from '../../lib/page-workspace'
import './crop.css'

type Rect = { x: number; y: number; w: number; h: number }
const clamp = (v: number, max: number) => Math.max(0, Math.min(max, v))
const rounded = (v: number) => String(Math.round(v * 100) / 100)
const span = (points: number, unit: CropOptions['unit']) =>
  unit === 'percent' ? 100 : unit === 'mm' ? points * 25.4 / 72 : points

const def: ToolDef<CropOptions> = {
  form({ files, signal }) {
    const f = files[0]!
    const n = f.pageCount!
    const pages = textField('Pages to crop', { value: 'all', hint: `This PDF has ${n} pages. Type all or a list like 1-3, 5. Previewing another page does not change this list.` })
    const unit = radioField('Margins in', [['mm', 'Millimetres'], ['pt', 'Points (1/72 inch)'], ['percent', 'Percent of the page']], 'mm')
    const margin = (side: string) => numberField(`${side} margin`, { value: 10, min: 0, step: 0.01 })
    const left = margin('Left'), right = margin('Right'), top = margin('Top'), bottom = margin('Bottom')
    const margins = [left, right, top, bottom]
    const note = h('p', { class: 'hint' }, 'Cropping sets the visible area of each page. Anything cropped away stays hidden inside the PDF, so this does not remove it from the file.')
    const preview = cropPreview(f, signal, refresh)
    const { stage, box, status } = preview
    const only = h('button', { type: 'button' }, 'Crop this page only')
    const reset = h('button', { type: 'button' }, 'Reset margins')
    let previousUnit = unit.get()

    // Keep the selection in fractions of the displayed page. The worker applies
    // physical units separately to each page, including rotated and mixed sizes.
    function rectangle(size: DisplaySize, u = unit.get()): Rect {
      const w = span(size.width, u), h = span(size.height, u)
      return { x: left.get() / w, y: top.get() / h, w: 1 - (left.get() + right.get()) / w, h: 1 - (top.get() + bottom.get()) / h }
    }
    function write(r: Rect) {
      const { width, height } = preview.size!
      const w = span(width, unit.get()), ht = span(height, unit.get())
      left.input.value = rounded(r.x * w)
      right.input.value = rounded((1 - r.x - r.w) * w)
      top.input.value = rounded(r.y * ht)
      bottom.input.value = rounded((1 - r.y - r.h) * ht)
      bottom.input.dispatchEvent(new Event('input', { bubbles: true }))
    }
    const invalid = () => margins.some(m => !m.input.value || !Number.isFinite(m.get()) || m.get() < 0)
    function refresh() {
      if (!preview.size) return
      const { x, y, w, h } = rectangle(preview.size)
      box.hidden = invalid() || w <= 0 || h <= 0
      if (box.hidden) {
        status.textContent = 'Enter non-negative margins that leave part of this page visible.'
        return
      }
      box.style.left = `${100 * x}%`; box.style.top = `${100 * y}%`
      box.style.width = `${100 * w}%`; box.style.height = `${100 * h}%`
      let target = false
      try { target = parsePageList(pages.get(), n).includes(preview.index) } catch { /* validated at Run */ }
      status.textContent = `Page ${preview.index + 1}${target ? '' : ' (outside the selected pages)'} · ${rounded(w * preview.size.width)} × ${rounded(h * preview.size.height)} pt after cropping.`
    }
    for (const m of margins) m.input.addEventListener('input', refresh)
    unit.onChange(() => {
      if (preview.size && !invalid()) write(rectangle(preview.size, previousUnit))
      previousUnit = unit.get()
    })
    pages.input.addEventListener('input', refresh)
    pages.input.addEventListener('change', () => {
      try { preview.show(parsePageList(pages.get(), n)[0]!) } catch { /* validated at Run */ }
    })
    only.addEventListener('click', () => { pages.input.value = String(preview.index + 1); pages.input.dispatchEvent(new Event('input', { bubbles: true })) })
    reset.addEventListener('click', () => {
      for (const m of margins) m.input.value = '0'
      left.input.dispatchEvent(new Event('input', { bubbles: true }))
    })

    // Pointer capture keeps an edge draggable all the way to the paper boundary.
    let drag: { id: number; page: number; edge: string; x: number; y: number; rect: Rect } | null = null
    stage.addEventListener('pointerdown', e => {
      if (e.button !== 0 || !preview.size || drag || box.hidden) return
      const edge = (e.target as HTMLElement).dataset.edge
      if (!edge && !box.contains(e.target as Node)) return
      e.preventDefault()
      stage.focus({ preventScroll: true })
      stage.setPointerCapture(e.pointerId)
      drag = { id: e.pointerId, page: preview.index, edge: edge ?? '', x: e.clientX, y: e.clientY, rect: rectangle(preview.size) }
    })
    stage.addEventListener('pointermove', e => {
      if (!drag || drag.id !== e.pointerId || !preview.size || drag.page !== preview.index) return
      const { width, height } = stage.getBoundingClientRect()
      const dx = (e.clientX - drag.x) / width, dy = (e.clientY - drag.y) / height
      const { x, y, w, h } = drag.rect
      const edge = drag.edge
      if (!edge) { write({ x: clamp(x + dx, 1 - w), y: clamp(y + dy, 1 - h), w, h }); return }
      const l = edge.includes('w') ? clamp(x + dx, x + w - 0.01) : x
      const t = edge.includes('n') ? clamp(y + dy, y + h - 0.01) : y
      const r = edge.includes('e') ? Math.max(x + 0.01, Math.min(1, x + w + dx)) : x + w
      const b = edge.includes('s') ? Math.max(y + 0.01, Math.min(1, y + h + dy)) : y + h
      write({ x: l, y: t, w: r - l, h: b - t })
    })
    stage.addEventListener('lostpointercapture', () => { drag = null })
    stage.addEventListener('keydown', e => {
      if (!preview.size || box.hidden) return
      const dx = e.key === 'ArrowLeft' ? -1 : e.key === 'ArrowRight' ? 1 : 0
      const dy = e.key === 'ArrowUp' ? -1 : e.key === 'ArrowDown' ? 1 : 0
      if (!dx && !dy) return
      e.preventDefault()
      const { x, y, w, h } = rectangle(preview.size)
      const step = e.shiftKey ? 10 : 1
      write({ x: clamp(x + dx * step / preview.size.width, 1 - w), y: clamp(y + dy * step / preview.size.height, 1 - h), w, h })
    })
    const fields = h('div', { class: 'crop-fields' }, pages.el, unit.el,
      h('div', { class: 'crop-margins' }, ...margins.map(m => m.el)),
      h('div', { class: 'crop-actions' }, reset, n > 1 ? only : null),
      h('p', { class: 'hint' }, 'Drag the handles or type the margins. Move the box by dragging inside it or using arrow keys. Hold Shift for larger steps.'), note)
    return {
      el: h('div', { class: 'crop-tool' }, fields, preview.el),
      read() {
        if (invalid()) throw new ValidationError('Enter a number of 0 or more for each margin.')
        return {
          indices: parsePageList(pages.get(), n),
          unit: unit.get(),
          left: left.get(), right: right.get(), top: top.get(), bottom: bottom.get(),
        }
      },
    }
  },
  async run({ files, ops, signal, progress }, opts) {
    const f = files[0]!
    progress(0, 1, 'Cropping pages…')
    const bytes = await ops.run('cropPages', [f.bytes, opts], signal)
    return [{ name: outName(f.name, 'cropped', 'pdf'), type: 'application/pdf', bytes }]
  },
}
export default def
