import { LineCapStyle, LineJoinStyle, popGraphicsState, pushGraphicsState, setLineJoin, StandardFonts, degrees, rgb, type PDFFont, type PDFImage, type PDFPage } from 'pdf-lib'
import { loadPdf } from './pdf-ops'
import { effectiveBox, toUserSpace, visualSize, type Box } from './geometry'
import { UnsupportedTextError, ValidationError } from './errors'
import { userUnit, type TextImage } from './pdf-stamp'
import { isWinAnsiText } from './winansi'
import type { ImageInput } from './pdf-images'

// Pure operations for the visual editor and the image watermark.
// Like pdf-stamp.ts these run unchanged in the ops worker and in
// Node tests; inputs are never mutated and error messages never carry
// document content (no text, names, passwords or image bytes).
//
// Editor geometry: every coordinate is in *displayed-page points* — the page
// as the viewer shows it (CropBox clipped to MediaBox, /Rotate applied),
// origin at the top-left, x right, y down, 72 units to the inch. Sizes
// (fontSize, strokeWidth, width/height) are physical points too. The worker
// converts to PDF user space with geometry.toUserSpace and divides lengths
// by /UserUnit, exactly as pdf-stamp.ts does, so a rotated or UserUnit page
// still gets the element where the editor preview showed it.

import {
  EDITOR_LEADING, EDITOR_RGB, MAX_EDITOR_ELEMENTS, MAX_FREEHAND_POINTS, editorLines, rotatePoint, rotationOrigin,
  type EditorColor, type EditorElement, type EditorLineImage, type ImagePlacement, type ImageWatermarkOptions,
} from './editor-model'
export * from './editor-model'

// ------------------------------------------------------------------ validation

const finite = (n: number) => Number.isFinite(n)
const inRange = (n: number, lo: number, hi: number) => finite(n) && n >= lo && n <= hi

function checkOpacity(o: number) {
  if (!inRange(o, 0, 1)) throw new ValidationError('Opacity must be between 0 and 1.')
}
function checkAngle(a: number) {
  if (!finite(a) || a < -360 || a > 360) throw new ValidationError('Rotation must be between -360 and 360 degrees.')
}
function checkBox(x: number, y: number, w: number, h: number) {
  if (![x, y, w, h].every(finite)) throw new ValidationError('An element has a position that is not a number.')
}
function checkColor(c: string) {
  if (!Object.hasOwn(EDITOR_RGB, c)) throw new ValidationError('An element has a colour that is not available.')
}
function checkImage(image: ImageInput) {
  if (!image || !(image.bytes instanceof Uint8Array) || image.bytes.length === 0) throw new ValidationError('An image is empty.')
  if (image.type !== 'image/png' && image.type !== 'image/jpeg') throw new ValidationError('Images must be PNG or JPEG.')
}
function checkTextImage(img: EditorLineImage) {
  if (!(img.widthPt > 0 && img.heightPt > 0) || !finite(img.widthPt + img.heightPt)
    || !finite(img.originXPt ?? 0) || !finite(img.baselinePt ?? 0)) {
    throw new ValidationError('A text picture has an invalid size or position.')
  }
  checkImage({ bytes: img.png, type: 'image/png' })
}

