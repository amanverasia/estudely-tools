import { h } from '../dom'
import type { RgbaImage, ScanOptions } from '../lib/scan-pixels'
import type { ScanAdjustments } from '../lib/scan-tones'
import type { ToolCtx } from '../tools/types'
import type { scanCorners } from './scan-corners'
import type { photoQualityControl } from './scan-quality'
import './scan-preview.css'

export const SCAN_PREVIEW_DIM = 800

function adjustments(label: string, refresh: () => void) {
  const fields = ([
    ['brightness', 'Brightness', -100], ['contrast', 'Contrast', -100], ['shadowRemoval', 'Shadow removal', 0],
  ] as const).map(([key, text, min]) => {
    const slider = h('input', { type: 'range', min, max: 100, step: 1, value: 0, 'aria-label': text })
    const value = h('span', { class: 'num', 'aria-hidden': 'true' })
    function display() {
      value.textContent = key === 'shadowRemoval' ? `${slider.value}%` : `${slider.valueAsNumber > 0 ? '+' : ''}${slider.value}`
    }
    display()
    slider.addEventListener('input', () => { display(); refresh() })
    return { key, slider, display, el: h('label', {}, h('span', {}, text), slider, value) }
  })
  const reset = h('button', { type: 'button' }, 'Reset adjustments')
  reset.addEventListener('click', () => {
    for (const { slider, display } of fields) { slider.value = '0'; display() }
    refresh()
  })
  return {
    el: h('fieldset', { class: 'field scan-adjustments' }, h('legend', {}, label),
      ...fields.map(f => f.el), h('div', { class: 'scan-row' }, reset,
        h('span', { class: 'hint' }, 'Shadow removal lightens darker areas of the paper. Check faint print and colours.'))),
    get() {
      const result: ScanAdjustments = {}
      for (const { key, slider } of fields) if (slider.valueAsNumber) result[key] = slider.valueAsNumber
      return result
    },
  }
}

function paint(canvas: HTMLCanvasElement, { width, height, data }: RgbaImage) {
  canvas.width = width
  canvas.height = height
  const ctx = canvas.getContext('2d', { alpha: false })!
  ctx.putImageData(new ImageData(data as Uint8ClampedArray<ArrayBuffer>, width, height), 0, 0)
}

interface PreviewConfig {
  item: 'photo' | 'page'
  move(by: number): void
  options(): ScanOptions
  corners?: ReturnType<typeof scanCorners>
  quality?(before: HTMLCanvasElement, after: HTMLCanvasElement): ReturnType<typeof photoQualityControl>
}

