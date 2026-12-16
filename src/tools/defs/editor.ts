import { h } from '../../dom'
import { CancelledError, ValidationError } from '../../lib/errors'
import { missingGlyphWarning } from '../../lib/glyph-warning'
import { outName } from '../../lib/names'
import { isWinAnsiText } from '../../lib/winansi'
import { FONT_STACK, renderTextPng } from '../../lib/stamp-image'
import {
  EDITOR_COLORS, EDITOR_HEX, EDITOR_LEADING, EDITOR_RGB, MAX_EDITOR_ELEMENTS, MAX_FREEHAND_POINTS,
  EditorHistory, alignElements, cloneElements, editorLines, elementBox, hitTest, moveElement, reorderLayers, resizeElement,
  rotationOrigin, screenToPage, selectionMotion,
  type EditorAlignment, type EditorColor, type EditorElement, type EditorGuides, type EditorLineImage,
  type EditorPoint, type EditorTextElement, type LayerMove, type PageSize,
} from '../../lib/editor-model'
import { prepareEditorImage } from '../../lib/editor-image'
import { editorLayers, layerName } from '../../ui/editor-layers'
import { numberField, radioField } from '../../ui/fields'
import type { openPdf as openPdfFn } from '../../lib/render'
import type { ToolDef } from '../types'
import './editor.css'

export interface EditorOptions { elements: EditorElement[] }

type Tool = 'select' | 'text' | 'rect' | 'ellipse' | 'line' | 'arrow' | 'draw' | 'highlight'
type Shape = Exclude<Tool, 'select' | 'text' | 'draw'>
const isShape = (tool: Tool): tool is Shape => tool !== 'select' && tool !== 'text' && tool !== 'draw'
const SVGNS = 'http://www.w3.org/2000/svg'
const svgEl = <K extends keyof SVGElementTagNameMap>(tag: K) => document.createElementNS(SVGNS, tag)
const setAttrs = (el: Element, attrs: Record<string, string | number>) => {
  for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, String(v))
  return el
}

const fontFor = (line: string) => isWinAnsiText(line) ? 'Helvetica, Arial, sans-serif' : FONT_STACK
const clamp = (n: number, min: number, max: number) => Math.max(min, Math.min(max, n))
const rotationTransform = (e: Extract<EditorElement, { kind: 'text' | 'image' }>) => {
  const origin = rotationOrigin(e)
  // SVG's y axis points down, so its positive rotation is clockwise.
  return `rotate(${-e.angle} ${origin.x} ${origin.y})`
}

let seq = 0