function checkElement(el: EditorElement, pageCount: number) {
  if (!el || typeof el !== 'object') throw new ValidationError('An element is missing.')
  if (!Number.isInteger(el.page) || el.page < 0 || el.page >= pageCount) {
    throw new ValidationError(`Page ${Number.isInteger(el.page) ? el.page + 1 : '?'} doesn't exist: this PDF has ${pageCount} pages.`)
  }
  switch (el.kind) {
    case 'text': {
      checkBox(el.x, el.y, el.width, el.height)
      if (!el.text?.trim()) throw new ValidationError('A text element is empty.')
      if (!inRange(el.fontSize, 4, 400)) throw new ValidationError('Text size must be between 4 and 400.')
      checkColor(el.color); checkOpacity(el.opacity); checkAngle(el.angle)
      if (!el.textImages && el.textImage) {
        checkTextImage(el.textImage)
        break
      }
      const lines = editorLines(el.text)
      if (el.textImages && el.textImages.length !== lines.length) throw new ValidationError('The text pictures do not match the lines.')
      for (const [i, line] of lines.entries()) {
        const img = el.textImages?.[i]
        if (img) checkTextImage(img)
        else if (!isWinAnsiText(line)) throw new UnsupportedTextError('This text uses characters the built-in font can’t draw. Use the PDF editor in the app, which draws other scripts as a picture.')
      }
      break
    }
    case 'image':
      checkBox(el.x, el.y, el.width, el.height)
      if (!(el.width > 0 && el.height > 0)) throw new ValidationError('An image element needs a width and height.')
      checkImage(el.image); checkOpacity(el.opacity); checkAngle(el.angle)
      break
    case 'shape':
      checkBox(el.x, el.y, el.width, el.height)
      if (!['rect', 'ellipse', 'line', 'arrow'].includes(el.shape)) throw new ValidationError('An element has a shape that is not available.')
      if (!inRange(el.strokeWidth, 0.1, 72)) throw new ValidationError('Line width must be between 0.1 and 72.')
      checkColor(el.stroke); if (el.fill !== null) checkColor(el.fill as string)
      checkOpacity(el.opacity); checkAngle(el.angle)
      if ((el.shape === 'rect' || el.shape === 'ellipse') && (el.width === 0 || el.height === 0)) throw new ValidationError('Draw the shape bigger than zero.')
      break
    case 'freehand':
      if (!Array.isArray(el.points) || el.points.length === 0 || el.points.length > MAX_FREEHAND_POINTS) throw new ValidationError('A drawing has too few or too many points.')
      if (!el.points.every(p => p && finite(p.x) && finite(p.y))) throw new ValidationError('A drawing has a point that is not a number.')
      if (!inRange(el.strokeWidth, 0.1, 72)) throw new ValidationError('Line width must be between 0.1 and 72.')
      checkColor(el.stroke); checkOpacity(el.opacity)
      break
    case 'highlight':
      checkBox(el.x, el.y, el.width, el.height)
      checkColor(el.color); checkOpacity(el.opacity)
      if (el.width === 0 || el.height === 0) throw new ValidationError('Draw the highlight bigger than zero.')
      break
    default:
      throw new ValidationError('An element has a kind that is not available.')
  }
}

// The pages an image watermark applies to (default every page), checked.
function targetPages(doc: Awaited<ReturnType<typeof loadPdf>>, indices: number[] | undefined): PDFPage[] {
  const all = doc.getPages()
  if (!indices) return all
  const out = indices.map(i => {
    const p = all[i]
    if (!Number.isInteger(i) || !p) throw new ValidationError(`Page ${i + 1} doesn't exist: this PDF has ${all.length} pages.`)
    return p
  })
  if (!out.length) throw new ValidationError('Choose at least one page.')
  return out
}

const visibleBox = (page: PDFPage): Box => effectiveBox(page.getCropBox(), page.getMediaBox())
const rgbOf = (c: EditorColor) => { const [r, g, b] = EDITOR_RGB[c]; return rgb(r, g, b) }

// Lower-left anchor (visual, bottom-left origin) for an iw x ih picture whose
// centre is (cx, cy) after rotating by a radians counter-clockwise. Shared by
// editor images and the image watermark (pdf-stamp's math).
function rotatedAnchor(cx: number, cy: number, iw: number, ih: number, a: number): [number, number] {
  return [cx - (iw / 2) * Math.cos(a) + (ih / 2) * Math.sin(a), cy - (iw / 2) * Math.sin(a) - (ih / 2) * Math.cos(a)]
}

// ------------------------------------------------------------------ applyEditor

