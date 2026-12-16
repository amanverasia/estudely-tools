import { h } from '../dom'
import { withBatchRenderer } from '../lib/batch-render'
import { ValidationError, userMessage } from '../lib/errors'
import { numberField } from '../ui/fields'
import { portalReport, type SizeRule } from './portal-limits'
import type { Editor } from './types'

export type Format = 'jpeg' | 'png' | 'webp'
export type Source = ImageBitmap | HTMLCanvasElement
export type Box = { x: number; y: number; width: number; height: number }
export type Size = Pick<Box, 'width' | 'height'>
export const row = (...fields: { el: HTMLElement }[]) => h('div', { class: 'field-row' }, ...fields.map(f => f.el))
export const hint = (s: string) => h('p', { class: 'hint' }, s)
export const num = (label: string, value: number, min = 1, max = 16384, step = 1) => {
  const field = numberField(label, { value, min, max, step })
  field.input.required = true
  return field
}
export const pixels = (mm: number, dpi = 300) => Math.round(mm * dpi / 25.4)
export const ext = (format: Format) => format === 'jpeg' ? 'jpg' : format
export function size(width: number, height: number) {
  const w = Math.round(width), h = Math.round(height)
  if (!Number.isSafeInteger(w * h) || w < 1 || h < 1 || w > 16384 || h > 16384 || w * h > 16_777_216)
    throw new ValidationError('Choose dimensions of at least 1 pixel, at most 16,384 pixels per side and 16.7 megapixels in total. Try Resize image first.')
  return { width: w, height: h }
}
export function context(width: number, height: number, white = false) {
  const canvas = document.createElement('canvas')
  Object.assign(canvas, size(width, height))
  const g = canvas.getContext('2d')
  if (!g) throw new ValidationError('Could not create an image here. Try smaller dimensions.')
  g.imageSmoothingQuality = 'high'
  if (white) { g.fillStyle = '#fff'; g.fillRect(0, 0, canvas.width, canvas.height) }
  return g
}

export async function bitmap(blob: Blob, signal: AbortSignal) {
  signal.throwIfAborted()
  let image: ImageBitmap
  try { image = await createImageBitmap(blob) }
  catch { throw new ValidationError('This browser cannot decode that image. Try a JPEG or PNG. HEIC and AVIF depend on browser support.') }
  if (signal.aborted) { image.close(); signal.throwIfAborted() }
  return image
}

export function cover(src: Size, ratio: number, x = 50, y = 50, zoom = 100): Box {
  const width = Math.min(src.width, src.height * ratio) * (100 / zoom)
  const height = Math.min(src.height, src.width / ratio) * (100 / zoom)
  return { width, height, x: (src.width - width) * x / 100, y: (src.height - height) * y / 100 }
}
export function contain(src: Size, box: Size, grow = true): Box {
  const factor = Math.min(box.width / src.width, box.height / src.height, grow ? Infinity : 1)
  const width = src.width * factor, height = src.height * factor
  return { width, height, x: (box.width - width) / 2, y: (box.height - height) / 2 }
}
export function draw(src: Source, area: Box, dest: Size, white = false) {
  const g = context(dest.width, dest.height, white)
  g.drawImage(src, area.x, area.y, area.width, area.height, 0, 0, g.canvas.width, g.canvas.height)
  return g
}
export function full(src: Source, dest: Size = src, white = false) {
  return draw(src, { x: 0, y: 0, width: src.width, height: src.height }, dest, white)
}
export async function encode(c: HTMLCanvasElement, format: Format, quality = 0.92) {
  const type = `image/${format}`
  const blob = await new Promise<Blob | null>(resolve => c.toBlob(resolve, type, quality))
  if (!blob || blob.type !== type)
    throw new ValidationError('This browser could not write the chosen format. Try JPEG or PNG, or use a smaller image.')
  return blob
}

// WebKit adds a new EXIF block (colour space and dimensions) even to a
// blank canvas. Walk only the headers of our own encodings and slice around
// it without copying the compressed pixels or discarding the colour profile.
export async function withoutCanvasExif(blob: Blob) {
  const jpeg = blob.type === 'image/jpeg'
  if (!jpeg && blob.type !== 'image/png') return blob
  let offset = jpeg ? 2 : 8
  while (offset + 8 <= blob.size) {
    const header = new DataView(await blob.slice(offset, offset + 10).arrayBuffer())
    let length: number, exif: boolean
    if (jpeg) {
      const marker = header.getUint16(0)
      if (marker === 0xffda || marker === 0xffd9) break // scan or end
      length = 2 + header.getUint16(2)
      exif = marker === 0xffe1 && header.getUint32(4) === 0x45786966 // APP1 Exif
    } else {
      const tag = header.getUint32(4)
      if (tag === 0x49444154) break // IDAT
      length = 12 + header.getUint32(0)
      exif = tag === 0x65584966 // eXIf
    }
    if (exif) return new Blob([blob.slice(0, offset), blob.slice(offset + length)], { type: blob.type })
    offset += length
  }
  return blob
}

export function targetJpeg(c: HTMLCanvasElement, maxKB: number, signal: AbortSignal) {
  return targetJpegBytes(c, maxKB * 1024, signal)
}

