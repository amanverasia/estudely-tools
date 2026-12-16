import { describe, expect, it } from 'vitest'
import { cropArea, moveCrop } from './crop'

const source = { width: 1200, height: 800 }
const square = { x: 50, y: 50, target: { width: 240, height: 240 }, zoom: 100 }
const centre = { x: 0.5, y: 0.5, span: 1 }

describe('moving a photo inside its frame', () => {
  it('drags the photo in display coordinates and stops at the oriented image edges', () => {
    const right = moveCrop(source, square, centre, { ...centre, x: 0.75, y: -1 })
    expect(cropArea(source, right)).toEqual({ x: 0, y: 0, width: 800, height: 800 })
    expect(right.y).toBe(50) // No vertical room at minimum zoom.
    const portrait = { width: 800, height: 1200 }
    const up = moveCrop(portrait, square, centre, { ...centre, x: 2, y: -1 })
    expect(cropArea(portrait, up)).toEqual({ x: 0, y: 400, width: 800, height: 800 })
  })

  it('keeps the point beneath an off-centre pinch under the travelling midpoint', () => {
    const from = { x: 0.25, y: 0.75, span: 70 }
    const to = { x: 0.375, y: 0.625, span: 140 }
    const after = moveCrop(source, square, from, to)
    expect(after).toMatchObject({ zoom: 200, target: square.target })
    const a = cropArea(source, square), b = cropArea(source, after)
    expect(b.x + b.width * to.x).toBeCloseTo(a.x + a.width * from.x)
    expect(b.y + b.height * to.y).toBeCloseTo(a.y + a.height * from.y)
  })

  it('clamps zoom before anchoring and never pans beyond the source', () => {
    const target = { width: 413, height: 531 }
    const zoomed = moveCrop(source, { ...square, target }, centre, { x: -5, y: -3, span: 20 })
    expect(zoomed).toMatchObject({ x: 100, y: 100, zoom: 500 })
    const area = cropArea(source, zoomed)
    expect(area.x + area.width).toBeCloseTo(source.width)
    expect(area.y + area.height).toBeCloseTo(source.height)
    expect(area.width / area.height).toBeCloseTo(target.width / target.height)
    const out = moveCrop(source, zoomed, centre, { x: 4, y: 4, span: 0.01 })
    expect(out).toMatchObject({ x: 0, zoom: 100 })
    expect(cropArea(source, out)).toMatchObject({ x: 0, y: 0, height: source.height })
  })

  it('scales both free crop dimensions together, and only the width for a preset', () => {
    const free = { x: 50, y: 50, keepWidth: 80, keepHeight: 40 }
    const inside = moveCrop(source, free, centre, { ...centre, span: 2 })
    expect(inside).toMatchObject({ keepWidth: 40, keepHeight: 20 })
    const outside = moveCrop(source, free, centre, { ...centre, span: 0.1 })
    expect(outside).toMatchObject({ keepWidth: 100, keepHeight: 50 })
    const preset = moveCrop(source, { ...free, ratio: 0.75 }, centre, { ...centre, span: 2 })
    expect(cropArea(source, preset)).toEqual({ x: 480, y: 240, width: 240, height: 320 })
  })
})
