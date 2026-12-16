import { h } from '../dom'
import type { InputFile } from '../job/task'
import { numberField } from './fields'

export interface DisplaySize { width: number; height: number }

// A single page at a time, sized in displayed PDF points. pdf.js includes
// CropBox, rotation and UserUnit in the viewport at scale 1.
export function cropPreview(file: InputFile, signal: AbortSignal, onChange: () => void) {
  const n = file.pageCount!
  const jump = numberField('Preview page', { value: 1, min: 1, max: n })
  const previous = h('button', { type: 'button', disabled: true }, 'Previous page')
  const next = h('button', { type: 'button' }, 'Next page')
  const nav = h('div', { class: 'crop-nav', hidden: n === 1 },
    previous, jump.el, h('span', {}, `of ${n}`), next)
  const box = h('div', { class: 'crop-box', 'aria-hidden': 'true' },
    ...['nw', 'n', 'ne', 'e', 'se', 's', 'sw', 'w'].map(dir => h('span', { class: `crop-${dir}`, 'data-edge': dir })))
  const stage = h('div', { class: 'crop-stage', tabindex: 0, role: 'group', hidden: true }, box)
  const status = h('p', { class: 'crop-status', role: 'status' })
  const el = h('div', { class: 'crop-preview' }, nav, stage, status)
  let size: DisplaySize | null = null
  let index = 0
  let rendering = false
  let pageRender: AbortController | undefined
  let url = ''
  let doc: Awaited<ReturnType<typeof import('../lib/render').openPdf>> | undefined

  function clearImage() {
    pageRender?.abort()
    size = null
    stage.hidden = true
    stage.querySelector('img')?.remove()
    if (url) URL.revokeObjectURL(url)
    url = ''
  }
  function dispose() {
    clearImage()
    void doc?.loadingTask.destroy().catch(() => {})
    doc = undefined
  }
  signal.addEventListener('abort', dispose, { once: true })

  function unavailable() {
    if (signal.aborted) return
    clearImage()
    status.textContent = `Page ${index + 1} couldn’t be previewed. You can still enter the margins.`
  }

  // Rapid navigation skips intermediate renders and never presents a stale page.
  async function render() {
    if (rendering || signal.aborted) return
    rendering = true
    try {
      const { openPdf, renderPageImage } = await import('../lib/render')
      if (signal.aborted) return
      doc ??= await openPdf(file.bytes, undefined, signal)
      if (signal.aborted) { dispose(); return }
      while (!signal.aborted) {
        const target = index
        const request = pageRender = new AbortController()
        try {
          const page = await doc.getPage(target + 1)
          if (request.signal.aborted) continue
          const { width, height } = page.getViewport({ scale: 1 })
          const longest = Math.max(width, height)
          if (!(width > 0 && height > 0 && Number.isFinite(longest))) { unavailable(); return }
          // Bound both dimensions even for tall receipts and oversized sheets.
          const dpi = 72 * 1440 / longest
          const image = await renderPageImage(doc, target, { dpi, format: 'image/png' }, request.signal)
          if (request.signal.aborted) continue
          size = { width, height }
          url = URL.createObjectURL(image.blob)
          const img = h('img', { src: url, alt: `Page ${target + 1} before cropping`, draggable: 'false',
            width: image.width, height: image.height })
          img.addEventListener('error', () => { if (stage.contains(img)) unavailable() })
          stage.prepend(img)
          stage.style.maxWidth = `${62 * width / height}vh`
          stage.setAttribute('aria-label', `Crop preview, page ${target + 1}`)
          stage.hidden = false
          onChange()
          return
        } catch {
          if (!request.signal.aborted) { unavailable(); return }
        }
      }
    } catch { unavailable() } finally { pageRender = undefined; rendering = false }
  }
  function show(page: number) {
    if (!Number.isInteger(page) || page < 0 || page >= n) {
      jump.input.value = String(index + 1)
      return
    }
    if (index === page && (rendering || size)) return
    index = page
    jump.input.value = String(index + 1)
    previous.disabled = index === 0
    next.disabled = index === n - 1
    clearImage()
    status.textContent = `Preparing page ${index + 1}…`
    void render()
  }
  previous.addEventListener('click', () => show(index - 1))
  next.addEventListener('click', () => show(index + 1))
  jump.input.addEventListener('change', () => show(jump.get() - 1))
  jump.input.addEventListener('keydown', e => {
    if (e.key === 'Enter') { e.preventDefault(); show(jump.get() - 1) }
  })
  show(0)
  return { el, stage, box, status, show, get size() { return size }, get index() { return index } }
}
