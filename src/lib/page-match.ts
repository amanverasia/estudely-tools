import { CancelledError, ValidationError } from './errors'

// Bound both the page fingerprints and the quadratic work that uses them.
export const MAX_MATCH_PAGES = 200
const GRID = 32
const SHINGLES = 128

export interface Raster { width: number; height: number; data: Uint8ClampedArray }
export interface PageSize { width: number; height: number }
export interface PageKey { text?: ReturnType<typeof textKey>; visual?: VisualKey }
export interface PagePair { original?: number; revised?: number } // one-based; a gap means added or removed
export interface VisualKey extends PageSize {
  hash: number
  colours: Float32Array
  pattern: Float32Array
  contrast: number
}

export function checkCancelled(signal: AbortSignal) {
  if (signal.aborted) throw new CancelledError()
}

// Awaiting a cached page need not give the browser a turn to deliver Cancel.
export function matchCheckpoint(signal: AbortSignal) {
  let lastYield = performance.now()
  return async () => {
    if (performance.now() - lastYield >= 16) {
      await new Promise(resolve => setTimeout(resolve, 0))
      lastYield = performance.now()
    }
    checkCancelled(signal)
  }
}

const mix = (hash: number, value: number) => Math.imul(hash ^ value, 16777619)

// A small, deterministic sample of character shingles works across scripts and
// tolerates changed line breaks, headers and page numbers. Only used to pair
// pages: the line diff still examines the original text, including case.
export function textKey(text: string) {
  const middle = Math.floor(text.length / 2)
  const sample = text.length <= 12_288 ? text
    : `${text.slice(0, 4096)} ${text.slice(middle - 2048, middle + 2048)} ${text.slice(-4096)}`
  const s = sample.normalize('NFKC').toLowerCase().replace(/\s+/g, ' ').trim()
  if (!s) return
  let hash = 2166136261
  const seen = new Set<number>()
  for (let i = 0; i < s.length; i++) {
    hash = mix(hash, s.charCodeAt(i))
    if (i < 3) continue
    let part = 2166136261
    for (let j = i - 3; j <= i; j++) part = mix(part, s.charCodeAt(j))
    seen.add(part)
  }
  return { hash, length: s.length, shingles: Uint32Array.from(seen).sort().slice(0, SHINGLES) }
}

function textScore(a: NonNullable<PageKey['text']>, b: NonNullable<PageKey['text']>) {
  if (a.hash === b.hash && a.length === b.length) return 16
  const x = a.shingles, y = b.shingles
  let i = 0, j = 0, common = 0
  while (i < x.length && j < y.length) {
    if (x[i] === y[j]) { i++; j++; common++ }
    else if (x[i]! < y[j]!) i++
    else j++
  }
  const similarity = 2 * common / Math.max(1, x.length + y.length)
  return similarity >= 0.78 ? 6 : similarity >= 0.5 ? 3 : 0
}

// Pool RGB into an equal-area grid. Subtract each channel's mean so that
// shared margins (including dark backgrounds) don't dominate sparse pages.
// The quick hash is an alignment hint and a duplicate *prefilter* only.
export function visualKey({ width, height, data }: Raster, size: PageSize): VisualKey {
  if (width < 1 || height < 1 || data.length !== width * height * 4) throw new ValidationError('A page image is incomplete.')
  const colours = new Float32Array(3)
  const pattern = new Float32Array(GRID * GRID * 3)
  let hash = 2166136261
  for (let row = 0; row < GRID; row++) {
    const y0 = Math.floor(row * height / GRID)
    const y1 = Math.max(y0 + 1, Math.floor((row + 1) * height / GRID))
    for (let col = 0; col < GRID; col++) {
      const x0 = Math.floor(col * width / GRID)
      const x1 = Math.max(x0 + 1, Math.floor((col + 1) * width / GRID))
      const k = (row * GRID + col) * 3
      let red = 0, green = 0, blue = 0
      for (let y = y0; y < y1; y++) {
        for (let x = x0; x < x1; x++) {
          const i = (y * width + x) * 4
          const r = data[i]!, g = data[i + 1]!, b = data[i + 2]!
          hash = mix(hash, (r << 16) | (g << 8) | b)
          red += r; green += g; blue += b
        }
      }
      const pixels = (x1 - x0) * (y1 - y0)
      pattern[k] = red / pixels
      pattern[k + 1] = green / pixels
      pattern[k + 2] = blue / pixels
      for (let c = 0; c < 3; c++) colours[c] = colours[c]! + pattern[k + c]! / (GRID * GRID)
    }
  }
  let contrast = 0
  for (let i = 0; i < pattern.length; i++) {
    pattern[i] = pattern[i]! - colours[i % 3]!
    contrast += Math.abs(pattern[i]!)
  }
  return { width: size.width, height: size.height, hash, colours, pattern, contrast }
}

