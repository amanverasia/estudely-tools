import { abortable } from '../lib/abortable'
import { context, encode } from './pixels'

// Both plots and QR codes need an opaque, printable background. Keep the
// canvas detached and release its backing store before starting another PNG.
export async function renderPng(width: number, height: number, signal: AbortSignal,
  paint: (ctx: CanvasRenderingContext2D) => void) {
  signal.throwIfAborted()
  const ctx = context(width, height, true)
  try {
    paint(ctx)
    return await abortable(encode(ctx.canvas, 'png'), signal)
  } finally { ctx.canvas.width = ctx.canvas.height = 0 }
}
