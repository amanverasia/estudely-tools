import {
  PDFName, concatTransformationMatrix, drawObject, popGraphicsState, pushGraphicsState,
  type PDFPage, type PDFRef, type TransformationMatrix,
} from 'pdf-lib'
import { ValidationError } from './errors'
import { effectiveBox, visualSize, type Box } from './geometry'
import { formContent } from './page-content'

interface EmbeddedVisual { ref: PDFRef | null; width: number; height: number }

// Map a point in source user space to its displayed position inside the visible box.
function rotationMatrix(box: Box, rotation: number): TransformationMatrix {
  const { x, y, width: w, height: h } = box
  switch (rotation) {
    case 90: return [0, -1, 1, 0, -y, x + w]
    case 180: return [-1, 0, 0, -1, x + w, y + h]
    case 270: return [0, 1, -1, 0, y + h, -x]
    default: return [1, 0, 0, 1, -x, -y]
  }
}

/** Embed a page already copied into the sheet document, reusing its resource references. */
export function embedVisual(page: PDFPage): EmbeddedVisual {
  const box = effectiveBox(page.getCropBox(), page.getMediaBox())
  const rotation = ((page.getRotation().angle % 360) + 360) % 360
  const [width, height] = visualSize(box, rotation)
  if (!(width > 0 && height > 0) || !Number.isFinite(width + height) || rotation % 90 !== 0)
    throw new ValidationError('A page has an invalid size or rotation.')
  const stream = formContent(page)
  if (!stream) return { ref: null, width, height }
  const ctx = page.doc.context
  const form = ctx.obj({
    Type: 'XObject', Subtype: 'Form', FormType: 1,
    BBox: [box.x, box.y, box.x + box.width, box.y + box.height],
    Matrix: rotationMatrix(box, rotation),
    Resources: page.node.get(PDFName.Resources) ?? {},
    Group: page.node.get(PDFName.of('Group')),
  })
  for (const [key, value] of form.entries()) stream.dict.set(key, value)
  return { ref: ctx.register(stream), width, height }
}

/** Return the fitted frame even for a blank source, for contact-sheet borders. */
export function drawInCell(sheet: PDFPage, v: EmbeddedVisual, cell: Box, mode: 'fit' | 'stretch' = 'fit'): Box {
  const sx = mode === 'stretch' ? cell.width / v.width : Math.min(cell.width / v.width, cell.height / v.height)
  const sy = mode === 'stretch' ? cell.height / v.height : sx
  const width = v.width * sx, height = v.height * sy
  const x = cell.x + (cell.width - width) / 2, y = cell.y + (cell.height - height) / 2
  if (v.ref) {
    const name = sheet.node.newXObject('Page', v.ref)
    sheet.pushOperators(pushGraphicsState(), concatTransformationMatrix(sx, 0, 0, sy, x, y), drawObject(name), popGraphicsState())
  }
  return { x, y, width, height }
}
