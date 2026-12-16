// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest'
import { getDocument } from 'pdfjs-dist/legacy/build/pdf.mjs'
import { applyEditor } from '../../lib/editor-ops'
import { makePdf } from '../../test/fixtures'
import editor from './editor'

vi.mock('../../lib/render', () => ({
  openPdf: async () => ({
    numPages: 2, loadingTask: { destroy: async () => {} },
    getPage: async (n: number) => ({
      getViewport: () => n === 1 ? { width: 600, height: 800 } : { width: 800, height: 600 },
      cleanup: () => {},
    }),
  }),
  warmRenderer: async () => {},
  renderThumbnail: async () => new Blob(['page']),
}))

let controller: AbortController
afterEach(() => {
  controller.abort()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

async function open() {
  controller = new AbortController()
  vi.stubGlobal('URL', { ...URL, createObjectURL: () => 'blob:preview', revokeObjectURL: vi.fn() })
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({
    measureText: (s: string) => ({ width: s.length * 9 }),
  } as unknown as CanvasRenderingContext2D)
  const bytes = await makePdf({ pages: 2, size: [600, 800], rotations: [0, 90] })
  const form = editor.form({
    files: [{ bytes, name: 'test.pdf', type: 'application/pdf', id: 'test', size: bytes.length, pageCount: 2 }],
    signal: controller.signal,
  })
  const { el } = form
  document.body.append(el)
  const svg = el.querySelector('svg')!
  const ready = () => vi.waitFor(() => expect(svg.getAttribute('aria-busy')).toBe('false'), { interval: 1 })
  await ready()
  // A half-size preview offset from the viewport origin on both pages.
  vi.spyOn(svg, 'getBoundingClientRect').mockImplementation(() =>
    svg.getAttribute('viewBox') === '0 0 600 800' ? new DOMRect(10, 15, 300, 400) : new DOMRect(10, 15, 400, 300))
  const button = (name: string) => [...el.querySelectorAll('button')].find(b => (b.getAttribute('aria-label') ?? b.textContent) === name)!
  const check = (name: string) => [...el.querySelectorAll('label')].find(l => l.textContent === name)!.querySelector('input')!
  const choose = (tool: string) => el.querySelector<HTMLInputElement>(`input[type=radio][value=${tool}]`)!.click()
  const key = (key: string, init: KeyboardEventInit = {}, node: Element = svg) =>
    node.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, ...init }))
  const touch = (type: string, x: number, y: number, init: PointerEventInit = {}) =>
    svg.dispatchEvent(new PointerEvent(`pointer${type}`, {
      pointerType: 'touch', pointerId: 1, clientX: 10 + x / 2, clientY: 15 + y / 2, ...init,
    }))
  const layers = () => [...el.querySelectorAll<HTMLElement>('[role=option]')]
  const chosen = () => layers().filter(row => row.getAttribute('aria-selected') === 'true').map(row => row.dataset.id)
  return { el, form, svg, bytes, ready, button, check, choose, key, touch, layers, chosen }
}

