import type { ImageInput } from './pdf-images'
import type { TextImage } from './pdf-stamp'

// Pure editor state helpers (no DOM, no pdf-lib): element geometry, hit
// testing, move/resize and the undo history. Coordinates are displayed-page
// points as defined in editor-ops.ts (origin top-left, y down).

export type EditorColor = 'ink' | 'gray' | 'red' | 'blue' | 'green' | 'yellow' | 'orange'
export const EDITOR_COLORS: EditorColor[] = ['ink', 'gray', 'red', 'blue', 'green', 'yellow', 'orange']
export const EDITOR_RGB: Record<EditorColor, readonly [number, number, number]> = {
  ink: [0.11, 0.11, 0.1],
  gray: [0.45, 0.45, 0.45],
  red: [0.76, 0.25, 0.05],
  blue: [0.17, 0.3, 0.49],
  green: [0.12, 0.48, 0.22],
  yellow: [0.95, 0.8, 0.12],
  orange: [0.9, 0.45, 0.06],
}
// CSS hex for the editor preview (main thread only; the worker uses EDITOR_RGB).
export const EDITOR_HEX: Record<EditorColor, string> = {
  ink: '#1c1b19', gray: '#737373', red: '#c2410c', blue: '#2b4c7e',
  green: '#1f7a38', yellow: '#f2cc1f', orange: '#e6730f',
}

export interface EditorPoint { x: number; y: number }
export type EditorLineImage = TextImage & { originXPt?: number; baselinePt?: number }

// x,y,width,height: displayed box. Text: x,y is the top-left of the text box
// and the baseline of the first line sits fontSize points below y. angle is
// counter-clockwise as displayed, in degrees. textImage (a pre-rendered
// picture of the text, see stamp-image.ts) replaces vector text for scripts
// the built-in font cannot draw; it is centred on the box.
export interface EditorTextElement {
  id: string; kind: 'text'; page: number; x: number; y: number; width: number; height: number
  text: string; fontSize: number; bold: boolean; color: EditorColor; opacity: number; angle: number
  textImage?: TextImage
  // Per-line pictures, in line order. A missing entry is a blank line or
  // selectable Helvetica text. When both are present textImages wins.
  textImages?: (EditorLineImage | undefined)[]
}
export interface EditorImageElement {
  id: string; kind: 'image'; page: number; x: number; y: number; width: number; height: number
  image: ImageInput; opacity: number; angle: number
}
// Line/arrow: (x,y) to (x+width, y+height) as displayed; width/height may be
// negative to keep the direction. Rect/ellipse: the box. fill is null for an
// outline only.
export interface EditorShapeElement {
  id: string; kind: 'shape'; page: number; x: number; y: number; width: number; height: number
  shape: 'rect' | 'ellipse' | 'line' | 'arrow'; stroke: EditorColor; fill: EditorColor | null
  strokeWidth: number; opacity: number; angle: number
}
export interface EditorFreehandElement {
  id: string; kind: 'freehand'; page: number; points: EditorPoint[]
  stroke: EditorColor; strokeWidth: number; opacity: number
}
export interface EditorHighlightElement {
  id: string; kind: 'highlight'; page: number; x: number; y: number; width: number; height: number
  color: EditorColor; opacity: number
}
export type EditorElement = EditorTextElement | EditorImageElement | EditorShapeElement | EditorFreehandElement | EditorHighlightElement

export const MAX_EDITOR_ELEMENTS = 2000
export const MAX_FREEHAND_POINTS = 5000

// Visual (displayed-page) placement for an image watermark.
export type ImagePlacement =
  | 'top-left' | 'top-center' | 'top-right'
  | 'middle-left' | 'center' | 'middle-right'
  | 'bottom-left' | 'bottom-center' | 'bottom-right'
