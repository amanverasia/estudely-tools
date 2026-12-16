import { h } from '../dom'
import { abortable } from '../lib/abortable'
import { EncryptedPdfError, MissingResourceError, WrongPasswordError } from '../lib/errors'
import { MiB } from '../lib/file-limits'
import { isPdf } from '../lib/file-kind'
import { imageDimensions } from '../lib/inspection-image'
import { compare } from '../utilities/files-data'
import { bitmap, contain, draw, size } from '../utilities/pixels'
import type { KeptFile } from './workspace-files'

const edge = 640
const excerpt = 4096
const problems = {
  protected: 'Protected PDF. Remove its password to preview it.',
  empty: 'No preview. This file is empty.',
  unsupported: 'No preview for this file type.',
  unreadable: 'No preview. The file could not be read in the expected format.',
  encoding: 'No preview. Text previews require UTF-8 plain text.',
  large: 'Image and PDF previews require a file of 16 MiB or less.',
  dimensions: 'No preview. Images must fit within 16,384 pixels per side and 16,777,216 pixels in total.',
  renderer: 'PDF preview files are unavailable. Reconnect and save PDF tools for offline use.',
}
export type PreviewProblem = keyof typeof problems
type PreviewFile = Pick<KeptFile, 'name' | 'type' | 'blob' | 'protected'>
type Renderer = () => Promise<Pick<typeof import('../lib/render'), 'openPdf'>>

function failure(kind: PreviewProblem, dimensions?: string) {
  return { kind, message: problems[kind], dimensions }
}

// Never feed markup, a claimed image type alone, or an unchecked image size to
// a decoder. Accept only the common raster headers we can bound before decode.
function rasterSize(header: ArrayBuffer, type: string) {
  const head = String.fromCharCode(...new Uint8Array(header).subarray(0, 12))
  const format = type === 'image/png' && head.startsWith('\x89PNG\r\n\x1a\n') ? 'PNG'
    : type === 'image/jpeg' && head.startsWith('\xff\xd8\xff') ? 'JPEG'
    : type === 'image/webp' && head.startsWith('RIFF') && head.startsWith('WEBP', 8) ? 'WebP' : undefined
  return format && imageDimensions(format, header)
}

async function preview(file: PreviewFile, signal: AbortSignal, renderer: Renderer) {
  signal.throwIfAborted()
  const { blob, type } = file
  if (file.protected) return failure('protected')
  if (!blob.size) return failure('empty')
  if (!isPdf(file) && /^(text\/(plain|csv|markdown|tab-separated-values|json)|application\/(json|csv))(;|$)/.test(type)) {
    const bytes = await abortable(blob.slice(0, excerpt).arrayBuffer(), signal)
    const more = blob.size > excerpt
    let text: string
    // A partial final code point at the byte limit isn't invalid UTF-8.
    try { text = new TextDecoder('utf-8', { fatal: true }).decode(bytes, { stream: more }) }
    catch { return failure('encoding') }
    if (text.includes('\0')) return failure('encoding')
    return h('div', { 'data-i18n': true }, more ? 'Text excerpt' : 'Plain text', more ? ' · ' : null, more ? 'First 4 KiB only.' : null,
      h('pre', { tabindex: 0, dir: 'auto', translate: 'no' }, text))
  }
  if (!isPdf(file) && !['image/jpeg', 'image/png', 'image/webp'].includes(type)) return failure('unsupported')
  if (blob.size > 16 * MiB) return failure('large')
  const header = await abortable(blob.slice(0, 64 * 1024).arrayBuffer(), signal)
  signal.throwIfAborted()
  if (isPdf(file)) {
    if (String.fromCharCode(...new Uint8Array(header).subarray(0, 5)) !== '%PDF-') return failure('unreadable')
    const modules = await abortable(Promise.all([renderer(), import('../lib/page-match-render')]), signal)
      .catch(() => undefined)
    signal.throwIfAborted()
    if (!modules) return failure('renderer')
    const [{ openPdf }, { pageSize, reviewCanvas }] = modules
    const bytes = new Uint8Array(await abortable(blob.arrayBuffer(), signal))
    const doc = await openPdf(bytes, undefined, signal)
    try {
      // Owner-only protection can open without a password prompt.
      if (doc.getPermissions && await abortable(doc.getPermissions(), signal) !== null) return failure('protected')
      // The page is cached by pdf.js and cleaned up by reviewCanvas.
      const { width, height } = pageSize(await abortable(doc.getPage(1), signal))
      const canvas = await reviewCanvas(doc, 1, edge, signal)
      return h('div', {}, canvas, h('span', { 'data-i18n': true }, `Page 1 of ${doc.numPages}`),
        ` · ${Math.round(width)} × ${Math.round(height)} pt`)
    } finally { void doc.loadingTask.destroy().catch(() => {}) }
  }
  const bounds = rasterSize(header, type)
  if (!bounds) return failure('unreadable')
  try { size(bounds.width, bounds.height) }
  catch { return failure('dimensions', `${bounds.width} × ${bounds.height} px`) }
  const image = await bitmap(blob, signal)
  try {
    signal.throwIfAborted()
    const src = size(image.width, image.height)
    const dest = contain(src, { width: edge, height: edge }, false)
    const { canvas } = draw(image, { ...src, x: 0, y: 0 }, { width: Math.max(1, dest.width), height: Math.max(1, dest.height) })
    canvas.setAttribute('role', 'img')
    canvas.setAttribute('aria-label', 'Image preview')
    return h('div', {}, canvas, `${src.width} × ${src.height} px`)
  } finally { image.close() }
}

// A single preview owns only its rendered content. Home can borrow this path
// with the original File as the blob, without creating a workspace entry.
export async function previewFile(file: PreviewFile, signal: AbortSignal, renderer: Renderer = () => import('../lib/home-preview-pdf')) {
  const result = await preview(file, signal, renderer).catch(error => {
    if (error instanceof EncryptedPdfError || error instanceof WrongPasswordError) return failure('protected')
    if (error instanceof MissingResourceError) return failure('renderer')
    return failure('unreadable')
  })
  if ('kind' in result) return result
  const release = () => {
    for (const canvas of result.querySelectorAll('canvas')) canvas.width = canvas.height = 0
    result.replaceChildren()
  }
  // A render can finish between abort and this continuation.
  if (signal.aborted) release()
  else signal.addEventListener('abort', release, { once: true })
  return { kind: 'ready' as const, content: result }
}

export async function reviewFiles(files: KeptFile[], root: HTMLElement, signal: AbortSignal, renderer: Renderer) {
  const pair = h('div', { class: 'workspace-pair' })
  const status = h('p', { role: 'status', 'aria-live': 'polite' }, 'Preparing preview…')
  root.replaceChildren(status, pair)
  signal.addEventListener('abort', () => pair.replaceChildren(), { once: true })
  // Decode one at a time. A stale render can never attach to its replacement.
  for (const file of files) {
    const result = await previewFile(file, signal, renderer)
    if (signal.aborted) return
    pair.append(h('figure', {}, h('figcaption', {}, h('bdi', {}, file.name),
      ` · ${file.original ? 'Original' : 'Result'} · ${file.size} bytes`),
      result.kind === 'ready' ? result.content : result.message))
  }
  if (files.length === 1) {
    status.textContent = 'Preview'
    return
  }
  status.textContent = 'Comparing bytes…'
  const difference = await compare({ files: files.map(f => new File([f.blob], f.name)), signal, progress: () => {} })
    .catch(() => 'Could not compare file contents.')
  if (!signal.aborted) status.textContent = difference
}
