// Draws watermark text with the browser's own text engine (Canvas 2D), which
// shapes Devanagari, Arabic, CJK etc. using the visitor's installed fonts, and
// returns a transparent PNG for the worker to embed. No fonts are shipped and
// nothing leaves the browser. Main thread only (needs a DOM canvas).
import { ValidationError } from './errors'
import type { TextImage } from './pdf-stamp' // type only: pdf-lib stays out of the main bundle
import { STAMP_RGB, type StampColor } from './stamp-colors'
import { isWinAnsiText } from './winansi'
import { TARGET_SCALE } from './stamp-image-scale'

export const FONT_STACK = '"Noto Sans", "Noto Sans Devanagari", system-ui, "Segoe UI", "Helvetica Neue", Arial, sans-serif'
export { TARGET_SCALE }
export const MAX_PIXELS = 8_000_000
export const MAX_DIM = 16_384
const MIN_SCALE = 0.25

// Pure: single-line text. Newlines and tabs become spaces, runs collapse.
export function toSingleLine(text: string): string {
  return text.replace(/\s+/g, ' ').trim()
}

// Pure: the factor (<= 1) by which a w x h canvas must shrink to stay within
// the pixel and dimension caps. 1 means it already fits.
export function shrinkFactor(w: number, h: number, maxPixels = MAX_PIXELS, maxDim = MAX_DIM): number {
  if (!(w > 0) || !(h > 0)) return 1
  return Math.min(1, Math.sqrt(maxPixels / (w * h)), maxDim / w, maxDim / h)
}

// Pure: the distinct characters worth checking for a glyph. Basic Latin is always
// present; whitespace, controls, combining marks and joiners have no glyph of
// their own (a mark alone draws as a dotted circle), so they are skipped.
export function glyphsToCheck(text: string): string[] {
  const out = new Set<string>()
  for (const ch of text) {
    if (isWinAnsiText(ch) || /[\s\p{Cc}\p{Cf}\p{M}]/u.test(ch)) continue
    out.add(ch)
  }
  return [...out]
}

// Pure: a character is missing when it draws nothing, or exactly what a
// never-assigned code point draws (the font's empty box, "tofu").
export function isMissingGlyph(pixels: ArrayLike<number>, sentinelPixels: ArrayLike<number>): boolean {
  let blank = true, same = pixels.length === sentinelPixels.length
  for (let i = 0; i < pixels.length; i++) {
    if (pixels[i]) blank = false
    if (same && pixels[i] !== sentinelPixels[i]) same = false
  }
  return blank || same
}

const PROBE = 48
const probeCache = new Map<string, boolean>()
// Best effort: Canvas cannot say which font drew a character, so compare its
// pixels with those of an unassigned code point. Colour emoji and fonts with no
// "missing" box can slip through; a false alarm is possible but unlikely.
function findMissing(text: string, weight: number): string[] {
  const chars = glyphsToCheck(text)
  if (!chars.length) return []
  const probe = document.createElement('canvas')
  probe.width = probe.height = PROBE
  const c = probe.getContext('2d', { willReadFrequently: true })
  if (!c) return []
  const alpha = (ch: string) => {
    c.clearRect(0, 0, PROBE, PROBE)
    c.font = `${weight} 32px ${FONT_STACK}`
    c.textBaseline = 'alphabetic'
    c.fillStyle = '#000'
    c.fillText(ch, 4, 36)
    const d = c.getImageData(0, 0, PROBE, PROBE).data
    const a = new Uint8Array(PROBE * PROBE)
    for (let i = 0; i < a.length; i++) a[i] = d[i * 4 + 3]!
    return a
  }
  let tofu: Uint8Array | null = null
  const missing: string[] = []
  for (const ch of chars) {
    const key = `${weight}|${ch}`
    let bad = probeCache.get(key)
    if (bad === undefined) {
      try { bad = isMissingGlyph(alpha(ch), tofu ??= alpha('\u{10FFFF}')) } catch { bad = false }
      probeCache.set(key, bad)
    }
    if (bad) missing.push(ch)
  }
  return missing
}

export interface Metrics { left: number; right: number; ascent: number; descent: number }

// Pure: canvas size and draw origin for measured glyph bounds (all in px at
// the same scale), with padding so antialiasing and overshoot are not clipped.
export function planCanvas(m: Metrics, fontPx: number) {
  const pad = Math.ceil(fontPx * 0.12) + 2
  const width = Math.max(1, Math.ceil(m.left + m.right + 2 * pad))
  const height = Math.max(1, Math.ceil(m.ascent + m.descent + 2 * pad))
  return { width, height, x: pad + m.left, y: pad + m.ascent }
}

export async function renderTextPng(text: string, opts: {
  fontSizePt: number
  color: StampColor | readonly [number, number, number]
  weight?: 400 | 700
  preserveSpacing?: boolean
}): Promise<TextImage & { scale: number; clamped: boolean; missing: string[]; originXPt: number; baselinePt: number }> {
  const line = opts.preserveSpacing ? text : toSingleLine(text)
  if (!line) throw new ValidationError('Enter the watermark text.')
  const canvas = document.createElement('canvas')
  const ctx = canvas.getContext('2d')
  if (!ctx) throw new ValidationError('Your browser can’t draw this text. Try a different browser.')

  const weight = opts.weight ?? 700
  const measure = (scale: number) => {
    const fontPx = opts.fontSizePt * scale
    ctx.font = `${weight} ${fontPx}px ${FONT_STACK}`
    const t = ctx.measureText(line)
    return { fontPx, plan: planCanvas({ left: t.actualBoundingBoxLeft, right: t.actualBoundingBoxRight, ascent: t.actualBoundingBoxAscent, descent: t.actualBoundingBoxDescent }, fontPx) }
  }

  let scale = TARGET_SCALE
  let { fontPx, plan } = measure(scale)
  for (let i = 0; i < 4; i++) {
    const k = shrinkFactor(plan.width, plan.height)
    if (k >= 1) break
    scale = Math.max(MIN_SCALE, scale * k * 0.98)
    ;({ fontPx, plan } = measure(scale))
  }
  if (shrinkFactor(plan.width, plan.height) < 1) throw new ValidationError('This text is too long to draw at this size. Use fewer characters or a smaller size.')

  canvas.width = plan.width
  canvas.height = plan.height
  // Resizing resets the context state, so set the font again before drawing.
  ctx.font = `${weight} ${fontPx}px ${FONT_STACK}`
  ctx.textBaseline = 'alphabetic'
  ctx.textAlign = 'left'
  const [r, g, b] = typeof opts.color === 'string' ? STAMP_RGB[opts.color] : opts.color
  ctx.fillStyle = `rgb(${Math.round(r * 255)}, ${Math.round(g * 255)}, ${Math.round(b * 255)})`
  ctx.clearRect(0, 0, plan.width, plan.height)
  ctx.fillText(line, plan.x, plan.y)

  const blob = await new Promise<Blob | null>(res => canvas.toBlob(res, 'image/png'))
  if (!blob) throw new ValidationError('Your browser couldn’t draw this text as a picture. Try a different browser.')
  const png = new Uint8Array(await blob.arrayBuffer())
  return { png, widthPt: plan.width / scale, heightPt: plan.height / scale, originXPt: plan.x / scale, baselinePt: plan.y / scale, scale, clamped: scale < TARGET_SCALE, missing: findMissing(line, weight) }
}