// widthPct: image width as a percentage of the displayed page width (aspect
// kept). margin: points from the nearest edge(s) for edge/corner placements
// (ignored for centre placements). angle: counter-clockwise as displayed.
export interface ImageWatermarkOptions {
  placement: ImagePlacement; widthPct: number; margin: number; opacity: number; angle: number
  pages?: number[] /* 0-based; default every page */
}

// Treat tabs consistently in the browser and the built-in PDF font.
export const editorLines = (text: string) => text.replace(/\r\n?/g, '\n').replace(/\t/g, '    ').split('\n')
export const EDITOR_LEADING = 1.25

export interface PageSize { width: number; height: number }
export interface BoxEl { x: number; y: number; width: number; height: number }

function rawBox(el: EditorElement): BoxEl {
  if (el.kind === 'freehand') {
    const xs = el.points.map(p => p.x), ys = el.points.map(p => p.y)
    const x0 = Math.min(...xs), y0 = Math.min(...ys)
    return { x: x0, y: y0, width: Math.max(...xs) - x0, height: Math.max(...ys) - y0 }
  }
  // Line/arrow keep their direction in width/height; normalize for display.
  return {
    x: el.width < 0 ? el.x + el.width : el.x,
    y: el.height < 0 ? el.y + el.height : el.y,
    width: Math.abs(el.width),
    height: Math.abs(el.height),
  }
}

// Both the HTML preview and the PDF rotate text about the first baseline,
// and images about their centre. Positive angles turn counter-clockwise.
export function rotationOrigin(el: EditorTextElement | EditorImageElement): EditorPoint {
  return el.kind === 'text'
    ? { x: el.x, y: el.y + el.fontSize }
    : { x: el.x + el.width / 2, y: el.y + el.height / 2 }
}

export function rotatePoint(p: EditorPoint, origin: EditorPoint, degrees: number): EditorPoint {
  const a = degrees * Math.PI / 180
  const dx = p.x - origin.x
  const dy = p.y - origin.y
  return {
    x: origin.x + dx * Math.cos(a) + dy * Math.sin(a),
    y: origin.y + dy * Math.cos(a) - dx * Math.sin(a),
  }
}

export function elementBox(el: EditorElement): BoxEl {
  const b = rawBox(el)
  if ((el.kind !== 'text' && el.kind !== 'image') || !el.angle) return b
  const center = rotatePoint({ x: b.x + b.width / 2, y: b.y + b.height / 2 }, rotationOrigin(el), el.angle)
  const angle = el.angle * Math.PI / 180
  const c = Math.abs(Math.cos(angle)), s = Math.abs(Math.sin(angle))
  const width = b.width * c + b.height * s
  const height = b.width * s + b.height * c
  return { x: center.x - width / 2, y: center.y - height / 2, width, height }
}

function distToSegment(p: EditorPoint, a: EditorPoint, b: EditorPoint): number {
  const dx = b.x - a.x, dy = b.y - a.y
  const len2 = dx * dx + dy * dy
  const t = len2 ? Math.min(1, Math.max(0, ((p.x - a.x) * dx + (p.y - a.y) * dy) / len2)) : 0
  return Math.hypot(p.x - (a.x + t * dx), p.y - (a.y + t * dy))
}