describe('editor selections and layers', () => {
  it('moves a touch selection with live guides and cancels cleanly, then allows precise unsnapped placement', async () => {
    const { form, svg, button, check, choose, touch, chosen } = await open()
    choose('rect')
    touch('down', 40, 100)
    touch('up', 140, 150)
    choose('ellipse')
    touch('down', 200, 200)
    touch('up', 280, 260)
    const initial = form.read()
    check('Select multiple').click()
    touch('down', 80, 120)
    touch('up', 80, 120)
    expect(chosen()).toEqual(['el2', 'el1'])
    expect(svg.querySelectorAll('.editor-selection')).toHaveLength(2)
    expect(svg.querySelector('.editor-handle')).toBeNull()

    const drag = () => {
      touch('down', 80, 120)
      touch('move', 215, 334)
    }
    drag()
    touch('up', 215, 334, { pointerId: 2 })
    expect(() => form.read()).toThrow(/Finish placing/)
    expect(svg.querySelector('.editor-guide[data-axis=x]')?.getAttribute('x1')).toBe('300')
    expect(svg.querySelector('.editor-guide[data-axis=y]')?.getAttribute('y1')).toBe('400')
    touch('cancel', 215, 334)
    expect(svg.querySelector('.editor-guide')).toBeNull()
    expect(form.read()).toEqual(initial)

    drag()
    touch('up', 215, 334)
    expect(svg.querySelector('.editor-guide')).toBeNull()
    expect(form.read().elements).toMatchObject([{ x: 180, y: 320 }, { x: 340, y: 420 }])
    button('Undo').click()
    expect(form.read()).toEqual(initial)
    check('Snap to guides').click()
    drag()
    expect(svg.querySelector('.editor-guide')).toBeNull()
    touch('up', 215, 334)
    expect(form.read().elements).toMatchObject([{ x: 175, y: 314 }, { x: 335, y: 414 }])
    expect(button('Redo').disabled).toBe(true)
    touch('down', 200, 340)
    touch('up', 201, 341) // a slight tremor is still a tap
    expect(chosen()).toEqual(['el2'])
    button('Undo').click()
    expect(form.read()).toEqual(initial)
    expect(chosen()).toEqual(['el2', 'el1'])
  })

  it('nudges, duplicates and deletes a mixed selection as single edits, including undo from another page', async () => {
    const { button, choose, touch, key, chosen, layers, form, ready } = await open()
    choose('arrow')
    touch('down', 180, 310)
    touch('up', 100, 210)
    choose('draw')
    touch('down', 250, 280)
    touch('up', 320, 360)
    key('a', { metaKey: true })
    key('ArrowRight', { shiftKey: true })
    button('Move up').click()
    expect(form.read().elements).toMatchObject([
      { x: 190, y: 309, width: -80, height: -100 },
      { points: [{ x: 260, y: 279 }, { x: 330, y: 359 }] },
    ])
    key('d', { ctrlKey: true })
    const duplicated = form.read()
    expect(duplicated.elements.slice(2)).toMatchObject([
      { x: 202, y: 321, width: -80, height: -100 },
      { points: [{ x: 272, y: 291 }, { x: 342, y: 371 }] },
    ])
    expect(chosen()).toEqual(['el4', 'el3'])
    key('Delete')
    expect(form.read().elements).toEqual(duplicated.elements.slice(0, 2))
    key('PageDown')
    await ready()
    expect(layers()).toHaveLength(0)
    expect(button('Select all').disabled).toBe(true)
    key('z', { ctrlKey: true })
    await ready()
    expect(form.read()).toEqual(duplicated)
    expect(chosen()).toEqual(['el4', 'el3'])
    key('z', { ctrlKey: true })
    expect(chosen()).toEqual(['el2', 'el1'])
    key('y', { ctrlKey: true })
    expect(chosen()).toEqual(['el4', 'el3'])
    expect(form.read()).toEqual(duplicated)
  })

  it('picks covered layers with one tab stop and changes their stacking without losing the selection', async () => {
    const { button, choose, key, chosen, layers, form, svg, touch } = await open()
    for (const tool of ['rect', 'ellipse', 'highlight']) {
      choose(tool)
      button('Add shape').click()
    }
    const [top, middle, bottom] = layers()
    expect(layers().map(row => row.tabIndex)).toEqual([0, -1, -1])
    top!.focus()
    key('ArrowDown', {}, top!)
    expect(document.activeElement).toBe(middle)
    expect(chosen()).toEqual(['el3'])
    key(' ', {}, middle!)
    expect(chosen()).toEqual(['el3', 'el2'])
    key('End', {}, middle!)
    expect(document.activeElement).toBe(bottom)
    key('Enter', {}, bottom!)
    expect(chosen()).toEqual(['el1'])
    expect(button('Send to back').disabled).toBe(true)
    // The selected rectangle is underneath both other layers.
    const original = form.read().elements
    touch('down', 300, 400)
    touch('up', 352, 438)
    expect(form.read().elements[0]).not.toEqual(original[0])
    expect(form.read().elements.slice(1)).toEqual(original.slice(1))
    key('z', { ctrlKey: true })
    button('Bring forward').click()
    expect(form.read().elements.map(e => e.id)).toEqual(['el2', 'el1', 'el3'])
    button('Bring to front').focus()
    button('Bring to front').click()
    expect(layers()[0]?.textContent).toBe('Rectangle 1')
    expect(document.activeElement).toBe(layers()[0])
    expect(button('Bring to front').disabled).toBe(true)
    button('Deselect').click()
    touch('down', 300, 400)
    touch('up', 300, 400)
    expect(chosen()).toEqual(['el1'])
    expect(svg.querySelector('.editor-selection')?.getAttribute('data-id')).toBe('el1')
    layers()[2]!.dispatchEvent(new MouseEvent('click', { bubbles: true, shiftKey: true }))
    button('Send to back').click()
    expect(form.read().elements.map(e => e.id)).toEqual(['el2', 'el1', 'el3'])
    button('Undo').click()
    expect(chosen()).toEqual(['el1', 'el2'])
    expect(layers().map(row => row.dataset.id)).toEqual(['el1', 'el3', 'el2'])
    key('}', { shiftKey: true })
    expect(chosen()).toEqual(['el1', 'el3', 'el2'])
    layers()[0]!.focus()
    key('Delete', {}, layers()[0]!)
    expect(document.activeElement).toBe(svg)
    key('z', { ctrlKey: true })
    expect(chosen()).toHaveLength(3)
  })

  it('exports fractional group moves, alignment and layer order in displayed coordinates on a rotated page', async () => {
    const { el, form, svg, bytes, touch, key, button, check, choose, ready, layers } = await open()
    choose('rect')
    button('Add shape').click()
    key('PageDown')
    await ready()
    const area = el.querySelector('textarea')!
    choose('text')
    area.value = 'First'
    touch('down', 80.25, 90.5)
    choose('text')
    area.value = 'Second'
    el.querySelectorAll<HTMLInputElement>('input[type=number]')[2]!.value = '30'
    touch('down', 480.125, 180.25)
    touch('down', 90, 100, { shiftKey: true })
    touch('up', 90, 100)
    check('Snap to guides').click()
    touch('down', 90, 100)
    touch('up', 105.75, 115.125)
    button('Align top').click()
    const [a, b] = svg.querySelectorAll('.editor-selection')
    expect(Number(a!.getAttribute('y'))).toBeCloseTo(Number(b!.getAttribute('y')), 8)
    check('Align group to page').click()
    button('Align centre').click()
    layers()[1]!.click()
    button('Bring to front').click()
    const preview = [...svg.querySelectorAll('text')].map(t => ({
      label: t.textContent, x: Number(t.getAttribute('x')), y: Number(t.getAttribute('y')),
    }))
    expect(preview.map(t => t.label)).toEqual(['Second', 'First'])
    expect(preview[1]!.y).toBeCloseTo(123.625, 8)
    expect(preview[0]!.x - preview[1]!.x).toBeCloseTo(399.875, 8)
    expect(form.read().elements[0]).toMatchObject({ kind: 'shape', page: 0, x: 228, y: 364 })

    const task = getDocument({ data: await applyEditor(bytes, form.read().elements) })
    try {
      const page = await (await task.promise).getPage(2)
      const view = page.getViewport({ scale: 1 })
      const { items } = await page.getTextContent()
      const notes = items.flatMap(it => {
        if (!('str' in it) || !preview.some(t => t.label === it.str)) return []
        const [x, y] = view.convertToViewportPoint(it.transform[4], it.transform[5])
        return [{ label: it.str, x, y }]
      })
      expect(notes).toEqual(preview.map(t => ({ label: t.label, x: expect.closeTo(t.x, 5), y: expect.closeTo(t.y, 5) })))
    } finally { await task.destroy() }
    controller.abort()
    expect(layers()).toHaveLength(0)
    expect(svg.querySelector('text')).toBeNull()
    expect(area.value).toBe('')
  })
})