export async function applyEditor(input: Uint8Array, elements: EditorElement[]): Promise<Uint8Array> {
  if (!Array.isArray(elements) || elements.length === 0) throw new ValidationError('Place at least one item on a page first.')
  if (elements.length > MAX_EDITOR_ELEMENTS) throw new ValidationError(`That is more than the limit of ${MAX_EDITOR_ELEMENTS} items. Remove some and try again.`)
  const doc = await loadPdf(input)
  const pageCount = doc.getPageCount()
  for (const el of elements) checkElement(el, pageCount)

  const fonts = new Map<boolean, Promise<PDFFont>>()
  const fontOf = (bold: boolean) => {
    let f = fonts.get(bold)
    if (!f) { f = doc.embedFont(bold ? StandardFonts.HelveticaBold : StandardFonts.Helvetica); fonts.set(bold, f) }
    return f
  }
  const images = new Map<Uint8Array, Promise<PDFImage>>()
  const embed = (image: ImageInput) => {
    let p = images.get(image.bytes)
    if (!p) {
      p = (async () => {
        try { return image.type === 'image/png' ? await doc.embedPng(image.bytes) : await doc.embedJpg(image.bytes) }
        catch { throw new ValidationError('An image could not be read. Use a PNG or JPEG image.') }
      })()
      images.set(image.bytes, p)
    }
    return p
  }
  const pictureOf = (img: TextImage) => embed({ bytes: img.png, type: 'image/png' })

  for (const el of elements) {
    const page = doc.getPage(el.page)
    const box = visibleBox(page)
    const rot = page.getRotation().angle
    const uu = userUnit(page)
    const [, H] = visualSize(box, rot) // displayed size, user units
    // Displayed point (top-left origin, points) -> user-space point.
    const toUser = (x: number, yTop: number): [number, number] => toUserSpace(box, rot, x / uu, H - yTop / uu)
    // Visual point in user units (bottom-left origin) -> user-space point.
    const toUserV = (vx: number, vy: number): [number, number] => toUserSpace(box, rot, vx, vy)

    if (el.kind === 'text') {
      const origin = rotationOrigin(el)
      const placement = (left: number, top: number) => {
        const p = rotatePoint({ x: left, y: top }, origin, el.angle)
        const [x, y] = toUser(p.x, p.y)
        return { x, y, opacity: el.opacity, rotate: degrees(rot + el.angle) }
      }
      if (!el.textImages && el.textImage) {
        const img = el.textImage
        page.drawImage(await pictureOf(img), {
          ...placement(el.x + (el.width - img.widthPt) / 2, el.y + (el.height + img.heightPt) / 2),
          width: img.widthPt / uu, height: img.heightPt / uu,
        })
        continue
      }
      let font: PDFFont | undefined
      for (const [i, line] of editorLines(el.text).entries()) {
        const baseline = origin.y + i * el.fontSize * EDITOR_LEADING
        const img = el.textImages?.[i]
        if (img) {
          // Image anchors are bottom left. Undo canvas padding around the
          // measured alphabetic origin before rotating about the first line.
          page.drawImage(await pictureOf(img), {
            ...placement(origin.x - (img.originXPt ?? 0), baseline + img.heightPt - (img.baselinePt ?? el.fontSize)),
            width: img.widthPt / uu, height: img.heightPt / uu,
          })
        } else if (line) {
          font ??= await fontOf(el.bold)
          page.drawText(line, { ...placement(origin.x, baseline), size: el.fontSize / uu, font, color: rgbOf(el.color) })
        }
      }
    } else if (el.kind === 'image') {
      const img = await embed(el.image)
      const iw = el.width / uu, ih = el.height / uu
      const cx = (el.x + el.width / 2) / uu, cy = H - (el.y + el.height / 2) / uu
      const [vx, vy] = rotatedAnchor(cx, cy, iw, ih, (el.angle * Math.PI) / 180)
      const [x, y] = toUserV(vx, vy)
      page.drawImage(img, { x, y, width: iw, height: ih, opacity: el.opacity, rotate: degrees(rot + el.angle) })
    } else if (el.kind === 'highlight') {
      const [x1, y1] = toUser(el.x, el.y)
      const [x2, y2] = toUser(el.x + el.width, el.y + el.height)
      page.drawRectangle({
        x: Math.min(x1, x2), y: Math.min(y1, y2), width: Math.abs(x2 - x1), height: Math.abs(y2 - y1),
        color: rgbOf(el.color), opacity: el.opacity,
      })
    } else if (el.kind === 'shape') {
      const stroke = rgbOf(el.stroke)
      const bw = el.strokeWidth / uu
      if (el.shape === 'rect' || el.shape === 'ellipse') {
        const [x1, y1] = toUser(el.x, el.y)
        const [x2, y2] = toUser(el.x + el.width, el.y + el.height)
        const bx = Math.min(x1, x2), by = Math.min(y1, y2), bwpx = Math.abs(x2 - x1), bhpx = Math.abs(y2 - y1)
        const fill = el.fill ? rgbOf(el.fill) : undefined
        if (el.shape === 'rect') {
          page.drawRectangle({ x: bx, y: by, width: bwpx, height: bhpx, color: fill, opacity: el.opacity, borderColor: stroke, borderOpacity: el.opacity, borderWidth: bw })
        } else {
          page.drawEllipse({ x: bx + bwpx / 2, y: by + bhpx / 2, xScale: bwpx / 2, yScale: bhpx / 2, color: fill, opacity: el.opacity, borderColor: stroke, borderOpacity: el.opacity, borderWidth: bw })
        }
      } else {
        const [sx, sy] = toUser(el.x, el.y)
        const [ex, ey] = toUser(el.x + el.width, el.y + el.height)
        page.drawLine({ start: { x: sx, y: sy }, end: { x: ex, y: ey }, color: stroke, thickness: bw, opacity: el.opacity, lineCap: LineCapStyle.Round })
        if (el.shape === 'arrow' && (el.width !== 0 || el.height !== 0)) {
          // Head in visual (bottom-left) user units, then convert each point.
          const vx2 = (el.x + el.width) / uu, vy2 = H - (el.y + el.height) / uu
          const phi = Math.atan2(vy2 - (H - el.y / uu), vx2 - el.x / uu)
          const len = Math.max(10, el.strokeWidth * 4) / uu
          for (const s of [1, -1]) {
            const ha = phi + s * 2.618 // 150 degrees
            const [hx, hy] = toUserV(vx2 + len * Math.cos(ha), vy2 + len * Math.sin(ha))
            page.drawLine({ start: { x: ex, y: ey }, end: { x: hx, y: hy }, color: stroke, thickness: bw, opacity: el.opacity, lineCap: LineCapStyle.Round })
          }
        }
      }
    } else { // freehand
      const pts = el.points.map(p => toUser(p.x, p.y))
      const color = rgbOf(el.stroke)
      const thickness = el.strokeWidth / uu
      if (pts.length === 1) {
        const [x, y] = pts[0]!
        page.drawCircle({ x, y, size: thickness / 2, color, opacity: el.opacity })
      } else {
        // A single stroke keeps joins round without dark patches where
        // individual translucent segments overlap. PDF-lib flips SVG y.
        const path = pts.map(([x, y], i) => `${i ? 'L' : 'M'}${x.toFixed(6)} ${(-y).toFixed(6)}`).join(' ')
        page.pushOperators(pushGraphicsState(), setLineJoin(LineJoinStyle.Round))
        page.drawSvgPath(path, {
          x: 0, y: 0, borderColor: color, borderWidth: thickness,
          borderOpacity: el.opacity, borderLineCap: LineCapStyle.Round,
        })
        page.pushOperators(popGraphicsState())
      }
    }
  }
  return doc.save({ useObjectStreams: true })
}