// Topmost element on `page` under `pt` (later elements are on top), or null.
// Strokes match within `tolerance` points. On touch screens, tiny boxes
// have a minimum target, but an exact hit still beats that extra padding.
export function hitTest(elements: EditorElement[], page: number, pt: EditorPoint, tolerance = 8, minTarget = 0): EditorElement | null {
  let nearby: EditorElement | null = null
  for (let i = elements.length - 1; i >= 0; i--) {
    const el = elements[i]!
    if (el.page !== page) continue
    if (el.kind === 'freehand') {
      let prev = el.points[0]! // the first, zero-length segment also handles a dot
      for (const point of el.points) {
        const distance = distToSegment(pt, prev, point)
        if (distance <= el.strokeWidth / 2 || (!minTarget && distance <= tolerance)) return el
        if (distance <= tolerance) nearby ??= el
        prev = point
      }
      continue
    }
    if (el.kind === 'shape' && (el.shape === 'line' || el.shape === 'arrow')) {
      const distance = distToSegment(pt, el, { x: el.x + el.width, y: el.y + el.height })
      if (distance <= el.strokeWidth / 2 || (!minTarget && distance <= tolerance)) return el
      if (distance <= tolerance) nearby ??= el
      continue
    }
    const b = rawBox(el)
    const p = (el.kind === 'text' || el.kind === 'image') && el.angle
      ? rotatePoint(pt, rotationOrigin(el), -el.angle) : pt
    if (p.x >= b.x && p.x <= b.x + b.width && p.y >= b.y && p.y <= b.y + b.height) return el
    if (!nearby && minTarget > 0 && Math.abs(p.x - b.x - b.width / 2) <= Math.max(b.width, minTarget) / 2
      && Math.abs(p.y - b.y - b.height / 2) <= Math.max(b.height, minTarget) / 2) nearby = el
  }
  return nearby
}

function clamp(v: number, lo: number, hi: number) { return Math.min(hi, Math.max(lo, v)) }

function translate(el: EditorElement, dx: number, dy: number): EditorElement {
  if (!dx && !dy) return el
  if (el.kind === 'freehand') return { ...el, points: el.points.map(p => ({ x: p.x + dx, y: p.y + dy })) }
  return { ...el, x: el.x + dx, y: el.y + dy }
}

// Moves an element, keeping its box inside the page where it fits.
export function moveElement(el: EditorElement, dx: number, dy: number, page: PageSize): EditorElement {
  const b = elementBox(el)
  // If the element is oversized, the user may still move it to choose
  // which part is visible. Otherwise keep the whole item on the page.
  const offset = (n: number, size: number, span: number, start: number) =>
    clamp(start + n, Math.min(0, span - size), Math.max(0, span - size)) - start
  const mx = offset(dx, b.width, page.width, b.x)
  const my = offset(dy, b.height, page.height, b.y)
  return translate(el, mx, my)
}

export type EditorAlignment = 'left' | 'center' | 'right' | 'top' | 'middle' | 'bottom'
export type LayerMove = 'front' | 'forward' | 'backward' | 'back'
export interface EditorGuides { x?: number; y?: number }

function bounds(boxes: BoxEl[]): BoxEl {
  if (!boxes.length) return { x: 0, y: 0, width: 0, height: 0 }
  const x = Math.min(...boxes.map(b => b.x)), y = Math.min(...boxes.map(b => b.y))
  const width = Math.max(...boxes.map(b => b.x + b.width)) - x
  const height = Math.max(...boxes.map(b => b.y + b.height)) - y
  return { x, y, width, height }
}

// Resolve each axis independently, using the intersection of the allowed
// translations. Clamping each element after the move would squash a group
// at the page edge, especially if one member is wider than the page.
function motionAxis(boxes: BoxEl[], group: BoxEl, page: PageSize, targets: BoxEl[], pos: 'x' | 'y') {
  const size = pos === 'x' ? 'width' : 'height'
  const span = page[size]
  let min = -Infinity, max = Infinity
  for (const b of boxes) {
    const space = span - b[size]
    min = Math.max(min, Math.min(0, space) - b[pos])
    max = Math.min(max, Math.max(0, space) - b[pos])
  }
  // A placed item can be a fraction of a point over the edge through
  // rotation arithmetic. A zero delta must always leave it untouched.
  min = Math.min(min, 0)
  max = Math.max(max, 0)
  const anchors = (b: BoxEl) => [b[pos], b[pos] + b[size] / 2, b[pos] + b[size]]
  const from = anchors(group)
  const to = [0, span / 2, span, ...targets.flatMap(anchors)]
  return (requested: number, tolerance: number) => {
    const delta = clamp(requested, min, max)
    let offset = delta, guide: number | undefined
    if (tolerance > 0) {
      let best = Infinity
      for (const target of to) {
        if (target < 0 || target > span) continue
        for (const start of from) {
          const candidate = target - start
          const distance = Math.abs(candidate - delta)
          if (distance > tolerance || distance >= best || candidate < min || candidate > max) continue
          best = distance
          offset = candidate
          guide = target
        }
      }
    }
    return { offset, guide }
  }
}

