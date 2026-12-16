import type { PDFDocumentProxy, PDFPageProxy } from 'pdfjs-dist'
import { h } from '../dom'
import { abortable } from './abortable'
import { MissingResourceError, ValidationError } from './errors'
import { checkCancelled, type Raster } from './page-match'
import { resourceFailureCount } from './pdfjs-data'

export function pageSize(page: PDFPageProxy) {
  const { width, height } = page.getViewport({ scale: 1 })
  if (![width, height].every(side => Number.isFinite(side) && side > 0)) {
    throw new ValidationError('A page has an invalid size and could not be drawn.')
  }
  return { width, height }
}

// Matching and the detailed visual comparison use the same displayed crop,
// rotation, white background and rounding. Only the review keeps its canvas.
async function drawPage(page: PDFPageProxy, scale: number, limit: number, signal: AbortSignal) {
  checkCancelled(signal)
  const viewport = page.getViewport({ scale })
  const side = (n: number) => Math.max(1, Math.min(limit, Math.ceil(n)))
  const canvas = h('canvas', { width: side(viewport.width), height: side(viewport.height) })
  const failedBefore = resourceFailureCount()
  try {
    const ctx = canvas.getContext('2d', { alpha: false, willReadFrequently: true })
    if (!ctx) throw new ValidationError('Your browser couldn’t draw the pages for comparison.')
    const task = page.render({ canvas, viewport, background: '#fff' })
    const cancel = () => task.cancel()
    signal.addEventListener('abort', cancel, { once: true })
    try { await abortable(task.promise, signal) } finally { signal.removeEventListener('abort', cancel) }
    checkCancelled(signal)
    if (resourceFailureCount() > failedBefore) throw new MissingResourceError('resource')
    return { canvas, ctx }
  } catch (err) {
    canvas.width = canvas.height = 0
    checkCancelled(signal)
    if (resourceFailureCount() > failedBefore) throw new MissingResourceError('resource')
    throw err
  }
}

export async function renderRaster(page: PDFPageProxy, limit: number, signal: AbortSignal, scale?: number): Promise<Raster> {
  if (scale === undefined) {
    const size = pageSize(page)
    scale = Math.min(1, limit / Math.max(size.width, size.height))
  }
  const { canvas, ctx } = await drawPage(page, scale, limit, signal)
  try {
    checkCancelled(signal)
    const { width, height } = canvas
    return { width, height, data: ctx.getImageData(0, 0, width, height).data }
  } finally {
    canvas.width = canvas.height = 0
  }
}

export async function withPage<T>(
  doc: PDFDocumentProxy, number: number, signal: AbortSignal, read: (page: PDFPageProxy) => Promise<T>,
): Promise<T> {
  checkCancelled(signal)
  const page = await abortable(doc.getPage(number), signal)
  try {
    checkCancelled(signal)
    return await read(page)
  } finally {
    page.cleanup()
  }
}

export function reviewCanvas(doc: PDFDocumentProxy, number: number, limit: number, signal: AbortSignal) {
  return withPage(doc, number, signal, async page => {
    const size = pageSize(page)
    const scale = Math.min(1, limit / Math.max(size.width, size.height))
    const { canvas } = await drawPage(page, scale, limit, signal)
    canvas.setAttribute('role', 'img')
    canvas.setAttribute('aria-label', `Page ${number}`)
    return canvas
  })
}