// ------------------------------------------------------------------ imageWatermark

const PLACEMENTS: ImagePlacement[] = [
  'top-left', 'top-center', 'top-right', 'middle-left', 'center', 'middle-right', 'bottom-left', 'bottom-center', 'bottom-right',
]

export async function imageWatermark(input: Uint8Array, image: ImageInput, o: ImageWatermarkOptions): Promise<Uint8Array> {
  checkImage(image)
  if (!PLACEMENTS.includes(o.placement)) throw new ValidationError('Choose where the image goes.')
  if (!inRange(o.widthPct, 1, 100)) throw new ValidationError('Width must be between 1% and 100% of the page width.')
  if (!inRange(o.margin, 0, 720)) throw new ValidationError('Distance from the edge must be between 0 and 720 points.')
  checkOpacity(o.opacity)
  if (!(o.opacity > 0)) throw new ValidationError('Opacity must be more than 0.')
  checkAngle(o.angle)
  const doc = await loadPdf(input)
  const pages = targetPages(doc, o.pages)
  let embedded: PDFImage
  try { embedded = image.type === 'image/png' ? await doc.embedPng(image.bytes) : await doc.embedJpg(image.bytes) }
  catch { throw new ValidationError('The watermark image could not be read. Use a PNG or JPEG image.') }
  const aspect = embedded.height / embedded.width
  const a = (o.angle * Math.PI) / 180
  for (const page of pages) {
    const box = visibleBox(page)
    const rot = page.getRotation().angle
    const uu = userUnit(page)
    const [W, H] = visualSize(box, rot)
    const edgeX = o.placement.endsWith('left') || o.placement.endsWith('right')
    const edgeY = o.placement.startsWith('top') || o.placement.startsWith('bottom')
    const mx = edgeX ? o.margin / uu : 0
    const my = edgeY ? o.margin / uu : 0
    if (mx >= W || my >= H) throw new ValidationError('The distance from the edge is larger than a page. Use a smaller distance.')
    // Fit the rotated outline, so even a tall or diagonal watermark stays
    // visible, and position its outermost edge at the requested margin.
    const c = Math.abs(Math.cos(a)), s = Math.abs(Math.sin(a))
    const iw = Math.min(W * o.widthPct / 100, (W - mx) / (c + s * aspect), (H - my) / (s + c * aspect))
    const ih = iw * aspect
    const halfW = (c * iw + s * ih) / 2, halfH = (s * iw + c * ih) / 2
    const cx = !edgeX ? W / 2 : o.placement.endsWith('left') ? mx + halfW : W - mx - halfW
    const cy = !edgeY ? H / 2 : o.placement.startsWith('top') ? H - my - halfH : my + halfH
    const [vx, vy] = rotatedAnchor(cx, cy, iw, ih, a)
    const [x, y] = toUserSpace(box, rot, vx, vy)
    page.drawImage(embedded, { x, y, width: iw, height: ih, opacity: o.opacity, rotate: degrees(rot + o.angle) })
  }
  return doc.save({ useObjectStreams: true })
}