// Prepare the geometry once per gesture. Each frame moves from the same
// originals. Only pointer drags pass a tolerance; key nudges stay exact.
export function selectionMotion(items: EditorElement[], page: PageSize, others: EditorElement[] = []) {
  const boxes = items.map(elementBox)
  const group = bounds(boxes)
  const targets = others.map(elementBox)
  const x = motionAxis(boxes, group, page, targets, 'x')
  const y = motionAxis(boxes, group, page, targets, 'y')
  return (dx: number, dy: number, tolerance = 0) => {
    const mx = x(dx, tolerance), my = y(dy, tolerance)
    const moved = items.map(e => translate(e, mx.offset, my.offset))
    return { items: moved, guides: { x: mx.guide, y: my.guide } }
  }
}

// Align individual boxes to their combined bounds, or translate the whole
// selection to the page. All anchors use the actual displayed rotation.
export function alignElements(items: EditorElement[], page: PageSize, how: EditorAlignment, toPage = false): EditorElement[] {
  if (!items.length) return []
  const boxes = items.map(elementBox)
  const group = bounds(boxes)
  const together = toPage || items.length === 1
  const target = together ? { x: 0, y: 0, ...page } : group
  const offset = (b: BoxEl): [number, number] => {
    const x = target.x - b.x, y = target.y - b.y
    switch (how) {
      case 'left': return [x, 0]
      case 'center': return [x + (target.width - b.width) / 2, 0]
      case 'right': return [x + target.width - b.width, 0]
      case 'top': return [0, y]
      case 'middle': return [0, y + (target.height - b.height) / 2]
      case 'bottom': return [0, y + target.height - b.height]
    }
  }
  if (together) return selectionMotion(items, page)(...offset(group)).items
  return items.map((item, i) => moveElement(item, ...offset(boxes[i]!), page))
}

// The array is also the PDF paint order, back to front. Swap only slots
// belonging to this page; selected items never cross one another.
export function reorderLayers(elements: EditorElement[], page: number, ids: ReadonlySet<string>, how: LayerMove): EditorElement[] {
  const stack = elements.filter(e => e.page === page)
  const chosen = (e: EditorElement) => ids.has(e.id)
  if (how === 'front' || how === 'back') {
    const sign = how === 'front' ? 1 : -1
    stack.sort((a, b) => sign * (Number(chosen(a)) - Number(chosen(b))))
  } else {
    const step = how === 'forward' ? 1 : -1
    for (let i = step > 0 ? stack.length - 2 : 1; i >= 0 && i < stack.length; i -= step) {
      const next = i + step
      if (chosen(stack[i]!) && !chosen(stack[next]!)) [stack[i], stack[next]] = [stack[next]!, stack[i]!]
    }
  }
  let i = 0
  return elements.map(e => e.page === page ? stack[i++]! : e)
}

