import { abortable } from '../lib/abortable'
import { ValidationError } from '../lib/errors'
import { isPdf } from '../lib/file-kind'
import { maxTemplate } from '../lib/file-limits'
import { reducedDpi } from '../lib/fit-scale'
import { imageDimensions } from '../lib/inspection-image'
import { FONT_STACK, glyphsToCheck, isMissingGlyph, TARGET_SCALE } from '../lib/stamp-image'
import { identify, read } from './files-data'
import { type Check, type Line, type Measure, mmToPt, pageProblem } from './personalise-model'
import { bitmap, contain, context, encode, full, type Size, size } from './pixels'
import { papers } from './print-sheets-layout'

export interface Template {
  page: Size
  pixels: Size
  jpeg: Blob
  thumb: HTMLCanvasElement
}

async function pdfBackground(file: File, dpi: number, signal: AbortSignal) {
  const { openPdf, renderPageImage } = await import('../lib/render')
  const doc = await openPdf(new Uint8Array(await read(file, signal)), undefined, signal)
  try {
    if (doc.numPages !== 1) throw new ValidationError('Choose a single-page PDF. Use Extract pages to make a template first.')
    const view = (await doc.getPage(1)).getViewport({ scale: 1 })
    // Includes visible crop, rotation and /UserUnit. Never derive physical
    // dimensions from a rounded pixel count.
    const page = { width: view.width / mmToPt, height: view.height / mmToPt }
    const problem = pageProblem(page)
    if (problem) throw new ValidationError(problem)
    if (reducedDpi(view.width, view.height, dpi) !== null)
      throw new ValidationError('This page exceeds 16.7 megapixels at 300 dpi. Choose 150 dpi or a smaller page.')
    const { blob, width, height } = await renderPageImage(doc, 0, { dpi, format: 'image/jpeg', quality: 0.96 }, signal)
    return { page, jpeg: blob, pixels: { width, height } }
  } finally { await doc.loadingTask.destroy().catch(() => {}) }
}

async function imageBackground(file: File, signal: AbortSignal) {
  const format = await identify(file, signal)
  if (!['JPEG', 'PNG', 'GIF', 'BMP', 'WebP', 'TIFF', 'HEIC / HEIF', 'AVIF'].includes(format))
    throw new ValidationError('Choose a supported image such as JPEG or PNG.')
  const declared = imageDimensions(format, await read(file.slice(0, 256 * 1024), signal))
  if (declared) size(declared.width, declared.height)
  const src = await bitmap(file, signal)
  let canvas: HTMLCanvasElement | undefined
  try {
    try {
      const g = context(src.width, src.height, true)
      canvas = g.canvas
      g.drawImage(src, 0, 0)
    } finally { src.close() }
    const { width, height } = canvas
    const [short, long] = papers.A4
    const fit = contain(canvas, width >= height ? { width: long, height: short } : { width: short, height: long })
    const mm = Math.max(20, Math.round(fit.width * 10) / 10)
    const page = { width: mm, height: mm * height / width }
    const jpeg = await encode(canvas, 'jpeg', 0.96)
    return { page, jpeg, pixels: { width, height } }
  } finally { if (canvas) canvas.width = 0 }
}

export async function loadTemplate(file: File, dpi: number, signal: AbortSignal): Promise<Template> {
  if (file.size > maxTemplate) throw new ValidationError('Choose a template of 16 MiB or less.')
  const bg = isPdf(file) ? await pdfBackground(file, dpi, signal) : await imageBackground(file, signal)
  // Use the actual encoded background. Only this small copy and the JPEG
  // Blob survive intake, not the source bitmap or a full-page canvas per row.
  const image = await bitmap(bg.jpeg, signal)
  try {
    const thumb = full(image, contain(image, { width: 1280, height: 1280 })).canvas
    return { ...bg, thumb }
  } finally { image.close() }
}

const font = (px: number) => `400 ${px}px "Noto Sans Gujarati", ${FONT_STACK}`

// The existing stamp probe compares pixels with an unassigned code point.
// Keep probes local to this list, including on cancellation or replacement.
export function measurements(): Measure & { clear(): void } {
  const probe = document.createElement('canvas')
  probe.width = probe.height = 48
  const g = probe.getContext('2d', { willReadFrequently: true })
  if (!g) throw new ValidationError('This browser cannot check the text. Try another browser.')
  const cache = new Map<string, boolean>()
  function pixels(ch: string) {
    g!.clearRect(0, 0, 48, 48)
    g!.font = font(32)
    g!.fillText(ch, 4, 36)
    return g!.getImageData(0, 0, 48, 48).data
  }
  const boxes = [pixels('\u0378'), pixels('\u{10ffff}')]
  return {
    metrics(value, size) { g.font = font(size * TARGET_SCALE); return g.measureText(value) },
    missing(value) {
      if (/[\p{Cn}\p{Cs}\ufffd]/u.test(value)) return true
      return glyphsToCheck(value).some(ch => {
        if (!cache.has(ch)) {
          const data = pixels(ch)
          if (cache.size >= 1024) cache.clear()
          cache.set(ch, boxes.some(box => isMissingGlyph(data, box)))
        }
        return cache.get(ch)
      })
    },
    clear() { cache.clear(); probe.width = 0 },
  }
}

function stamp(line: Line) {
  const g = context(line.canvas.width, line.canvas.height)
  g.font = font(line.size * TARGET_SCALE)
  g.fillText(line.value, line.canvas.x, line.canvas.y)
  return g.canvas
}

export function preview(canvas: HTMLCanvasElement, thumb: HTMLCanvasElement, page: Size, checks: Check[]) {
  if (canvas.width !== thumb.width) canvas.width = thumb.width
  if (canvas.height !== thumb.height) canvas.height = thumb.height
  const g = canvas.getContext('2d')
  if (!g) throw new ValidationError('The preview could not be drawn. Try closing other tabs.')
  g.setTransform(canvas.width / page.width, 0, 0, canvas.height / page.height, 0, 0)
  g.drawImage(thumb, 0, 0, page.width, page.height)
  g.imageSmoothingQuality = 'high'
  for (const { line } of checks) {
    if (!line) continue
    const c = stamp(line)
    try { g.drawImage(c, line.x, line.y, line.width, line.height) }
    finally { c.width = 0 }
  }
}

export async function stampPng(line: Line, signal: AbortSignal) {
  const c = stamp(line)
  try {
    const png = await read(await abortable(encode(c, 'png'), signal), signal)
    const { x, y, width, height } = line
    return { png, x, y, width, height }
  } finally { c.width = 0 }
}
