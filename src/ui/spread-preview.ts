import { h } from '../dom'
import type { InputFile } from '../job/task'
import { ValidationError } from '../lib/errors'
import { spreadCuts, type SpreadOptions } from '../lib/print-tools-options'
import { numberField } from './fields'

const svg = <K extends keyof SVGElementTagNameMap>(tag: K) =>
  document.createElementNS('http://www.w3.org/2000/svg', tag)

// The scan and the cut lines use one SVG viewport, including on tall or rotated
// originals. Moving the cut only changes the overlay, never renders another scan.
export function spreadPreview(file: InputFile, signal: AbortSignal, read: () => SpreadOptions) {
  const count = file.pageCount!
  const previous = h('button', { type: 'button' }, 'Previous page')
  const next = h('button', { type: 'button' }, 'Next page')
  const jump = numberField('Preview page', { value: 1, min: 1, max: count })
  const nav = h('div', { class: 'spread-nav', hidden: count === 1 }, previous, jump.el, h('span', {}, `of ${count}`), next)
  const status = h('p', { role: 'status' })
  const view = svg('svg')
  view.setAttribute('role', 'img')
  const guide = svg('g')
  const gutter = svg('rect')
  const edges = svg('path')
  guide.append(gutter, edges)
  const stage = h('div', { class: 'spread-stage', hidden: true }, view)
  const el = h('div', { class: 'spread-preview' }, nav, stage, status)

  const opened = import('../lib/render').then(async ({ openPdf, renderPageImage }) =>
    ({ doc: await openPdf(file.bytes, undefined, signal), renderPageImage }))
  let index = -1
  let widthPt = 0
  let request: AbortController | undefined
  let url = ''

  function clear() {
    request?.abort()
    stage.hidden = true
    view.replaceChildren()
    if (url) URL.revokeObjectURL(url)
    url = ''
    widthPt = 0
  }
  function dispose() {
    clear()
    void opened.then(({ doc }) => doc.loadingTask.destroy()).catch(() => {})
  }
  function unavailable() {
    clear()
    status.textContent = `Page ${index + 1} couldn’t be previewed. You can still enter the split position and gutter width.`
  }
  function refresh() {
    if (!widthPt) return
    guide.remove()
    const number = index + 1
    try {
      const opts = read()
      if (opts.indices && !opts.indices.includes(index)) {
        status.textContent = `Page ${number} will stay whole.`
        return
      }
      const { leftEnd, rightStart } = spreadCuts(opts, widthPt, number)
      const { width, height } = view.viewBox.baseVal
      const left = leftEnd * width, right = rightStart * width
      gutter.setAttribute('x', String(left))
      gutter.setAttribute('width', String(right - left))
      gutter.setAttribute('height', String(height))
      edges.setAttribute('d', `M${left} 0 V${height} M${right} 0 V${height}`)
      view.append(guide)
      const mm = (fraction: number) => (widthPt * fraction * 25.4 / 72).toFixed(1)
      const order = opts.order === 'ltr' ? 'Left first' : 'Right first'
      status.textContent = `Page ${number} · ${order} · Left ${mm(leftEnd)} mm · Right ${mm(1 - rightStart)} mm`
    } catch (err) {
      status.textContent = err instanceof ValidationError ? err.message : 'Check the split settings.'
    }
  }
  async function render(target: number, pending: AbortSignal) {
    try {
      const { doc, renderPageImage } = await opened
      if (pending.aborted) return
      const page = await doc.getPage(target + 1)
      if (pending.aborted) return
      // At scale 1 pdf.js already accounts for the effective box, rotation and /UserUnit.
      const { width, height } = page.getViewport({ scale: 1 })
      if (!(width > 0 && height > 0 && Number.isFinite(width + height))) { unavailable(); return }
      const dpi = 72 * 1440 / Math.max(width, height)
      const image = await renderPageImage(doc, target, { dpi, format: 'image/png' }, pending)
      if (pending.aborted) return
      const scan = svg('image')
      scan.addEventListener('error', () => { if (!pending.aborted) unavailable() })
      url = URL.createObjectURL(image.blob)
      scan.setAttribute('href', url)
      scan.setAttribute('width', String(image.width))
      scan.setAttribute('height', String(image.height))
      view.setAttribute('viewBox', `0 0 ${image.width} ${image.height}`)
      view.setAttribute('aria-label', `Split preview, page ${target + 1}`)
      view.append(scan)
      stage.hidden = false
      widthPt = width
      refresh()
    } catch { if (!pending.aborted) unavailable() }
  }
  function show(target: number) {
    if (signal.aborted) return
    if (!Number.isInteger(target) || target < 0 || target >= count) target = index
    jump.input.value = String(target + 1)
    if (target === index && !request?.signal.aborted) { refresh(); return }
    clear()
    index = target
    previous.disabled = index === 0
    next.disabled = index === count - 1
    status.textContent = `Preparing page ${index + 1}…`
    request = new AbortController()
    void render(index, request.signal)
  }
  previous.addEventListener('click', () => show(index - 1))
  next.addEventListener('click', () => show(index + 1))
  jump.input.addEventListener('change', () => show(jump.get() - 1))
  jump.input.addEventListener('keydown', e => {
    if (e.key === 'Enter') { e.preventDefault(); show(jump.get() - 1) }
  })
  if (signal.aborted) dispose()
  else {
    signal.addEventListener('abort', dispose, { once: true })
    show(0)
  }
  return { el, show, refresh }
}
