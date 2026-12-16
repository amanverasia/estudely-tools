export type Box = { x: number; y: number; width: number; height: number }

const norm = (r: number) => ((r % 360) + 360) % 360

export function visualSize(box: Box, rotation: number): [number, number] {
  const r = norm(rotation)
  return r === 90 || r === 270 ? [box.height, box.width] : [box.width, box.height]
}

// toUserSpace converts a point in the page as displayed (origin bottom-left,
// after the viewer applies /Rotate clockwise) into PDF user space.
export function toUserSpace(box: Box, rotation: number, vx: number, vy: number): [number, number] {
  const { x, y, width: w, height: h } = box
  switch (norm(rotation)) {
    case 90: return [x + w - vy, y + vx]
    case 180: return [x + w - vx, y + h - vy]
    case 270: return [x + vy, y + h - vx]
    default: return [x + vx, y + vy]
  }
}

// The visible area of a page is its CropBox clipped to its MediaBox. A CropBox
// that is degenerate or does not overlap the MediaBox falls back to the MediaBox.
export function effectiveBox(crop: Box, media: Box): Box {
  const x0 = Math.max(crop.x, media.x), y0 = Math.max(crop.y, media.y)
  const x1 = Math.min(crop.x + crop.width, media.x + media.width)
  const y1 = Math.min(crop.y + crop.height, media.y + media.height)
  const w = x1 - x0, h = y1 - y0
  if (![x0, y0, w, h].every(Number.isFinite) || w <= 0 || h <= 0) return media
  return { x: x0, y: y0, width: w, height: h }
}