// Measure actual encodings at the requested dimensions. Try a coarse ladder
// first (browser encoders can plateau), then refine near the size boundary.
export async function targetJpegBytes(c: HTMLCanvasElement, limit: number, signal: AbortSignal, minBytes = 0) {
  let smallest: Blob | undefined
  let high = 100
  const sample = async (q: number) => {
    signal.throwIfAborted()
    const blob = await encode(c, 'jpeg', q / 100)
    signal.throwIfAborted()
    if (!smallest || smallest.size > blob.size) smallest = blob
    return blob
  }
  for (const q of [100, 92, 80, 65, 45, 25, 10, 1]) {
    let best = await sample(q)
    if (best.size <= limit) {
      let low = q
      while (high - low > 1) {
        const mid = Math.floor((high + low) / 2)
        const blob = await sample(mid)
        if (blob.size <= limit) {
          // An encoder can produce fewer bytes at a higher quality. Never
          // replace an in-range sample with an undersized one.
          if (blob.size >= minBytes || blob.size > best.size) best = blob
          low = mid
        } else high = mid
      }
      return best
    }
    high = q
  }
  return smallest!
}
export function sizeReport(bytes: number, minKB: number, maxKB: number) {
  return portalReport(bytes, { minKB, maxKB })
}

interface PreviewFrame {
  stage: HTMLElement
  caption: HTMLElement
  update(src?: ImageBitmap): void
  clear(): void
}

type Rendered = { blob: Blob; caption: string }
type Render = (src: ImageBitmap, signal: AbortSignal, rule?: SizeRule) => Promise<Rendered>

export function livePreview(editor: Editor, render: Render, frame?: PreviewFrame) {
  return imageSession(editor, render, frame).selection
}

// Only the latest selected photo and settings may paint the preview. An
// interactive frame moves a thumbnail immediately; overlay the real encoding
// and report its size after the same single-flight debounce as other tools.
export function imageSession(editor: Editor, render: Render, frame?: PreviewFrame, limits?: () => SizeRule) {
  const host = frame?.caption ?? h('div', { class: 'preview-holder' })
  if (!frame) editor.options.append(host)
  let file: File | undefined, active: AbortController | undefined, running = false, queued = false
  let search: { rule: SizeRule; result: Promise<Rendered> } | undefined
  let timer: ReturnType<typeof setTimeout> | undefined
  let image: HTMLImageElement | undefined
  function clear() {
    active?.abort(); clearTimeout(timer)
    active = undefined; search = undefined; queued = false
    if (image) { image.remove(); URL.revokeObjectURL(image.src); image = undefined }
    host.replaceChildren()
  }
  function refresh() {
    clear()
    if (!file || editor.signal.aborted) return
    if (frame) {
      frame.stage.hidden = !!editor.options.querySelector('input:invalid')
      if (frame.stage.hidden) { host.textContent = 'Check the values to preview your crop.'; return }
      frame.update()
    }
    if (running) queued = true
    else timer = setTimeout(paint, 220)
  }
  function convert(source: File, signal: AbortSignal, rule?: SizeRule, preview = false) {
    const work = async () => {
      const src = await bitmap(source, signal)
      try {
        signal.throwIfAborted()
        if (preview) frame?.update(src)
        const result = await render(src, signal, rule)
        return { ...result, width: src.width, height: src.height }
      } finally { src.close() }
    }
    // Native JPEG work may finish after Cancel or Clear. Let it release
    // its pixels before starting the next search, even on a new form.
    return rule ? withBatchRenderer(signal, work) : work()
  }
  async function paint() {
    if (!file) return
    running = true
    const job = active = new AbortController()
    try {
      const rule = limits?.()
      const result = convert(file, job.signal, rule, true)
      if (rule) search = { rule, result }
      const { blob, caption, width, height } = await result
      if (active !== job) return
      image = h('img', { alt: 'First image with these settings', src: URL.createObjectURL(blob), draggable: 'false' })
      const text = `First image · ${width} × ${height} px · ${file.size} bytes → ${caption}`
      if (frame) { frame.stage.append(image); host.textContent = text }
      else host.append(h('figure', { class: 'preview' }, image, h('figcaption', {}, text)))
    } catch (e) {
      if (active === job) { search = undefined; host.append(hint(userMessage(e))) }
    } finally {
      running = false
      if (queued) refresh()
    }
  }
  editor.options.addEventListener('input', refresh, { signal: editor.signal })
  editor.signal.addEventListener('abort', () => { file = undefined; clear(); frame?.clear() }, { once: true })
  function selection(files: File[]) {
    if (frame && file === files[0]) return
    if (file) frame?.clear()
    file = files[0]; refresh()
  }
  async function exportImage(source: File, signal: AbortSignal) {
    const rule = limits?.()
    if (!rule) return convert(source, signal)
    // Run owns a matching search, whether still encoding or already shown.
    // Detach it before clearing the debounce, preview URL and stale work.
    const job = active, candidate = search
    if (job && candidate && source === file && rule.minKB === candidate.rule.minKB &&
      rule.maxKB === candidate.rule.maxKB && rule.unit === candidate.rule.unit && rule.strictMax === candidate.rule.strictMax) {
      active = undefined
      clear()
      const stop = () => job.abort()
      if (signal.aborted) stop()
      else signal.addEventListener('abort', stop, { once: true })
      try { return await candidate.result }
      finally { signal.removeEventListener('abort', stop) }
    }
    clear()
    return convert(source, signal, rule)
  }
  return { selection, exportImage }
}