const def: ToolDef<EditorOptions> = {
  form({ files, signal }) {
    const file = files[0]!
    let itemSeq = 0
    const nextId = () => `el${++itemSeq}`
    let elements: EditorElement[] = []
    const history = new EditorHistory()
    let selectedIds = new Set<string>()
    let pageIndex = 0
    let pageCount = file.pageCount ?? 0
    let page: PageSize | null = null
    let doc: Awaited<ReturnType<typeof openPdfFn>> | null = null
    let rendering = false
    let pageRender: AbortController | undefined
    let imagePending = false
    let pageUrl: string | null = null
    const imageUrls = new Map<Uint8Array, string>() // duplicates share one preview
    let editRun: EventTarget | string | null = null

    // ----- controls -------------------------------------------------------
    const tool = radioField<Tool>('Tool', [
      ['select', 'Select'], ['text', 'Place text'], ['rect', 'Rectangle'], ['ellipse', 'Ellipse'],
      ['line', 'Line'], ['arrow', 'Arrow'], ['draw', 'Draw'], ['highlight', 'Highlight'],
    ], 'select', 'Drag on the page to draw. For a shape or highlight, you can also press “Add shape”.')
    const color = radioField<EditorColor>('Colour', EDITOR_COLORS.map(c => [c, c[0]!.toUpperCase() + c.slice(1)] as [EditorColor, string]), 'ink')
    const opacity = radioField('Opacity', [['1', 'Full'], ['0.7', '70%'], ['0.4', '40%']], '0.7')
    const fontSize = numberField('Text size', { value: 18, min: 6, max: 200, hint: 'Points (72 to an inch).' })
    const lineWidth = numberField('Line width', { value: 2, min: 0.5, max: 24, step: 0.5, hint: 'Points, for shapes and drawings.' })
    const rotation = numberField('Rotation', { value: 0, min: -180, max: 180, hint: 'Degrees counter-clockwise, for text and images.' })
    const filledBox = h('input', { type: 'checkbox' })
    const filled = h('label', { class: 'choice' }, filledBox, h('span', {}, 'Fill shapes'))
    const textId = `editor-text-${++seq}`
    const textArea = h('textarea', { id: textId, rows: 2, placeholder: 'Text to place', 'aria-describedby': `${textId}-hint` })
    const textFieldEl = h('div', { class: 'field' },
      h('label', { for: textId }, 'Text'),
      textArea,
      h('span', { class: 'hint', id: `${textId}-hint` }, 'Press “Add text” to centre it, or choose “Place text” and tap the page. Typing edits the selected text. Deselect it to start a new note.'))
    const imageInputId = `editor-image-${++seq}`
    const imageInput = h('input', { type: 'file', id: imageInputId, accept: 'image/png,image/jpeg,image/webp,image/gif,image/avif,image/bmp,image/heic,image/heif,image/tiff' })
    const imageFieldEl = h('div', { class: 'field' },
      h('label', { for: imageInputId }, 'Add an image'),
      imageInput,
      h('span', { class: 'hint' }, 'Choose a PNG or JPEG. Other images your browser can open are converted to PNG.'))
    const boldBox = h('input', { type: 'checkbox' })
    const bold = h('label', { class: 'choice' }, boldBox, h('span', {}, 'Bold text'))

    const status = h('p', { class: 'editor-status', 'aria-live': 'polite' })
    const say = (m: string) => { status.textContent = m }
    const undoBtn = h('button', { type: 'button' }, 'Undo')
    const redoBtn = h('button', { type: 'button' }, 'Redo')
    const duplicateBtn = h('button', { type: 'button' }, 'Duplicate')
    const deleteBtn = h('button', { type: 'button' }, 'Delete')
    const addTextBtn = h('button', { type: 'button' }, 'Add text')
    const addShapeBtn = h('button', { type: 'button' }, 'Add shape')
    const deselectBtn = h('button', { type: 'button' }, 'Deselect')
    const selectAllBtn = h('button', { type: 'button' }, 'Select all')
    const multiBox = h('input', { type: 'checkbox' })
    const snapBox = h('input', { type: 'checkbox', checked: true })
    const prevElBtn = h('button', { type: 'button' }, 'Previous item')
    const nextElBtn = h('button', { type: 'button' }, 'Next item')
    const prevPageBtn = h('button', { type: 'button' }, 'Previous page')
    const nextPageBtn = h('button', { type: 'button' }, 'Next page')
    const pageLabel = h('span', { 'aria-live': 'polite' }, '')
    const actions = h('div', { class: 'select-row editor-actions' }, addTextBtn, addShapeBtn, undoBtn, redoBtn, duplicateBtn, deleteBtn)
    const selection = h('div', { class: 'select-row' }, prevElBtn, nextElBtn, selectAllBtn, deselectBtn,
      h('label', { class: 'choice' }, multiBox, h('span', {}, 'Select multiple')),
      h('label', { class: 'choice' }, snapBox, h('span', {}, 'Snap to guides')))
    const pageNav = h('div', { class: 'select-row' }, prevPageBtn, pageLabel, nextPageBtn)
    const layers = editorLayers({ choose, multiple: () => multiBox.checked, shortcut, reorder, align, nudge }, `${textId}-layers`)

    // ----- stage ----------------------------------------------------------
    const svg = svgEl('svg')
    setAttrs(svg, { tabindex: '0', role: 'application', 'aria-label': 'Page preview', 'aria-describedby': `${textId}-select ${textId}-keys` })
    const bg = svgEl('image')
    setAttrs(bg, { x: 0, y: 0, preserveAspectRatio: 'none' })
    const overlay = svgEl('g')
    overlay.setAttribute('pointer-events', 'none')
    svg.append(bg, overlay)
    const stage = h('div', { class: 'editor-stage' }, svg)
    const hint = h('p', { class: 'hint', id: `${textId}-select` },
      'Shift-click or use “Select multiple” to toggle items on the page or in Layers. Drag any selected item to move them together. Guides snap to page and item edges and centres. Select one item to edit its style or drag its blue resize handle.')
    const keys = h('p', { class: 'hint', id: `${textId}-keys` },
      'In the preview, [ and ] select items. Hold Shift to extend the selection. Arrows move by 1 point, Alt + arrows resize one item and Shift takes larger steps. Delete removes, Escape deselects and Page Up / Down switch pages. Use Ctrl or ⌘ with A to select all, D to duplicate, Z to undo or Shift+Z to redo.')
    const el = h('div', { class: 'pdf-editor' }, tool.el, h('div', { class: 'field-row' }, color.el, opacity.el),
      h('div', { class: 'editor-fields' }, textFieldEl, imageFieldEl),
      h('div', { class: 'editor-fields' }, fontSize.el, lineWidth.el, rotation.el),
      h('div', { class: 'field-row' }, bold, filled), actions, selection, hint, pageNav, status,
      h('div', { class: 'editor-workspace' }, stage, layers.el), keys,
      h('p', { class: 'hint' }, 'These additions sit on top of the page. Text underneath may still be selectable. Nothing is removed from the original PDF.'))

    const pageItems = () => elements.filter(e => e.page === pageIndex)
    const picked = () => elements.filter(e => e.page === pageIndex && selectedIds.has(e.id))
    const selected = () => selectedIds.size === 1 ? picked()[0] ?? null : null
    const view = () => ({ page: pageIndex, ids: [...selectedIds] })

    function syncButtons() {
      const focus = document.activeElement
      const inLayers = layers.el.contains(focus)
      addTextBtn.disabled = !page
      addShapeBtn.disabled = !page || !isShape(tool.get())
      imageInput.disabled = !page || imagePending
      undoBtn.disabled = !history.canUndo || !page
      redoBtn.disabled = !history.canRedo || !page
      const items = page ? pageItems() : []
      const has = !!page && selectedIds.size > 0
      deselectBtn.disabled = !has
      duplicateBtn.disabled = !has
      deleteBtn.disabled = !has
      prevElBtn.disabled = nextElBtn.disabled = selectAllBtn.disabled = !items.length
      prevPageBtn.disabled = pageIndex <= 0
      nextPageBtn.disabled = pageIndex >= pageCount - 1
      const label = pageCount ? `Page ${pageIndex + 1} of ${pageCount}` : `Page ${pageIndex + 1}`
      if (pageLabel.textContent !== label) pageLabel.textContent = label
      stage.dataset.tool = tool.get()
      layers.sync(items, page ? selectedIds : new Set())
      // Keep a keyboard target when the last layer disappears or a command
      // just reached its limit and disabled its own button.
      if (page && focus && ((inLayers && !focus.isConnected) ||
        (focus instanceof HTMLButtonElement && el.contains(focus) && focus.disabled))) {
        if (inLayers && items.length) layers.focus()
        else if (focus === undoBtn && !redoBtn.disabled) redoBtn.focus()
        else if (focus === redoBtn && !undoBtn.disabled) undoBtn.focus()
        else svg.focus({ preventScroll: true })
      }
    }

    function syncControlsFromSelection() {
      const sel = selected()
      if (!sel) return
      if (sel.kind === 'text') {
        textArea.value = sel.text
        fontSize.input.value = String(Number(sel.fontSize.toFixed(2)))
        boldBox.checked = sel.bold
        color.set(sel.color)
        rotation.input.value = String(sel.angle)
      } else if (sel.kind === 'image') {
        rotation.input.value = String(sel.angle)
      } else if (sel.kind === 'shape') {
        color.set(sel.stroke)
        lineWidth.input.value = String(sel.strokeWidth)
        filledBox.checked = sel.fill !== null
      } else if (sel.kind === 'freehand') {
        color.set(sel.stroke)
        lineWidth.input.value = String(sel.strokeWidth)
      } else if (sel.kind === 'highlight') {
        color.set(sel.color)
      }
      const op = String(sel.opacity)
      if (op === '1' || op === '0.7' || op === '0.4') opacity.set(op)
    }

    function select(ids: readonly string[], announce = true) {
      if (selected()?.kind === 'text') textArea.value = ''
      selectedIds = new Set(ids)
      editRun = null
      syncControlsFromSelection()
      render()
      syncButtons()
      if (announce) {
        const sel = selected()
        say(sel ? `${layerName(sel)} selected on page ${sel.page + 1}.` : selectedIds.size
          ? `${selectedIds.size} items selected on page ${pageIndex + 1}.` : 'Nothing selected.')
      }
    }
    function choose(id: string, toggle: boolean) {
      if (!page || drag || signal.aborted) return
      tool.set('select')
      const ids = toggle ? new Set(selectedIds) : new Set<string>()
      if (ids.has(id)) ids.delete(id)
      else ids.add(id)
      select([...ids])
    }
    function selectAll() {
      if (!page || drag) return
      tool.set('select')
      select(pageItems().map(e => e.id))
    }
    selectAllBtn.addEventListener('click', selectAll)
    deselectBtn.addEventListener('click', () => { if (!drag) select([]) })
    multiBox.addEventListener('change', () => {
      if (drag) endDrag(false)
      if (multiBox.checked) tool.set('select')
      render()
      syncButtons()
    })

    // ----- rendering ------------------------------------------------------
    function drawElement(node: Element, e: EditorElement) {
      const hex = (c: EditorColor) => EDITOR_HEX[c]
      if (e.kind === 'text') {
        editorLines(e.text).forEach((line, i) => {
          if (!line) return
          const t = svgEl('text')
          setAttrs(t, {
            x: e.x, y: e.y + e.fontSize + i * e.fontSize * EDITOR_LEADING,
            'font-size': e.fontSize, fill: hex(e.color), opacity: e.opacity,
            'font-weight': e.bold ? 700 : 400, 'font-family': fontFor(line),
          })
          if (e.angle) t.setAttribute('transform', rotationTransform(e))
          t.append(document.createTextNode(line))
          node.append(t)
        })
      } else if (e.kind === 'image') {
        let url = imageUrls.get(e.image.bytes)
        if (!url) {
          url = URL.createObjectURL(new Blob([e.image.bytes as BlobPart], { type: e.image.type }))
          imageUrls.set(e.image.bytes, url)
        }
        const im = svgEl('image')
        setAttrs(im, { href: url, x: e.x, y: e.y, width: e.width, height: e.height, opacity: e.opacity, preserveAspectRatio: 'none' })
        if (e.angle) im.setAttribute('transform', rotationTransform(e))
        node.append(im)
      } else if (e.kind === 'highlight') {
        const r = svgEl('rect')
        setAttrs(r, { ...elementBox(e), fill: hex(e.color), 'fill-opacity': e.opacity, stroke: 'none' })
        node.append(r)
      } else if (e.kind === 'shape') {
        const strokeW = e.strokeWidth
        if (e.shape === 'rect') {
          const b = elementBox(e)
          const r = svgEl('rect')
          setAttrs(r, {
            x: b.x, y: b.y, width: b.width, height: b.height,
            fill: e.fill ? hex(e.fill) : 'none', 'fill-opacity': e.fill ? e.opacity : 0,
            stroke: hex(e.stroke), 'stroke-opacity': e.opacity, 'stroke-width': strokeW,
          })
          node.append(r)
        } else if (e.shape === 'ellipse') {
          const b = elementBox(e)
          const c = svgEl('ellipse')
          setAttrs(c, {
            cx: b.x + b.width / 2, cy: b.y + b.height / 2, rx: b.width / 2, ry: b.height / 2,
            fill: e.fill ? hex(e.fill) : 'none', 'fill-opacity': e.fill ? e.opacity : 0,
            stroke: hex(e.stroke), 'stroke-opacity': e.opacity, 'stroke-width': strokeW,
          })
          node.append(c)
        } else {
          const x2 = e.x + e.width, y2 = e.y + e.height
          const line = svgEl('line')
          setAttrs(line, { x1: e.x, y1: e.y, x2, y2, stroke: hex(e.stroke), 'stroke-opacity': e.opacity, 'stroke-width': strokeW, 'stroke-linecap': 'round' })
          node.append(line)
          if (e.shape === 'arrow' && (e.width || e.height)) {
            const phi = Math.atan2(y2 - e.y, x2 - e.x)
            const len = Math.max(10, e.strokeWidth * 4)
            for (const s of [1, -1]) {
              const ha = svgEl('line')
              setAttrs(ha, {
                x1: x2, y1: y2, x2: x2 + len * Math.cos(phi + s * 2.618), y2: y2 + len * Math.sin(phi + s * 2.618),
                stroke: hex(e.stroke), 'stroke-opacity': e.opacity, 'stroke-width': strokeW, 'stroke-linecap': 'round',
              })
              node.append(ha)
            }
          }
        }
      } else { // freehand
        const pl = svgEl('polyline')
        setAttrs(pl, {
          points: e.points.map(p => `${p.x},${p.y}`).join(' '),
          fill: 'none', stroke: hex(e.stroke), 'stroke-opacity': e.opacity, 'stroke-width': e.strokeWidth,
          'stroke-linecap': 'round', 'stroke-linejoin': 'round',
        })
        node.append(pl)
        if (e.points.length === 1) {
          const c = svgEl('circle')
          setAttrs(c, { cx: e.points[0]!.x, cy: e.points[0]!.y, r: e.strokeWidth / 2, fill: hex(e.stroke), 'fill-opacity': e.opacity })
          node.append(c)
        }
      }
    }

    function handleFor(item: EditorElement, size: PageSize) {
      const b = elementBox(item)
      const line = item.kind === 'shape' && (item.shape === 'line' || item.shape === 'arrow')
      const scale = size.width / (svg.getBoundingClientRect().width || size.width)
      const r = 6 * scale
      return {
        x: clamp(line ? item.x + item.width : b.x + b.width + 3 * r, r, size.width - r),
        y: clamp(line ? item.y + item.height : b.y + b.height + 3 * r, r, size.height - r),
        r,
      }
    }

    function render() {
      overlay.replaceChildren()
      const moving = drag?.mode === 'move' ? drag : null
      const draft = drag && drag.mode !== 'move' ? drag : null
      const outlines: EditorElement[] = []
      const visible = new Set<Uint8Array>()
      for (const e of moving?.preview ?? elements) {
        if (!page || e.page !== pageIndex) continue
        if (e.kind === 'image') visible.add(e.image.bytes)
        const item = draft?.next.id === e.id ? draft.next : e
        drawElement(overlay, item)
        if (selectedIds.has(e.id)) outlines.push(item)
      }
      for (const [bytes, url] of imageUrls) {
        if (visible.has(bytes)) continue
        URL.revokeObjectURL(url)
        imageUrls.delete(bytes)
      }
      if (!page) return
      if (draft?.mode === 'create' || draft?.mode === 'draw') {
        drawElement(overlay, draft.next)
        outlines.splice(0, outlines.length, draft.next)
      }
      for (const sel of outlines) {
        const b = elementBox(sel)
        const r = svgEl('rect')
        setAttrs(r, {
          x: b.x - 3, y: b.y - 3, width: b.width + 6, height: b.height + 6,
          class: 'editor-selection', 'data-id': sel.id, fill: 'none', 'vector-effect': 'non-scaling-stroke',
        })
        overlay.append(r)
        if (outlines.length === 1 && tool.get() === 'select' && !multiBox.checked && (b.width || b.height)) {
          const handle = handleFor(sel, page)
          overlay.append(setAttrs(svgEl('circle'), {
            class: 'editor-handle', cx: handle.x, cy: handle.y, r: handle.r, 'vector-effect': 'non-scaling-stroke',
          }))
        }
      }
      if (moving) {
        const { x, y } = moving.guides
        const attrs = { class: 'editor-guide', 'vector-effect': 'non-scaling-stroke', 'aria-hidden': 'true' }
        if (x !== undefined) overlay.append(setAttrs(svgEl('line'), {
          ...attrs, 'data-axis': 'x', x1: x, x2: x, y1: 0, y2: page.height,
        }))
        if (y !== undefined) overlay.append(setAttrs(svgEl('line'), {
          ...attrs, 'data-axis': 'y', x1: 0, x2: page.width, y1: y, y2: y,
        }))
      }
    }

    // ----- page loading ---------------------------------------------------
    function clearPage() {
      pageRender?.abort()
      if (drag) endDrag(false)
      page = null
      imagePending = false
      imageInput.value = ''
      bg.removeAttribute('href')
      if (pageUrl) URL.revokeObjectURL(pageUrl)
      pageUrl = null
      select([], false)
    }

    function showPage(index: number, ids: readonly string[] = []) {
      if (signal.aborted || index < 0 || (pageCount && index >= pageCount) || (page && index === pageIndex)) return
      clearPage()
      pageIndex = index
      selectedIds = new Set(ids)
      syncButtons()
      svg.setAttribute('aria-busy', 'true')
      say(`Loading page ${index + 1}…`)
      void loadPage()
    }

    // A single render at a time. Rapid navigation skips superseded pages;
    // until the viewport is known, there is no guessed size to edit against.
    async function loadPage() {
      if (rendering || signal.aborted) return
      rendering = true
      try {
        const { openPdf, renderThumbnail, warmRenderer } = await import('../../lib/render')
        if (signal.aborted) return
        if (!doc) {
          void warmRenderer().catch(() => {})
          const opened = await openPdf(file.bytes, undefined, signal)
          if (signal.aborted) { void opened.loadingTask.destroy().catch(() => {}); return }
          doc = opened
          pageCount = opened.numPages
          pageIndex = Math.min(pageIndex, pageCount - 1)
          syncButtons()
        }
        while (!signal.aborted) {
          const target = pageIndex
          const request = pageRender = new AbortController()
          try {
            const p = await doc.getPage(target + 1)
            if (request.signal.aborted) continue
            const { width, height } = p.getViewport({ scale: 1 })
            p.cleanup()
            if (!(width > 0 && height > 0 && Number.isFinite(width + height))) throw new Error('Invalid page size')
            // renderThumbnail applies devicePixelRatio. Bound both axes, even
            // for tall receipts on high-density screens.
            const px = Math.min(1000, 2048 / (globalThis.devicePixelRatio || 1) * Math.min(1, width / height))
            const blob = await renderThumbnail(doc, target, px, request.signal).catch(() => null)
            if (request.signal.aborted) continue
            if (blob) {
              pageUrl = URL.createObjectURL(blob)
              bg.setAttribute('href', pageUrl)
            }
            page = { width, height }
            // An intrinsic SVG width plus max-width:100% preserves the exact
            // page ratio at both limits, without an inline style or padding.
            setAttrs(svg, { viewBox: `0 0 ${width} ${height}`, width: `${72 * width / height}vh` })
            setAttrs(bg, { width, height })
            syncControlsFromSelection()
            render()
            const count = elements.filter(e => e.page === target).length
            say(blob ? `Page ${target + 1} of ${pageCount}. ${count} item${count === 1 ? '' : 's'} on this page.`
              : `Page ${target + 1} couldn’t be previewed. The blank page shows only your additions.`)
            return
          } catch {
            if (!request.signal.aborted) throw new Error('Page unavailable')
          }
        }
      } catch {
        if (!signal.aborted) say(`Page ${pageIndex + 1} couldn’t be opened for editing.`)
      } finally {
        pageRender = undefined
        rendering = false
        if (!signal.aborted) {
          svg.setAttribute('aria-busy', 'false')
          syncButtons()
        }
      }
    }

    // ----- editing helpers ------------------------------------------------
    // Elements are replaced, not mutated. Group typing and repeated key
    // presses into one undo step without inspecting any image buffers.
    function change(next: EditorElement[], run: typeof editRun = null) {
      if (!run || run !== editRun) history.push(elements, view())
      elements = next
      editRun = run
    }

    function replacing(items: EditorElement[]) {
      const byId = new Map(items.map(e => [e.id, e]))
      return elements.map(e => byId.get(e.id) ?? e)
    }

    function commitEdit(next: EditorElement[], run: typeof editRun = null) {
      if (!page || drag || elements.every((e, i) => next[i] === e)) return false
      change(next, run)
      render()
      syncButtons()
      return true
    }

    function updateSelected(next: EditorElement, run: typeof editRun = null) {
      const sel = selected()
      if (!sel || sel.id !== next.id || !page) return
      const placed = moveElement(next, 0, 0, page)
      if (sel === placed || Object.entries(placed).every(([k, v]) => Reflect.get(sel, k) === v)) return
      commitEdit(replacing([placed]), run)
    }

    function canAdd(count = 1) {
      if (!page || signal.aborted || drag) return false
      if (elements.length + count <= MAX_EDITOR_ELEMENTS) return true
      say(`That would exceed ${MAX_EDITOR_ELEMENTS} items. Remove some or select fewer.`)
      return false
    }

    function addItem(item: EditorElement, message: string, center = false) {
      if (!page || !canAdd()) return
      const b = elementBox(item)
      const placed = moveElement(item, center ? (page.width - b.width) / 2 - b.x : 0, center ? (page.height - b.height) / 2 - b.y : 0, page)
      change([...elements, placed])
      if (item.kind !== 'freehand') tool.set('select')
      select([item.id], false)
      say(message)
    }

    let measure: CanvasRenderingContext2D | null | undefined
    function layoutText(e: EditorTextElement): EditorTextElement {
      if (measure === undefined) {
        try { measure = document.createElement('canvas').getContext('2d') } catch { measure = null }
      }
      const lines = editorLines(e.text)
      let width = 1
      for (const line of lines) {
        // One CSS pixel at this font size is one SVG viewBox unit. The
        // responsive stage scales the whole page, text and selection together.
        if (measure) measure.font = `${e.bold ? 700 : 400} ${e.fontSize}px ${fontFor(line)}`
        width = Math.max(width, measure?.measureText(line).width ?? line.length * e.fontSize * 0.55)
      }
      return { ...e, width, height: lines.length * e.fontSize * EDITOR_LEADING }
    }

    const textSize = () => clamp(fontSize.input.value ? fontSize.get() : 18, 6, 200)
    const strokeWidth = () => clamp(lineWidth.input.value ? lineWidth.get() : 2, 0.5, 24)
    const angle = () => clamp(rotation.get(), -180, 180)
    function addTextAt(pt?: EditorPoint) {
      if (!canAdd()) return
      const text = textArea.value
      if (!text.trim()) { say('Type the text first, then click the page or press “Add text”.'); textArea.focus(); return }
      const item = layoutText({
        id: nextId(), kind: 'text', page: pageIndex, text,
        x: pt?.x ?? 0, y: pt?.y ?? 0, width: 0, height: 0,
        fontSize: textSize(), bold: boldBox.checked, color: color.get(), opacity: Number(opacity.get()), angle: angle(),
      })
      addItem(item, `Text added on page ${pageIndex + 1}. Arrow keys move it.`, !pt)
      if (!pt) svg.focus()
    }

    function shapeAt(shape: Shape, pt: EditorPoint, width: number, height: number): EditorElement {
      const base = { id: nextId(), page: pageIndex, ...pt, width, height, opacity: Number(opacity.get()) }
      return shape === 'highlight'
        ? { ...base, kind: 'highlight', color: color.get() }
        : { ...base, kind: 'shape', shape, stroke: color.get(), fill: filledBox.checked ? color.get() : null, strokeWidth: strokeWidth(), angle: 0 }
    }

    function addShapeAt(pt?: EditorPoint) {
      const shape = tool.get()
      if (!page || !isShape(shape)) return
      const width = Math.min(page.width / 3, 144)
      const height = shape === 'line' || shape === 'arrow' ? 0 : Math.min(page.height / 4, shape === 'highlight' ? 20 : 72)
      const center = pt ?? { x: page.width / 2, y: page.height / 2 }
      const item = shapeAt(shape, { x: center.x - width / 2, y: center.y - height / 2 }, width, height)
      addItem(item, `Item added on page ${pageIndex + 1}. Drag the blue handle to resize it.`)
      if (!pt) svg.focus()
    }
    addTextBtn.addEventListener('click', () => addTextAt())
    addShapeBtn.addEventListener('click', () => addShapeAt())

    textArea.addEventListener('input', () => {
      const sel = selected()
      if (sel?.kind === 'text') updateSelected(layoutText({ ...sel, text: textArea.value }), textArea)
    })
    textArea.addEventListener('blur', () => { editRun = null })

    const applyStyle = (field?: HTMLInputElement) => {
      const sel = selected()
      if (!sel) return
      const c = color.get(), strength = Number(opacity.get())
      if (sel.kind === 'text') {
        const next = { ...sel, color: c, opacity: strength, bold: boldBox.checked, angle: angle(),
          fontSize: field === fontSize.input ? textSize() : sel.fontSize }
        updateSelected(next.fontSize !== sel.fontSize || next.bold !== sel.bold ? layoutText(next) : next, field)
      } else if (sel.kind === 'image') {
        updateSelected({ ...sel, opacity: strength, angle: angle() }, field)
      } else if (sel.kind === 'shape') {
        updateSelected({ ...sel, stroke: c, opacity: strength, strokeWidth: strokeWidth(), fill: filledBox.checked ? c : null }, field)
      } else if (sel.kind === 'freehand') {
        updateSelected({ ...sel, stroke: c, opacity: strength, strokeWidth: strokeWidth() }, field)
      } else {
        updateSelected({ ...sel, color: c, opacity: strength }, field)
      }
    }
    for (const ctl of [color.el, opacity.el, filled, bold]) ctl.addEventListener('change', () => applyStyle())
    for (const field of [fontSize.input, lineWidth.input, rotation.input]) {
      field.addEventListener('input', () => { if (field.value) applyStyle(field) })
      field.addEventListener('change', () => {
        field.value = String(field === fontSize.input ? textSize() : field === lineWidth.input ? strokeWidth() : angle())
        applyStyle(field)
        editRun = null
      })
    }
    tool.onChange(() => {
      if (drag) endDrag(false)
      select([], false)
      const mode = tool.get()
      if (mode !== 'select') multiBox.checked = false
      if (mode === 'highlight' && color.get() === 'ink' && opacity.get() === '0.7') { color.set('yellow'); opacity.set('0.4') }
      if (isShape(mode)) say('Drag on the page or press “Add shape”.')
      else if (mode === 'draw') say('Drag on the page to draw. Choose Select when you’re done.')
      else say(mode === 'select' ? 'Select an item on the page.' : 'Type your text, then tap the page.')
    })

    // ----- image insertion ------------------------------------------------
    imageInput.addEventListener('change', async () => {
      const f = imageInput.files?.[0]
      const target = page
      if (!f || !target || imagePending || !canAdd()) return
      imagePending = true
      syncButtons()
      say('Preparing image…')
      const current = () => !signal.aborted && page === target
      let rotated = false
      try {
        const image = await prepareEditorImage(f, { onRotatedKept: () => { rotated = true } })
        if (!current()) return
        const bitmap = await createImageBitmap(new Blob([image.bytes as BlobPart], { type: image.type }))
        const { width, height } = bitmap
        bitmap.close()
        if (!current()) return
        const item: EditorElement = {
          id: nextId(), kind: 'image', page: pageIndex, image, opacity: Number(opacity.get()), angle: angle(),
          x: 0, y: 0, width, height,
        }
        const b = elementBox(item)
        const scale = Math.min(target.width * 0.5 / b.width, target.height * 0.8 / b.height, 0.75)
        addItem({ ...item, width: width * scale, height: height * scale }, rotated
          ? 'Image added. Your browser could not turn this photo upright, so it may appear turned in the PDF.'
          : 'Image added in the centre of the page. Drag it to move it.', true)
      } catch (err) {
        if (current()) say(err instanceof ValidationError ? err.message : 'That image could not be read. Use a PNG or JPEG image.')
      } finally {
        if (current()) {
          imagePending = false
          imageInput.value = ''
          syncButtons()
        }
      }
    })

    // ----- undo/redo/delete/duplicate/page nav -----------------------------
    function restore(redo: boolean) {
      if (drag || !page) return
      const next = redo ? history.redo(elements, view()) : history.undo(elements, view())
      if (!next) return
      if (selected()?.kind === 'text') textArea.value = ''
      elements = next
      const restored = history.restoredView!
      if (tool.get() !== 'draw' || restored.ids.length > 1) tool.set('select')
      if (restored.page !== pageIndex) showPage(restored.page, restored.ids)
      else {
        select(restored.ids, false)
        say(`${redo ? 'Redone' : 'Undone'}. ${selectedIds.size} selected.`)
      }
    }
    undoBtn.addEventListener('click', () => restore(false))
    redoBtn.addEventListener('click', () => restore(true))
    function deleteSelection() {
      if (!selectedIds.size || !page || drag) return
      const count = selectedIds.size
      if (selected()?.kind === 'text') textArea.value = ''
      change(elements.filter(e => e.page !== pageIndex || !selectedIds.has(e.id)))
      select([], false)
      say(`Deleted ${count} item${count === 1 ? '' : 's'}. Undo to restore.`)
    }
    deleteBtn.addEventListener('click', deleteSelection)
    function duplicateSelection() {
      const items = picked()
      if (!page || !items.length || !canAdd(items.length)) return
      const copies = cloneElements(items).map(e => ({ ...e, id: nextId() }))
      const motion = selectionMotion(copies, page)
      let moved = motion(12, 12).items
      if (moved[0] === copies[0]) moved = motion(-12, -12).items
      change([...elements, ...moved])
      tool.set('select')
      select(moved.map(e => e.id), false)
      say(`Duplicated ${items.length} item${items.length === 1 ? '' : 's'}. Copies selected.`)
    }
    duplicateBtn.addEventListener('click', duplicateSelection)

    function announcePosition() {
      const boxes = picked().map(elementBox)
      const x = Math.min(...boxes.map(b => b.x)), y = Math.min(...boxes.map(b => b.y))
      say(`Selection: ${+x.toFixed(2)} pt from left, ${+y.toFixed(2)} pt from top.`)
    }
    function nudge(dx: number, dy: number, run: string | null = null) {
      if (!page || drag || !selectedIds.size) return
      const moved = selectionMotion(picked(), page)(dx, dy).items
      if (commitEdit(replacing(moved), run)) announcePosition()
      else say('At the page edge.')
    }
    function align(how: EditorAlignment, toPage: boolean) {
      if (!page || drag || !selectedIds.size) return
      const aligned = alignElements(picked(), page, how, toPage)
      say(commitEdit(replacing(aligned)) ? 'Selection aligned.' : 'Already aligned or at the page edge.')
    }
    function reorder(how: LayerMove) {
      if (!page || drag || !selectedIds.size) return
      const next = reorderLayers(elements, pageIndex, selectedIds, how)
      if (!commitEdit(next)) { say('Already in that position.'); return }
      const actions = { front: 'to front', forward: 'forward', backward: 'backward', back: 'to back' }
      say(`Moved ${selectedIds.size} layer${selectedIds.size === 1 ? '' : 's'} ${actions[how]}.`)
    }
    const cycle = (dir: 1 | -1, extend = false) => {
      if (drag) return
      const list = pageItems()
      if (!list.length) { say('No items on this page yet.'); return }
      const ids = [...selectedIds]
      const at = list.findIndex(e => e.id === ids.at(-1))
      tool.set('select')
      const start = at < 0 ? (dir < 0 ? 0 : -1) : at
      for (let offset = 1; offset <= list.length; offset++) {
        const item = list[(start + dir * offset + list.length) % list.length]!
        if (extend && selectedIds.has(item.id)) continue
        select(extend ? [...ids, item.id] : [item.id])
        return
      }
    }
    prevElBtn.addEventListener('click', () => cycle(-1))
    nextElBtn.addEventListener('click', () => cycle(1))
    prevPageBtn.addEventListener('click', () => showPage(pageIndex - 1))
    nextPageBtn.addEventListener('click', () => showPage(pageIndex + 1))

    // ----- pointer editing -------------------------------------------------
    type Draft = {
      mode: 'move'
      motion: ReturnType<typeof selectionMotion>
      preview: EditorElement[]
      guides: EditorGuides
      moved: boolean
      tap: { id: string; toggle: boolean } | null
    } | {
      mode: 'resize' | 'create' | 'draw'
      original: EditorElement
      next: EditorElement
    }
    type Drag = Draft & { pointerId: number; start: EditorPoint; rect: DOMRect }
    let drag: Drag | null = null

    function pointOf(ev: PointerEvent, size: PageSize, rect: DOMRect) {
      const p = screenToPage(ev.clientX, ev.clientY, rect, size)
      return { x: clamp(p.x, 0, size.width), y: clamp(p.y, 0, size.height) }
    }

    svg.addEventListener('pointerdown', ev => {
      if (signal.aborted || !page || drag || ev.button !== 0 || imagePending) return
      svg.focus({ preventScroll: true })
      // Capture one transform for the whole gesture. A wrapping status or a
      // dismissing touch keyboard must not turn a stationary tap into a move.
      const rect = svg.getBoundingClientRect()
      const pt = pointOf(ev, page, rect)
      const start = (draft: Draft) => {
        drag = { ...draft, pointerId: ev.pointerId, start: pt, rect }
        try { svg.setPointerCapture?.(ev.pointerId) } catch { /* the pointer is no longer active */ }
        if (draft.mode !== 'move') render()
      }
      ev.preventDefault()
      editRun = null
      const t = tool.get()
      if (t === 'select') {
        const sel = selected()
        const toggle = multiBox.checked || ev.shiftKey || ev.ctrlKey || ev.metaKey
        if (sel && !toggle && overlay.querySelector('.editor-handle')) {
          const handle = handleFor(sel, page)
          const radius = handle.r * (ev.pointerType === 'touch' ? 22 / 6 : 1.5)
          if (Math.hypot(pt.x - handle.x, pt.y - handle.y) <= radius) {
            start({ mode: 'resize', original: sel, next: sel })
            return
          }
        }
        const scale = page.width / (rect.width || page.width)
        const touch = ev.pointerType === 'touch'
        const hit = hitTest(elements, pageIndex, pt, scale * (touch ? 22 : 8), touch ? 44 * scale : 0)
        if (!hit) { if (!toggle) select([]); return }
        // Defer reducing a group until a tap is confirmed. This also lets
        // a layer chosen in the list be dragged out from under another.
        const member = selectedIds.has(hit.id)
        const covered = !member && !toggle && !!hitTest(picked(), pageIndex, pt, 0)
        if (!member && !covered) choose(hit.id, toggle)
        const others = elements.filter(e => e.page === pageIndex && !selectedIds.has(e.id))
        start({
          mode: 'move', motion: selectionMotion(picked(), page, others),
          preview: elements, guides: {}, moved: false,
          tap: covered || (member && (toggle || selectedIds.size > 1)) ? { id: hit.id, toggle } : null,
        })
      } else if (!canAdd()) return
      else if (t === 'text') {
        addTextAt(pt)
      } else if (t === 'draw') {
        const item: EditorElement = {
          id: nextId(), kind: 'freehand', page: pageIndex, points: [pt],
          stroke: color.get(), strokeWidth: strokeWidth(), opacity: Number(opacity.get()),
        }
        start({ mode: 'draw', original: item, next: item })
      } else {
        const item = shapeAt(t, pt, 0, 0)
        start({ mode: 'create', original: item, next: item })
      }
    })

    // The draft stays outside the committed list until pointerup. Moving is
    // relative to the original item, so dragging past a page edge cannot drift.
    function dragTo(ev: PointerEvent) {
      if (!page || !drag || drag.pointerId !== ev.pointerId) return
      const pt = pointOf(ev, page, drag.rect)
      const dx = pt.x - drag.start.x, dy = pt.y - drag.start.y
      if (drag.mode === 'move') {
        const scale = page.width / (drag.rect.width || page.width)
        // Resting a finger on a layer should not nudge it to a nearby guide.
        if (!drag.moved && Math.hypot(dx, dy) <= (ev.pointerType === 'touch' ? 3 * scale : 0)) return
        drag.moved = true
        const result = drag.motion(dx, dy, snapBox.checked && (dx || dy) ? 5 * scale : 0)
        drag.preview = replacing(result.items)
        drag.guides = result.guides
        if (ev.type !== 'pointerup') render()
        return
      }
      const original = drag.original
      if (drag.mode === 'resize') drag.next = moveElement(resizeElement(original, dx, dy), 0, 0, page)
      else if (drag.mode === 'create' && (original.kind === 'shape' || original.kind === 'highlight')) {
        const box = { ...original, width: dx, height: dy }
        drag.next = box.kind === 'shape' && (box.shape === 'line' || box.shape === 'arrow')
          ? box : { ...box, ...elementBox(box) }
      } else if (drag.next.kind === 'freehand') {
        const pts = drag.next.points
        const last = pts[pts.length - 1]!
        if (pts.length >= MAX_FREEHAND_POINTS || Math.hypot(pt.x - last.x, pt.y - last.y) < 1.5) return
        pts.push(pt)
      }
      render()
    }
    svg.addEventListener('pointermove', dragTo)

    function endDrag(commit: boolean) {
      if (!drag) return
      const d = drag
      drag = null
      if (svg.hasPointerCapture?.(d.pointerId)) svg.releasePointerCapture(d.pointerId)
      if (commit && !signal.aborted) {
        if (d.mode === 'move') {
          if (d.moved) {
            if (commitEdit(d.preview)) announcePosition()
            else render()
          } else if (d.tap) choose(d.tap.id, d.tap.toggle)
          return
        }
        const item = d.next
        if (d.mode === 'resize') {
          updateSelected(item)
          syncControlsFromSelection()
        } else if (item.kind === 'freehand') {
          addItem(item, item.points.length === MAX_FREEHAND_POINTS ? 'Stroke limit reached. Start another stroke to continue.' : 'Drawing added.')
        } else if (!item.width && !item.height) {
          addShapeAt(d.start)
        } else if ((!item.width || !item.height) && !(item.kind === 'shape' && (item.shape === 'line' || item.shape === 'arrow'))) {
          say('Too small — drag a bigger box.')
        } else {
          addItem(item, 'Item added. Drag the blue handle to resize it.')
        }
      }
      render()
    }
    svg.addEventListener('pointerup', ev => {
      if (drag && ev.pointerId === drag.pointerId) { dragTo(ev); endDrag(true) }
    })
    const cancelDrag = (ev: PointerEvent) => {
      if (drag && ev.pointerId === drag.pointerId) endDrag(false)
    }
    svg.addEventListener('pointercancel', cancelDrag)
    svg.addEventListener('lostpointercapture', cancelDrag)
    snapBox.addEventListener('change', () => { if (drag?.mode === 'move') endDrag(false) })

    // ----- keyboard editing ------------------------------------------------
    // These commands belong to the preview and layer list only. In particular,
    // leave native selection, typing and undo inside the text field alone.
    function shortcut(ev: KeyboardEvent) {
      if (signal.aborted) return true
      if (drag) {
        if (ev.key === 'Escape') { ev.preventDefault(); endDrag(false) }
        return true
      }
      if (!page) return false
      const mod = ev.ctrlKey || ev.metaKey
      const key = ev.key.toLowerCase()
      if (mod && key === 'z') restore(ev.shiftKey)
      else if (mod && key === 'y') restore(true)
      else if (mod && key === 'a') selectAll()
      else if (mod && key === 'd') duplicateSelection()
      else if (ev.key === 'Escape') { tool.set('select'); select([]) }
      else if (ev.key === 'Delete' || ev.key === 'Backspace') deleteSelection()
      else return false
      ev.preventDefault()
      return true
    }
    svg.addEventListener('keydown', ev => {
      if (shortcut(ev)) return
      if (ev.key === 'PageDown') { ev.preventDefault(); showPage(pageIndex + 1); return }
      if (ev.key === 'PageUp') { ev.preventDefault(); showPage(pageIndex - 1); return }
      if (!page) return
      if (ev.key === 'Enter' || ev.key === ' ') {
        ev.preventDefault()
        if (isShape(tool.get())) addShapeAt()
        else if (tool.get() === 'text') addTextAt()
        else cycle(1)
        return
      }
      if (ev.key === '[' || ev.key === '{') { ev.preventDefault(); cycle(-1, ev.shiftKey); return }
      if (ev.key === ']' || ev.key === '}') { ev.preventDefault(); cycle(1, ev.shiftKey); return }
      if (!selectedIds.size) return
      const step = ev.shiftKey ? 10 : 1
      const arrows: Record<string, [number, number]> = {
        ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step],
      }
      if (Object.hasOwn(arrows, ev.key)) {
        ev.preventDefault()
        const [dx, dy] = arrows[ev.key]!
        if (!ev.altKey) nudge(dx, dy, 'move')
        else {
          const sel = selected()
          if (!sel) { say('Select one item to resize.'); return }
          if (sel.kind === 'text' || sel.kind === 'image') {
            const b = elementBox(sel)
            // One point of font size (or longest image side) per key step.
            const k = (dx + dy) / (sel.kind === 'text' ? sel.fontSize : Math.max(b.width, b.height))
            updateSelected(resizeElement(sel, b.width * k, b.height * k), 'resize')
          } else updateSelected(resizeElement(sel, dx, dy), 'resize')
          syncControlsFromSelection()
        }
      }
    })
    svg.addEventListener('keyup', () => { editRun = null })
    svg.addEventListener('blur', () => { editRun = null })

    // ----- lifecycle -------------------------------------------------------
    const resize = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(() => {
      if (!signal.aborted && selectedIds.size) render()
    })
    resize?.observe(svg)
    const onAbort = () => {
      resize?.disconnect()
      clearPage()
      textArea.value = ''
      elements = []
      history.clear()
      el.inert = true
      void doc?.loadingTask.destroy().catch(() => {})
      doc = null
    }
    if (signal.aborted) onAbort()
    else {
      signal.addEventListener('abort', onAbort, { once: true })
      showPage(0)
    }

    return {
      el,
      read() {
        if (signal.aborted) throw new CancelledError('cancelled')
        if (imagePending) throw new ValidationError('Wait for the image to finish loading.')
        if (drag) throw new ValidationError('Finish placing the item before pressing Run.')
        if (!elements.length) throw new ValidationError('Place at least one item on the page first — use the tools above the preview, or press “Add text”.')
        const bad = elements.find(e => e.kind === 'text' && !e.text.trim())
        if (bad) throw new ValidationError('A text item is empty. Type something or delete it.')
        return { elements: cloneElements(elements) }
      },
    }
  },

  async run({ files, ops, signal, progress, warn }, opts) {
    if (signal.aborted) throw new CancelledError('cancelled')
    progress(0, 1, 'Adding your items…')
    const f = files[0]!
    const elements: EditorElement[] = []
    const cache = new Map<string, EditorLineImage>()
    const missing = new Set<string>()
    let clamped = false
    // Render only lines that Helvetica cannot draw. Work sequentially so a
    // duplicate reuses the first PNG and only one canvas is needed at a time.
    for (const e of opts.elements) {
      if (e.kind !== 'text' || e.textImage || e.textImages) { elements.push(e); continue }
      const lines = editorLines(e.text)
      if (lines.every(isWinAnsiText)) { elements.push(e); continue }
      const textImages: EditorTextElement['textImages'] = []
      for (const line of lines) {
        if (isWinAnsiText(line)) { textImages.push(undefined); continue }
        const key = `${e.fontSize}|${e.bold}|${e.color}|${line}`
        let img = cache.get(key)
        if (!img) {
          try {
            const r = await renderTextPng(line, {
              fontSizePt: e.fontSize, color: EDITOR_RGB[e.color], weight: e.bold ? 700 : 400, preserveSpacing: true,
            })
            if (signal.aborted) throw new CancelledError('cancelled')
            for (const m of r.missing) missing.add(m)
            clamped ||= r.clamped
            img = { png: r.png, widthPt: r.widthPt, heightPt: r.heightPt, originXPt: r.originXPt, baselinePt: r.baselinePt }
          } catch (err) {
            if (signal.aborted) throw new CancelledError('cancelled')
            if (err instanceof ValidationError) throw err
            throw new ValidationError('Your browser couldn’t draw this text as a picture. Try a different browser.')
          }
          cache.set(key, img)
        }
        textImages.push(img)
      }
      elements.push({ ...e, textImages })
    }
    const note = missingGlyphWarning([...missing], 'text')
    if (note) warn(note)
    if (clamped) warn('Some long lines were drawn at a lower resolution and may look soft.')
    if (signal.aborted) throw new CancelledError('cancelled')
    const bytes = await ops.run('applyEditor', [f.bytes, elements], signal)
    if (signal.aborted) throw new CancelledError('cancelled')
    const pages = [...new Set(elements.map(e => e.page))].sort((a, b) => a - b)
    warn(`Added ${elements.length} item${elements.length === 1 ? '' : 's'} on page${pages.length === 1 ? '' : 's'} ${pages.map(p => p + 1).join(', ')}.`)
    return [{ name: outName(f.name, 'edited', 'pdf'), type: 'application/pdf', bytes }]
  },
}
export default def