// Keep just the visible source and two small canvases. Slider input reuses
// those source pixels; only changing the photo or page re-decodes anything.
export function scanPreview({ ops, signal }: Pick<ToolCtx, 'ops' | 'signal'>, { item, move, options, corners, quality }: PreviewConfig) {
  const previous = h('button', { type: 'button' }, `Previous ${item}`)
  const next = h('button', { type: 'button' }, `Next ${item}`)
  const title = h('strong', { 'aria-live': 'polite' })
  const nav = h('div', { class: 'scan-row' }, previous, title, next, corners?.toggle)
  previous.addEventListener('click', () => move(-1), { signal })
  next.addEventListener('click', () => move(1), { signal })
  const before = h('canvas', { width: 0, height: 0, role: 'img', 'aria-label': 'Before' })
  const after = h('canvas', { width: 0, height: 0, role: 'img', 'aria-label': 'After' })
  const check = quality?.(before, after)
  const panel = (name: string, canvas: HTMLCanvasElement, overlay?: HTMLElement) =>
    h('figure', {}, h('figcaption', {}, name), h('div', { class: 'scan-pane' },
      h('div', { class: 'scan-stage' }, canvas, overlay)))
  const images = h('div', { class: 'scan-images', hidden: true },
    panel('Before', before, corners?.overlay), panel('After', after))
  const status = h('span', { class: 'hint', 'aria-live': 'polite' })
  const controls = adjustments(item === 'photo' ? 'Adjust all photos' : 'Adjust selected pages', refresh)
  const el = h('div', { class: 'field scan-preview' }, nav, corners?.help, images, status,
    h('span', { class: 'hint' }, item === 'photo'
      ? 'Small preview before page sizing. Automatic edges and tilt can differ in the PDF.'
      : 'Small preview of a selected page. Tilt and fine detail can differ in the PDF.'), check?.el, controls.el)
  let source: RgbaImage | undefined
  let loading: AbortController | undefined
  let timer: number | undefined
  let version = 0, busy = false

  function refresh() {
    if (signal.aborted || !source) return
    version++
    check?.invalidate()
    after.setAttribute('aria-busy', 'true')
    // Keep sampling during a long drag instead of waiting for it to stop.
    if (!busy && timer === undefined) timer = window.setTimeout(render, 65)
  }

  // Coalesce quick changes into one pending render. Aborting a worker
  // request kills *all* jobs on the shared client, so superseded previews
  // discard their reply instead. The form signal still cancels on teardown.
  async function render() {
    timer = undefined
    if (signal.aborted || !source) return
    const current = version
    const pixels = source
    busy = true
    try {
      const opts = options()
      const result = await ops.run('processScan', [pixels, opts], signal)
      if (source !== pixels || signal.aborted) return
      paint(after, result ?? pixels)
      if (current !== version) return
      corners?.ready(pixels.width > 1 && pixels.height > 1, result?.detectedCorners)
      check?.ready()
      if (opts.kind === 'photo') {
        status.textContent = opts.corners ? 'Using manual corners for this photo.' : opts.perspective === 'full'
          ? 'Using the whole photo.' : result?.detected ? 'Document edges found.' : 'No clear edge. Using the whole photo.'
      } else {
        status.textContent = result?.tiltDeg ? `Estimated straightening: ${Math.abs(result.tiltDeg)}°.`
          : result ? 'Looks straight. Adjustments will save this page as a picture.' : 'Looks straight. This page may be kept as it is.'
      }
    } catch {
      if (current !== version || signal.aborted) return
      after.width = after.height = 0
      check?.unavailable()
      corners?.ready(pixels.width > 1 && pixels.height > 1)
      status.textContent = 'The adjusted preview is unavailable. Try another setting.'
    } finally {
      busy = false
      if (current !== version) refresh()
      else after.setAttribute('aria-busy', 'false')
    }
  }

  function clear(message = '', label = '') {
    version++
    check?.invalidate(label)
    loading?.abort()
    window.clearTimeout(timer)
    timer = undefined
    source = undefined
    before.width = before.height = after.width = after.height = 0
    images.hidden = nav.hidden = true
    status.textContent = message
  }
  signal.addEventListener('abort', () => clear(), { once: true })

  async function show(label: string, hasPrev: boolean, hasNext: boolean, load: (signal: AbortSignal) => Promise<RgbaImage>) {
    if (signal.aborted) return
    const focused = document.activeElement
    clear('Preparing preview…', label)
    title.textContent = label
    nav.hidden = false
    previous.hidden = next.hidden = !hasPrev && !hasNext
    previous.disabled = !hasPrev
    next.disabled = !hasNext
    if (focused === previous && !hasPrev && hasNext) next.focus({ preventScroll: true })
    if (focused === next && !hasNext && hasPrev) previous.focus({ preventScroll: true })
    const ac = loading = new AbortController()
    try {
      const pixels = await load(ac.signal)
      if (ac.signal.aborted) return
      paint(before, pixels)
      source = pixels
      images.hidden = false
      refresh()
    } catch {
      if (ac.signal.aborted) return
      check?.unavailable()
      status.textContent = `This ${item} couldn’t be previewed.`
    }
  }
  return { el, show, clear, refresh, adjustments: controls.get }
}
