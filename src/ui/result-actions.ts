import { h } from '../dom'
import type { OutputFile } from '../job/task'
import { abortable } from '../lib/abortable'

const PNG = 'image/png'

function canCopy(file: OutputFile) {
  if (!file.size || file.blob.type !== file.type) return false
  if (file.type !== PNG && (!['image/jpeg', 'image/webp'].includes(file.type) ||
    typeof createImageBitmap !== 'function' || typeof HTMLCanvasElement.prototype.toBlob !== 'function')) return false
  try {
    return typeof navigator.clipboard?.write === 'function' && typeof ClipboardItem === 'function' &&
      (typeof ClipboardItem.supports !== 'function' || ClipboardItem.supports(PNG))
  } catch { return false }
}

async function convert(blob: Blob, signal: AbortSignal) {
  const { bitmap, context, encode } = await import('../utilities/pixels')
  signal.throwIfAborted()
  const image = await bitmap(blob, signal)
  let canvas: HTMLCanvasElement | undefined
  try {
    signal.throwIfAborted()
    // Reuse the image tools' side and pixel limits. Keep WebP transparency.
    const g = context(image.width, image.height)
    canvas = g.canvas
    g.drawImage(image, 0, 0)
    return await abortable(encode(canvas, 'png'), signal)
  } finally {
    image.close()
    if (canvas) canvas.width = canvas.height = 0
  }
}

async function copyImage(file: OutputFile, signal?: AbortSignal) {
  const active = new AbortController()
  const stop = () => active.abort()
  signal?.addEventListener('abort', stop, { once: true })
  try {
    // WebKit needs write() in the click turn. Give it a promised PNG rather
    // than awaiting conversion. Observe both promises even if the constructor
    // throws or permission is denied before the browser reads the item.
    const png = file.type === PNG ? file.blob : convert(file.blob, active.signal)
    const write = async () => navigator.clipboard.write([new ClipboardItem({ [PNG]: png })])
    await Promise.all([png, write()])
    return 'Image copied.'
  } catch (e) {
    const name = (e as Error | null)?.name
    if (name === 'AbortError') return 'Copy cancelled.'
    if (name === 'NotAllowedError' || name === 'SecurityError') return 'Allow clipboard access or download the image.'
    return 'Couldn’t copy this image. Try a smaller PNG or download it.'
  } finally {
    signal?.removeEventListener('abort', stop)
    stop()
  }
}

function shareData(file: OutputFile) {
  try {
    if (typeof navigator.share !== 'function' || typeof navigator.canShare !== 'function') return
    const data = { files: [new File([file.blob], file.name, { type: file.type })] }
    if (navigator.canShare(data)) return data
  } catch { /* A failed probe must not prevent rendering the download. */ }
}

async function shareFile(file: OutputFile) {
  // The name may have changed since render. Probe and share that exact File
  // in the same user gesture, without any page title, URL or other results.
  const data = shareData(file)
  if (data) {
    try {
      await navigator.share(data)
      return 'Share sheet opened.'
    } catch (e) {
      if ((e as Error | null)?.name === 'AbortError') return 'Sharing cancelled.'
    }
  }
  return 'Couldn’t share this file. Download it and share it from your device.'
}

export function resultActions(file: OutputFile, signal?: AbortSignal): HTMLElement | null {
  if (signal?.aborted || globalThis.isSecureContext === false) return null
  const copy = canCopy(file)
  const share = !!shareData(file)
  if (!copy && !share) return null

  const status = h('span', { class: 'blurb', role: 'status', 'aria-live': 'polite' })
  const buttons: HTMLButtonElement[] = []
  function add(label: string, run: () => Promise<string>) {
    const button = h('button', { type: 'button' }, label)
    button.addEventListener('click', async () => {
      // Keep focus on the initiating control while the browser handles the request.
      if (button.hasAttribute('aria-disabled')) return
      for (const b of buttons) b.setAttribute('aria-disabled', 'true')
      status.textContent = ''
      const message = await run()
      if (signal?.aborted) return
      for (const b of buttons) b.removeAttribute('aria-disabled')
      status.textContent = message
    }, { signal })
    buttons.push(button)
  }
  if (copy) add('Copy image', () => copyImage(file, signal))
  if (share) add('Share', () => shareFile(file))
  return h('span', { class: 'result-actions' }, ...buttons, status)
}
