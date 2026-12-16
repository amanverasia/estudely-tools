import type { PDFDocumentProxy } from 'pdfjs-dist'
import { h } from '../dom'
import type { InputFile } from '../job/task'
import { abortable } from '../lib/abortable'
import { MissingResourceError, userMessage } from '../lib/errors'
import { openPdf, renderPageImage } from '../lib/render'
import { readerButton as button } from './reader-search'

const ZOOM = [10, 25, 33, 50, 67, 75, 90, 100, 110, 125, 150, 175, 200, 250, 300, 400, 500]
type Scale = 'page' | 'width' | number

// One document, one in-flight render and one displayed image. Resizing and
// zooming use the image already in the tab, also when entering full screen.
export function readerPage(file: InputFile, signal: AbortSignal) {
  const stage = h('div', { class: 'reader-stage', tabindex: 0, role: 'region', 'aria-label': 'PDF page' })
  const status = h('span', { role: 'status', 'aria-live': 'polite' })
  const retry = button('Try page again', () => show(index))
  const message = h('div', { class: 'reader-message' }, status, retry)
  const smaller = button('Zoom out', () => zoom(-1), '−')
  const larger = button('Zoom in', () => zoom(1), '+')
  const percent = h('span', { class: 'num', 'aria-live': 'polite' })
  const fitPage = button('Fit page', () => size('page'))
  const fitWidth = button('Fit width', () => size('width'))
  const controls = h('div', { class: 'reader-zoom', role: 'group', 'aria-label': 'Zoom' },
    smaller, percent, larger, fitPage, fitWidth)
  let current: Promise<PDFDocumentProxy> | undefined
  let request: AbortController | undefined
  let painting = false
  let index = 0
  let image: { el: HTMLImageElement; ratio: number; widthAt100: number; url: string } | undefined
  let scale: Scale = 'page'
  let actual = 100

  function getDocument() {
    current ??= openPdf(file.bytes, undefined, signal).catch(e => { current = undefined; throw e })
    return current
  }

  function size(mode: Scale, keepCentre = false) {
    scale = mode
    fitPage.setAttribute('aria-pressed', String(mode === 'page'))
    fitWidth.setAttribute('aria-pressed', String(mode === 'width'))
    if (!image) return
    const { el, ratio, widthAt100 } = image
    const w = Math.max(1, stage.clientWidth - 1), ht = Math.max(1, stage.clientHeight - 1)
    const x = (stage.scrollLeft + w / 2) / Math.max(1, stage.scrollWidth)
    const y = (stage.scrollTop + ht / 2) / Math.max(1, stage.scrollHeight)
    const width = mode === 'width' ? w : mode === 'page' ? Math.min(w, ht * ratio) : widthAt100 * mode / 100
    // Bound the CSS scroll area too, for extreme UserUnit values and receipts.
    const max = 65536 * Math.min(1, ratio)
    el.width = Math.max(1, Math.floor(Math.min(max, width)))
    actual = Math.round(Math.min(max, width) * 100 / widthAt100)
    percent.textContent = `${actual || '<1'}%`
    smaller.disabled = actual <= ZOOM[0]!
    larger.disabled = actual >= ZOOM.at(-1)! || width >= max
    if (keepCentre) {
      stage.scrollLeft = stage.scrollWidth * x - w / 2
      stage.scrollTop = stage.scrollHeight * y - ht / 2
    }
  }
  function zoom(direction: -1 | 1) {
    if (direction === -1 ? smaller.disabled : larger.disabled) return
    const step = direction === -1 ? ZOOM.findLast(n => n < actual) : ZOOM.find(n => n > actual)
    if (step !== undefined) size(step, true)
  }
  function clear() {
    if (image) URL.revokeObjectURL(image.url)
    image = undefined
    stage.replaceChildren()
    stage.scrollTop = stage.scrollLeft = 0
    smaller.disabled = larger.disabled = true
    percent.textContent = '—'
  }
  function unavailable(error?: unknown) {
    if (signal.aborted) return
    clear()
    status.textContent = error instanceof MissingResourceError ? userMessage(error) : `Page ${index + 1} could not be displayed.`
    retry.hidden = false
    stage.replaceChildren(message)
  }

  // A fast sequence of page turns cancels the active task and skips directly
  // to the latest requested page, including while openPdf is still pending.
  async function paint() {
    if (painting || signal.aborted) return
    painting = true
    try {
      const doc = await getDocument()
      while (!signal.aborted) {
        const page = index
        const ac = request = new AbortController()
        try {
          const proxy = await abortable(doc.getPage(page + 1), ac.signal)
          if (ac.signal.aborted) { proxy.cleanup(); continue }
          const { width, height } = proxy.getViewport({ scale: 1 })
          // Includes CropBox, UserUnit and rotation. Bound the longer edge
          // regardless of zoom, well below the shared renderer's pixel cap.
          const dpi = 72 * 2560 / Math.max(width, height)
          if (!(width > 0 && height > 0 && dpi > 0 && Number.isFinite(dpi))) {
            proxy.cleanup()
            unavailable()
            return
          }
          const rendered = await renderPageImage(doc, page, { dpi, format: 'image/png' }, ac.signal)
          if (ac.signal.aborted) continue
          const url = URL.createObjectURL(rendered.blob)
          const img = h('img', { src: url, alt: `Page ${page + 1} of ${file.pageCount}`, draggable: 'false' })
          img.addEventListener('error', () => { if (image?.el === img) unavailable() })
          image = { el: img, ratio: rendered.width / rendered.height, widthAt100: width * 96 / 72, url }
          stage.replaceChildren(img)
          size(scale)
          return
        } catch (e) {
          if (!ac.signal.aborted) { unavailable(e); return }
        }
      }
    } catch (e) {
      unavailable(e)
    } finally { request = undefined; painting = false }
  }

  function show(page: number) {
    index = page
    request?.abort()
    clear()
    status.textContent = `Preparing page ${index + 1}…`
    retry.hidden = true
    stage.replaceChildren(message)
    void paint()
  }
  const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(() => size(scale))
  observer?.observe(stage)
  stage.addEventListener('click', () => stage.focus({ preventScroll: true }))
  signal.addEventListener('abort', () => {
    observer?.disconnect()
    request?.abort()
    clear()
    void current?.then(doc => doc.loadingTask.destroy()).catch(() => {})
    current = undefined
  }, { once: true })
  size('page')
  return { stage, controls, show, getDocument, zoom, fitPage: () => size('page') }
}
