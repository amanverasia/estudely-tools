import { describe, expect, it } from 'vitest'
import {
  EditorHistory, alignElements, elementBox, hitTest, moveElement, reorderLayers,
  resizeElement, screenToPage, selectionMotion, type EditorElement,
} from './editor-model'

const box = (over: Partial<EditorElement & { kind: 'text' }> = {}): EditorElement => ({
  id: 'a', kind: 'text', page: 0, x: 10, y: 20, width: 100, height: 20,
  text: 'Hi', fontSize: 14, bold: false, color: 'ink', opacity: 1, angle: 0, ...over,
})
const page = { width: 595, height: 842 }

describe('hitTest', () => {
  it('finds box elements and prefers the topmost', () => {
    const els = [box(), box({ id: 'b', x: 50 })]
    expect(hitTest(els, 0, { x: 60, y: 25 })?.id).toBe('b')
    expect(hitTest(els, 0, { x: 15, y: 25 })?.id).toBe('a')
    expect(hitTest(els, 1, { x: 60, y: 25 })).toBeNull()
    expect(hitTest(els, 0, { x: 500, y: 700 })).toBeNull()
  })
  it('matches freehand strokes within tolerance', () => {
    const els: EditorElement[] = [{ id: 'f', kind: 'freehand', page: 0, points: [{ x: 0, y: 0 }, { x: 100, y: 0 }], stroke: 'ink', strokeWidth: 2, opacity: 1 }]
    expect(hitTest(els, 0, { x: 50, y: 5 })?.id).toBe('f')
    expect(hitTest(els, 0, { x: 50, y: 40 })).toBeNull()
  })
  it('allows a larger touch target without obscuring a direct hit on a nearby note', () => {
    const small = box({ width: 8, height: 8 })
    const pt = { x: 32, y: 24 }
    expect(hitTest([small], 0, pt)).toBeNull()
    expect(hitTest([small], 0, pt, 22, 44)).toBe(small)
    const adjacent = box({ id: 'b', x: 30 })
    expect(hitTest([adjacent, small], 0, pt, 22, 44)).toBe(adjacent)
    const stroke: EditorElement = {
      id: 'f', kind: 'freehand', page: 0, points: [{ x: 30, y: 10 }, { x: 70, y: 10 }],
      stroke: 'ink', strokeWidth: 2, opacity: 1,
    }
    expect(hitTest([adjacent, stroke], 0, pt, 22, 44)).toBe(adjacent)
    expect(hitTest([stroke], 0, pt, 22, 44)).toBe(stroke)
  })
  it('turns text counter-clockwise about its first baseline for selection and bounds', () => {
    const el = box({ x: 150, y: 180, angle: 90 })
    const b = elementBox(el)
    expect(b.x).toBeCloseTo(136)
    expect(b.y).toBeCloseTo(94)
    expect(hitTest([el], 0, { x: 148, y: 100 })).toBe(el)
    expect(hitTest([el], 0, { x: 230, y: 185 })).toBeNull()
  })
})

describe('moveElement / resizeElement', () => {
  it('moves and clamps inside the page', () => {
    const moved = moveElement(box(), 1000, 1000, page)
    expect(moved).toMatchObject({ x: 495, y: 822 })
    const back = moveElement(box(), -100, -100, page)
    expect(back).toMatchObject({ x: 0, y: 0 })
  })
  it('moves every point of a freehand drawing', () => {
    const el: EditorElement = { id: 'f', kind: 'freehand', page: 0, points: [{ x: 10, y: 10 }, { x: 20, y: 20 }], stroke: 'ink', strokeWidth: 2, opacity: 1 }
    expect(moveElement(el, 5, 5, page)).toMatchObject({ points: [{ x: 15, y: 15 }, { x: 25, y: 25 }] })
  })
  it('scales the font and text box together with a minimum legible size', () => {
    expect(resizeElement(box(), 50, 10)).toMatchObject({ width: 150, height: 30, fontSize: 21 })
    expect(resizeElement(box(), -100, 0)).toMatchObject({ fontSize: 6 })
    expect(resizeElement(box(), 2000, 0)).toMatchObject({ fontSize: 200 })
    const turned = box({ x: 200, y: 200, angle: 90 })
    const resized = elementBox(resizeElement(turned, 20, 100))
    expect(resized.x).toBeCloseTo(elementBox(turned).x)
    expect(resized.y).toBeCloseTo(elementBox(turned).y)
    expect(resized.height).toBeCloseTo(200)
  })
  it('keeps image proportions and allows independent box dimensions and directed lines', () => {
    const img: EditorElement = { id: 'i', kind: 'image', page: 0, x: 20, y: 40, width: 100, height: 50,
      angle: 0, opacity: 1, image: { bytes: new Uint8Array([1]), type: 'image/png' } }
    expect(resizeElement(img, 50, 0)).toMatchObject({ width: 140, height: 70 })
    const rect: EditorElement = { id: 's', kind: 'shape', shape: 'rect', page: 0, x: 100, y: 100, width: 80,
      height: 50, stroke: 'ink', strokeWidth: 2, fill: null, opacity: 1, angle: 0 }
    expect(resizeElement(rect, 10, -50)).toMatchObject({ width: 90, height: 1 })
    const arrow = { ...rect, shape: 'arrow' as const, width: -80, height: 0 }
    expect(resizeElement(arrow, -5, 0)).toMatchObject({ width: -85, height: 0 })
    expect(resizeElement(arrow, 80, 0)).toBe(arrow)
  })
})

