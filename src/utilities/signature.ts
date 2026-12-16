import { h } from '../dom'
import { contain, context, hint } from './pixels'
import { cleanSignature } from './signature-paper'
import './signature.css'

export function signatureCleanup(signal: AbortSignal): {
  el: HTMLElement
  draw(src: ImageBitmap, width: number, height: number): HTMLCanvasElement
  preview(file?: File): void
} {
  const enabled = h('input', { type: 'checkbox', checked: true })
  const strength = h('input', { type: 'range', min: 0, max: 100, value: 90, 'aria-label': 'Shadow removal' })
  const value = h('span', { class: 'num', 'aria-hidden': 'true' })
  const reset = h('button', { type: 'button' }, 'Reset cleanup')
  const before = h('canvas', { width: 0, height: 0, role: 'img', 'aria-label': 'Signature before cleanup' })
  const figure = h('figure', { class: 'preview', hidden: true }, before, h('figcaption', {}, 'Before · fitted on white'))
  const el = h('div', { class: 'signature-cleanup' },
    h('div', { class: 'signature-adjustments' },
      h('label', { class: 'choice' }, enabled, 'Whiten pale paper behind the signature'),
      h('label', { class: 'signature-strength' }, 'Shadow removal', strength, value),
      reset,
      hint('Compare the fitted original with the JPEG preview. Reduce shadow removal if faint pen strokes fade.')),
    figure)

  function display() {
    strength.disabled = !enabled.checked
    value.textContent = enabled.checked ? `${strength.value}%` : 'Off'
    strength.setAttribute('aria-valuetext', value.textContent)
  }
  function defaults() {
    enabled.checked = true
    strength.value = strength.defaultValue
    display()
  }
  display()
  el.addEventListener('input', display, { signal })
  reset.addEventListener('click', () => {
    if (enabled.checked && strength.value === strength.defaultValue) return
    defaults()
    // Remeasure the JPEG and invalidate any downloads via the normal form path.
    strength.dispatchEvent(new Event('input', { bubbles: true }))
  }, { signal })

  let selected: File | undefined
  function preview(file?: File) {
    if (signal.aborted) file = undefined
    if (selected === file) return
    if (selected) defaults()
    selected = file
    figure.hidden = true
    before.width = before.height = 0
  }
  signal.addEventListener('abort', () => preview(), { once: true })

  // Share livePreview's cancellable decode. Copy the actual fitted pixels
  // before correction so the two views have exactly the same framing.
  function showBefore(source: CanvasRenderingContext2D) {
    if (!selected) return
    const { canvas } = source
    const thumb = contain(canvas, { width: 960, height: 640 }, false)
    before.width = Math.max(1, Math.round(thumb.width))
    before.height = Math.max(1, Math.round(thumb.height))
    const g = before.getContext('2d')
    if (!g) return
    if (before.width === canvas.width && before.height === canvas.height) {
      // WebKit can defer a same-size canvas copy until after the source is
      // corrected. Snapshot the pixels while they still show the original.
      g.putImageData(source.getImageData(0, 0, before.width, before.height), 0, 0)
    } else {
      g.imageSmoothingQuality = 'high'
      g.drawImage(canvas, 0, 0, before.width, before.height)
    }
    figure.hidden = false
  }

  function draw(src: ImageBitmap, width: number, height: number) {
    signal.throwIfAborted()
    const g = context(width, height, true)
    try {
      const box = contain(src, g.canvas)
      g.drawImage(src, box.x, box.y, box.width, box.height)
      showBefore(g)
      if (enabled.checked && strength.valueAsNumber) {
        // Include both partial edge pixels on a fractional fit, but don't
        // let the surrounding white margins influence the paper estimate.
        const x = Math.max(0, Math.floor(box.x)), y = Math.max(0, Math.floor(box.y))
        const image = g.getImageData(x, y, g.canvas.width - 2 * x, g.canvas.height - 2 * y)
        cleanSignature(image, strength.valueAsNumber)
        g.putImageData(image, x, y)
      }
      return g.canvas
    } catch (error) {
      g.canvas.width = 0
      throw error
    }
  }
  return { el, draw, preview }
}
