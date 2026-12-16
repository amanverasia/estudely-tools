import { CancelledError, ValidationError } from '../lib/errors'
import { MiB } from '../lib/file-limits'
import { type Box, bitmap, contain, context, cover, encode, pixels } from './pixels'
import type { PhotoFrame, SheetPlan } from './print-sheets-layout'
import type { SheetJob } from './print-sheets-pdf'
import type { Run } from './types'

// bitmap() gives us the browser's oriented pixels. Work in physical units
// even when drawing the JPEG: rounded pixel counts must not change the crop.
function drawPhoto(g: CanvasRenderingContext2D, src: ImageBitmap, box: Box, mode: PhotoFrame['mode']) {
  if (mode === 'crop') {
    const area = cover(src, box.width / box.height)
    g.drawImage(src, area.x, area.y, area.width, area.height, box.x, box.y, box.width, box.height)
  } else {
    const area = contain(src, box)
    g.drawImage(src, box.x + area.x, box.y + area.y, area.width, area.height)
  }
}

export async function paintPreview(canvas: HTMLCanvasElement, plan: SheetPlan, page: number, files: File[], signal: AbortSignal) {
  canvas.width = Math.round(plan.width * 5)
  canvas.height = Math.round(plan.height * 5)
  const g = canvas.getContext('2d')
  if (!g) throw new ValidationError('Could not draw a preview. Try closing other tabs.')
  g.scale(canvas.width / plan.width, canvas.height / plan.height)
  g.fillStyle = '#fff'
  g.fillRect(0, 0, plan.width, plan.height)
  g.fillStyle = '#000'
  let source: ImageBitmap | undefined, index = -1
  try {
    for (const m of plan.pages[page]!.marks) {
      if (m.kind === 'photo') {
        // Copies of each photo are contiguous; keep only one decode alive.
        if (index !== m.index) {
          source?.close()
          source = undefined
          index = m.index
          source = await bitmap(files[index]!, signal)
          signal.throwIfAborted()
        }
        drawPhoto(g, source!, m, plan.frame!.mode)
      } else if (m.kind === 'text') {
        g.font = `${m.bold ? 'bold ' : ''}${m.size}px Helvetica, Arial, sans-serif`
        g.textAlign = m.align
        g.fillText(m.value, m.x, m.y)
      } else {
        const shade = Math.round(m.grey * 255)
        g.strokeStyle = `rgb(${shade},${shade},${shade})`
        g.lineWidth = m.stroke
        g.beginPath()
        if (m.kind === 'bubble') g.arc(m.x, m.y, m.radius, 0, Math.PI * 2)
        else if (m.kind === 'box') g.rect(m.x, m.y, m.width, m.height)
        else { g.moveTo(m.x, m.y); g.lineTo(m.end, m.y) }
        g.stroke()
      }
    }
  } finally { source?.close() }
}

async function preparePhotos(frame: PhotoFrame, { files, signal, progress }: Run) {
  const photos: ArrayBuffer[] = []
  let size = 0
  for (const [index, file] of files.entries()) {
    progress(`Preparing photo ${index + 1} of ${files.length}…`, index, files.length)
    const src = await bitmap(file, signal)
    let canvas: HTMLCanvasElement | undefined
    try {
      const g = context(pixels(frame.width), pixels(frame.height), true)
      canvas = g.canvas
      g.scale(canvas.width / frame.width, canvas.height / frame.height)
      drawPhoto(g, src, { ...frame, x: 0, y: 0 }, frame.mode)
      const jpeg = await encode(canvas, 'jpeg', 0.95)
      signal.throwIfAborted()
      size += jpeg.size
      if (size > 64 * MiB) throw new ValidationError('The prepared photos exceed 64 MiB. Try fewer photos in one batch.')
      photos.push(await jpeg.arrayBuffer())
    } finally {
      src.close()
      if (canvas) canvas.width = 0
    }
  }
  return photos
}

export async function exportSheets(plan: SheetPlan, ctx: Run) {
  const { signal } = ctx
  const photos = plan.frame ? await preparePhotos(plan.frame, ctx) : []
  signal.throwIfAborted()
  ctx.progress('Building PDF…')
  const worker = new Worker(new URL('./print-sheets.worker.ts', import.meta.url), { type: 'module', name: 'print-sheets' })
  let abort: () => void
  try {
    return await new Promise<Uint8Array>((resolve, reject) => {
      abort = () => reject(new CancelledError())
      signal.addEventListener('abort', abort, { once: true })
      worker.onerror = event => {
        event.preventDefault()
        reject(new ValidationError('The PDF writer did not start. Reload the page and try again.'))
      }
      worker.onmessage = ({ data }: MessageEvent<Uint8Array | null>) => {
        if (data) resolve(data)
        else reject(new ValidationError('Could not build this PDF. Try fewer pages.'))
      }
      worker.postMessage({ plan, photos } satisfies SheetJob, photos)
    })
  } finally {
    signal.removeEventListener('abort', abort!)
    worker.terminate()
  }
}