// Resize from the displayed bottom right (the end point for a line/arrow).
// Project the drag onto the box diagonal for proportional text and images.
export function resizeElement(el: EditorElement, dw: number, dh: number): EditorElement {
  if (!dw && !dh) return el
  const size = (n: number, change: number) => (n < 0 ? -1 : 1) * Math.max(1, Math.abs(n) + change)
  if (el.kind === 'freehand') {
    const b = elementBox(el)
    const sx = b.width ? size(b.width, dw) / b.width : 1
    const sy = b.height ? size(b.height, dh) / b.height : 1
    if (sx === 1 && sy === 1) return el
    return { ...el, points: el.points.map(p => ({ x: b.x + (p.x - b.x) * sx, y: b.y + (p.y - b.y) * sy })) }
  }
  if (el.kind === 'text' || el.kind === 'image') {
    const b = elementBox(el)
    const scale = 1 + (dw * b.width + dh * b.height) / (b.width ** 2 + b.height ** 2)
    const k = el.kind === 'text' ? clamp(el.fontSize * scale, 6, 200) / el.fontSize
      : Math.max(scale, 1 / Math.max(b.width, b.height))
    if (k === 1) return el
    // Keep the displayed top left fixed even when the item is rotated.
    const box = {
      x: b.x + (el.x - b.x) * k, y: b.y + (el.y - b.y) * k,
      width: el.width * k, height: el.height * k,
    }
    if (el.kind === 'text') return { ...el, ...box, fontSize: el.fontSize * k }
    return { ...el, ...box }
  }
  if (el.kind === 'shape' && (el.shape === 'line' || el.shape === 'arrow')) {
    const width = el.width + dw, height = el.height + dh
    return !width && !height ? el : { ...el, width, height }
  }
  return { ...el, width: size(el.width, dw), height: size(el.height, dh) }
}

export function cloneElements(elements: EditorElement[]): EditorElement[] {
  return elements.map(el => {
    if (el.kind === 'freehand') return { ...el, points: el.points.map(p => ({ ...p })) }
    if (el.kind === 'image') return { ...el, image: { ...el.image } }
    if (el.kind === 'text') {
      const copy = { ...el }
      if (el.textImage) copy.textImage = { ...el.textImage }
      if (el.textImages) copy.textImages = el.textImages.map(img => img && { ...img })
      return copy
    }
    return { ...el }
  })
}

// Undo history over whole element lists. push() records the state *before* a
// change, so undo() returns the previous list. Capped so a long session
// cannot grow without bound. Image bytes are immutable and shared by all
// snapshots and duplicates, so moving a photograph does not copy it again.
interface EditorView { page: number; ids: readonly string[] }
interface EditorSnapshot { elements: EditorElement[]; view?: EditorView }

export class EditorHistory {
  private past: EditorSnapshot[] = []
  private future: EditorSnapshot[] = []
  restoredView?: EditorView
  constructor(private readonly limit = 100) {}

  get canUndo() { return this.past.length > 0 }
  get canRedo() { return this.future.length > 0 }

  private snapshot(current: EditorElement[], view?: EditorView): EditorSnapshot {
    return { elements: cloneElements(current), view: view && { page: view.page, ids: [...view.ids] } }
  }

  push(current: EditorElement[], view?: EditorView) {
    this.past.push(this.snapshot(current, view))
    if (this.past.length > this.limit) this.past.shift()
    this.future = []
  }

  undo(current: EditorElement[], view?: EditorView): EditorElement[] | null {
    const prev = this.past.pop()
    if (!prev) return null
    this.future.push(this.snapshot(current, view))
    this.restoredView = prev.view
    return prev.elements
  }

  redo(current: EditorElement[], view?: EditorView): EditorElement[] | null {
    const next = this.future.pop()
    if (!next) return null
    this.past.push(this.snapshot(current, view))
    this.restoredView = next.view
    return next.elements
  }

  clear() { this.past = []; this.future = []; this.restoredView = undefined }
}

// Screen pixels (relative to the stage) -> displayed-page points.
export function screenToPage(clientX: number, clientY: number, rect: { left: number; top: number; width: number; height: number }, page: PageSize): EditorPoint {
  if (!(rect.width > 0) || !(rect.height > 0)) return { x: 0, y: 0 }
  return {
    x: ((clientX - rect.left) / rect.width) * page.width,
    y: ((clientY - rect.top) / rect.height) * page.height,
  }
}