function sameKey(a: VisualKey, b: VisualKey) {
  return a.width === b.width && a.height === b.height && a.hash === b.hash && a.contrast === b.contrast &&
    a.colours.every((v, i) => v === b.colours[i])
}

function visualSimilarity(a: VisualKey, b: VisualKey) {
  const aspectRatio = (a.width / a.height) / (b.width / b.height)
  if (aspectRatio < 0.97 || aspectRatio > 1.03) return 0
  let colour = 0
  for (let i = 0; i < 3; i++) colour = Math.max(colour, Math.abs(a.colours[i]! - b.colours[i]!))
  const contrast = a.contrast + b.contrast
  let difference = 0
  for (let i = 0; i < a.pattern.length; i++) {
    difference += Math.abs(a.pattern[i]! - b.pattern[i]!)
    if (difference > contrast * 0.2) return 0
  }
  return 1 - Math.max(colour / 255, contrast ? difference / contrast : 0)
}

// At most one suggestion per later page. Prefer the earliest identical
// rendering over any number of nearby lookalikes. Verify it before showing it.
export function duplicateCandidate(previous: VisualKey[], page: VisualKey) {
  const exact = previous.findIndex(other => sameKey(other, page))
  if (exact >= 0) return { index: exact, verify: true }
  let best = -1, score = 0
  for (const [index, other] of previous.entries()) {
    const similarity = visualSimilarity(other, page)
    if (similarity >= 0.92 && similarity > score) { best = index; score = similarity }
  }
  if (best >= 0) return { index: best, verify: false }
}

export function samePixels(a: Raster, b: Raster) {
  if (a.width !== b.width || a.height !== b.height || a.data.length !== b.data.length || a.data.length !== a.width * a.height * 4) return false
  for (let i = 0; i < a.data.length; i++) if (a.data[i] !== b.data[i]) return false
  return true
}

function matchScore(a: PageKey, b: PageKey) {
  const text = a.text && b.text ? textScore(a.text, b.text) : undefined
  if (!a.visual || !b.visual) return text ?? 0
  const identical = sameKey(a.visual, b.visual)
  const similarity = identical ? 1 : visualSimilarity(a.visual, b.visual)
  const visual = identical ? 16 : similarity >= 0.92 ? 6 : similarity >= 0.8 ? 3 : 0
  if (text === undefined) return visual
  // A recurring text header on scans, or identical stationery under different
  // text, should not outvote a page where both signals agree.
  return text === 16 && visual === 16 ? 32 : Math.round(0.6 * text + 0.4 * visual)
}

// Global, order-preserving alignment. A small base reward for pairing keeps
// unrelated replacements together. Prefer the diagonal on a tie, so repeated
// or unrecognisable pages default to position rather than inventing shifts.
export async function alignPages(a: PageKey[], b: PageKey[], signal: AbortSignal): Promise<PagePair[]> {
  checkCancelled(signal)
  if (Math.max(a.length, b.length) > MAX_MATCH_PAGES) throw new ValidationError('Too many pages for smart matching.')
  const stride = b.length + 1
  const scores = new Uint16Array((a.length + 1) * stride)
  const diagonal = new Uint8Array(scores.length)
  const checkpoint = matchCheckpoint(signal)
  for (let i = a.length - 1; i >= 0; i--) {
    await checkpoint()
    for (let j = b.length - 1; j >= 0; j--) {
      const k = i * stride + j
      const pair = scores[k + stride + 1]! + 2 + matchScore(a[i]!, b[j]!)
      const gap = Math.max(scores[k + stride]!, scores[k + 1]!)
      scores[k] = Math.max(pair, gap)
      if (pair >= gap) diagonal[k] = 1
    }
  }
  const rows: PagePair[] = []
  let i = 0, j = 0
  while (i < a.length || j < b.length) {
    const k = i * stride + j
    if (diagonal[k]) rows.push({ original: ++i, revised: ++j })
    else if (j === b.length || (i < a.length && scores[k + stride]! >= scores[k + 1]!)) rows.push({ original: ++i })
    else rows.push({ revised: ++j })
  }
  return rows
}