describe('screenToPage', () => {
  it('scales client coordinates into page points', () => {
    const rect = { left: 100, top: 50, width: 1190, height: 1684 }
    expect(screenToPage(100 + 595, 50 + 842, rect, page)).toEqual({ x: 297.5, y: 421 })
    expect(screenToPage(0, 0, { left: 0, top: 0, width: 0, height: 0 }, page)).toEqual({ x: 0, y: 0 })
  })
})

describe('editor selections', () => {
  it('constrains the group as a unit, including an oversized note, directed arrow and drawing', () => {
    const items: EditorElement[] = [
      box({ x: -20, width: 645 }),
      { id: 'arrow', kind: 'shape', shape: 'arrow', x: 555, y: 490, width: -90, height: -40,
        stroke: 'ink', fill: null, strokeWidth: 2, opacity: 1, angle: 0, page: 0 },
      { id: 'dot', kind: 'freehand', points: [{ x: 15, y: 840 }], page: 0, stroke: 'red', strokeWidth: 2, opacity: 1 },
    ]
    const move = selectionMotion(items, page)
    expect(move(800, 800).items).toMatchObject([
      { x: 0, y: 22 }, { x: 575, y: 492, width: -90, height: -40 }, { points: [{ x: 35, y: 842 }] },
    ])
    expect(move(-800, -800).items).toMatchObject([
      { x: -35, y: 0 }, { x: 540, y: 470 }, { points: [{ x: 0, y: 820 }] },
    ])
    expect(move(0, 0).items[2]).toBe(items[2])
  })

  it('snaps the nearest group anchors independently, and keeps fractional placement without snapping', () => {
    const items = [box(), box({ id: 'b', x: 150, y: 100 })]
    const move = selectionMotion(items, page, [box({ id: 'c', x: 400, y: 220 })])
    // Group centre x = 130, bottom y = 120. Target the page centre
    // horizontally and the other layer's top vertically.
    const snapped = move(165.25, 102.5, 3)
    expect(snapped.guides).toEqual({ x: 297.5, y: 220 })
    expect(snapped.items).toMatchObject([{ x: 177.5, y: 120 }, { x: 317.5, y: 200 }])
    expect(move(165.25, 102.5).items).toMatchObject([{ x: 175.25, y: 122.5 }, { x: 315.25, y: 202.5 }])
    expect(move(-20, 1000, 4).guides).toEqual({ x: 0, y: 842 })
  })

  it('aligns displayed edges and centres without changing rotation, dimensions or group spacing', () => {
    const items = [box(), box({ id: 'b', angle: 90, x: 160, y: 210 })]
    for (const how of ['left', 'center', 'right', 'top', 'middle', 'bottom'] as const) {
      const aligned = alignElements(items, page, how)
      const [a, b] = aligned.map(elementBox)
      const anchor = (r: ReturnType<typeof elementBox>) => ({
        left: r.x, center: r.x + r.width / 2, right: r.x + r.width,
        top: r.y, middle: r.y + r.height / 2, bottom: r.y + r.height,
      })[how]
      expect(anchor(a!)).toBeCloseTo(anchor(b!), 8)
      expect(aligned[1]).toMatchObject({ width: 100, height: 20, fontSize: 14, angle: 90 })
    }
    const [a, b] = alignElements(items, page, 'right', true).map(elementBox)
    expect(b!.x + b!.width).toBeCloseTo(page.width)
    expect(b!.x - a!.x).toBeCloseTo(136)
    expect(alignElements([items[0]!], page, 'middle')[0]).toMatchObject({ x: 10, y: 411 })
  })

  it('moves separated and contiguous layers in stable order without moving other pages', () => {
    const original = ['a', 'b', 'c', 'd', 'e', 'f', 'g'].map(id => box({ id, page: id === 'c' ? 1 : 0 }))
    const chosen = new Set(['a', 'd', 'e'])
    const order = (how: Parameters<typeof reorderLayers>[3]) =>
      reorderLayers(original, 0, chosen, how).map(e => e.id).join('')
    expect(order('forward')).toBe('bacfdeg')
    expect(order('backward')).toBe('adcebfg')
    expect(order('front')).toBe('bfcgade')
    expect(order('back')).toBe('adcebfg')
    expect(original.map(e => e.id).join('')).toBe('abcdefg')
  })
})

describe('EditorHistory', () => {
  it('shares immutable image bytes without sharing mutable placement metadata', () => {
    const png = new Uint8Array([1, 2])
    const image = { png, widthPt: 20, heightPt: 10 }
    const history = new EditorHistory()
    history.push([box({ textImages: [image] })])
    image.widthPt = 44
    const [restored] = history.undo([])!
    if (restored?.kind !== 'text') throw new Error('Expected text')
    expect(restored.textImages?.[0]?.png).toBe(png)
    expect(restored.textImages?.[0]?.widthPt).toBe(20)
  })
  it('undoes and redoes whole states, clearing redo on a new edit', () => {
    const h = new EditorHistory()
    const s0 = [box()]
    const s1 = [box(), box({ id: 'b', x: 200 })]
    h.push(s0)
    expect(h.canUndo).toBe(true)
    expect(h.undo(s1)).toEqual(s0)
    expect(h.canRedo).toBe(true)
    // Mutating the returned state must not corrupt the redo snapshot.
    const back = h.redo([box()])
    expect(back).toEqual(s1)
    h.undo(s1)
    h.push(s0) // a new edit clears the future
    expect(h.canRedo).toBe(false)
    expect(h.redo(s0)).toBeNull()
    expect(new EditorHistory().undo([])).toBeNull()
  })
})
