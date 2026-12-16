import { h } from '../dom'
import { ValidationError } from '../lib/errors'
import { radioField, textField } from '../ui/fields'
import { bitmap, contain, context, encode, full, hint, num, row } from './pixels'
import { type Run, type Setup, textOutput } from './types'

export const stitch: Setup = ({ options }) => {
  const direction = radioField('Join', [['across', 'Horizontally'], ['down', 'Vertically']], 'across')
  const gap = num('Gap (px)', 0, 0, 1000)
  options.append(direction.el, gap.el, hint('Pictures keep their original size, in selection order. Gaps and unused space are transparent.'))
  return { async run({ files, signal, progress }) {
    const across = direction.get() === 'across'
    let length = gap.get() * (files.length - 1), breadth = 0
    // Measure in a first pass to avoid retaining a batch of decoded images.
    for (const f of files) {
      const src = await bitmap(f, signal)
      length += across ? src.width : src.height
      breadth = Math.max(breadth, across ? src.height : src.width)
      src.close()
    }
    const g = across ? context(length, breadth) : context(breadth, length)
    let at = 0
    for (const [i, f] of files.entries()) {
      progress(`Joining image ${i + 1}…`, i, files.length)
      const src = await bitmap(f, signal)
      g.drawImage(src, across ? at : 0, across ? 0 : at)
      at += gap.get() + (across ? src.width : src.height)
      src.close()
    }
    return [{ name: 'joined.png', type: 'image/png', bytes: await encode(g.canvas, 'png') }]
  } }
}

function thumbnail(src: ImageBitmap, label: string) {
  const box = contain(src, { width: 640, height: 480 }, false)
  const { canvas } = full(src, { width: Math.max(1, box.width), height: Math.max(1, box.height) })
  canvas.setAttribute('aria-label', label)
  return canvas
}
export const compare: Setup = ({ options }) => {
  options.append(hint('Use two images with identical pixel dimensions. The download is an absolute difference map. Black means identical.'))
  return { async run({ files, detail, signal, note }) {
    const a = await bitmap(files[0]!, signal)
    let b: ImageBitmap | undefined
    try {
      b = await bitmap(files[1]!, signal)
      const { width, height } = a
      if (b.width !== width || b.height !== height) throw new ValidationError('The dimensions differ. Resize one image first to compare matching pixels.')
      const left = thumbnail(a, 'First image'), right = thumbnail(b, 'Second image')
      const g = context(left.width, left.height)
      g.canvas.setAttribute('aria-label', 'Image comparison')
      const slider = h('input', { type: 'range', min: 0, max: 100, value: 50 })
      const paint = () => {
        const x = Math.round(g.canvas.width * slider.valueAsNumber / 100)
        g.clearRect(0, 0, g.canvas.width, g.canvas.height)
        g.drawImage(left, 0, 0)
        g.save(); g.beginPath(); g.rect(x, 0, g.canvas.width - x, g.canvas.height); g.clip()
        g.clearRect(x, 0, g.canvas.width - x, g.canvas.height); g.drawImage(right, 0, 0); g.restore()
      }
      slider.addEventListener('input', paint); paint()
      detail(h('div', {}, h('div', { class: 'side-by-side' }, left, right),
        h('label', { class: 'field' }, 'Slide to compare', slider), g.canvas))
      const pixels = full(a)
      const one = pixels.getImageData(0, 0, width, height)
      pixels.clearRect(0, 0, width, height)
      pixels.drawImage(b, 0, 0)
      const two = pixels.getImageData(0, 0, width, height).data
      let changed = 0
      for (let i = 0; i < two.length; i += 4) {
        const alpha = Math.abs(one.data[i + 3]! - two[i + 3]!)
        for (let j = i; j < i + 3; j++) one.data[j] = Math.max(alpha, Math.abs(one.data[j]! - two[j]!))
        one.data[i + 3] = 255
        if (one.data[i] || one.data[i + 1] || one.data[i + 2]) changed++
      }
      pixels.putImageData(one, 0, 0)
      note(`${changed} of ${width * height} pixels differ (${(100 * changed / (width * height)).toFixed(2)}%).`)
      return [{ name: 'difference.png', type: 'image/png', bytes: await encode(pixels.canvas, 'png') }]
    } finally { a.close(); b?.close() }
  } }
}

export async function palette({ files, signal, detail }: Run) {
  const src = await bitmap(files[0]!, signal)
  try {
    const c = thumbnail(src, 'Sampled image')
    const data = c.getContext('2d')!.getImageData(0, 0, c.width, c.height).data
    const counts = new Map<number, number[]>()
    for (let i = 0; i < data.length; i += 4) {
      if (data[i + 3]! < 128) continue
      const key = (data[i]! >> 4) * 256 + (data[i + 1]! >> 4) * 16 + (data[i + 2]! >> 4)
      const bin = counts.get(key) ?? [0, 0, 0, 0]
      for (let j = 0; j < 3; j++) bin[j] = bin[j]! + data[i + j]!
      bin[3] = bin[3]! + 1
      counts.set(key, bin)
    }
    const colours = [...counts.values()].sort((a, b) => b[3]! - a[3]!).slice(0, 8)
      .map(bin => '#' + bin.slice(0, 3).map(v => Math.round(v / bin[3]!).toString(16).padStart(2, '0')).join(''))
    if (!colours.length) throw new ValidationError('There are no opaque colours to sample.')
    const g = context(80 * colours.length, 70)
    colours.forEach((colour, i) => { g.fillStyle = colour; g.fillRect(80 * i, 0, 80, 70) })
    g.canvas.setAttribute('aria-label', `Palette: ${colours.join(', ')}`)
    detail(g.canvas)
    return [textOutput(colours.join('\n'), 'palette.txt')]
  } finally { src.close() }
}

interface Mark { kind: string; x: number; y: number; endX: number; endY: number; text: string }
// A pair of sliding box filters also works in browsers without canvas.filter.
function soften(g: CanvasRenderingContext2D, x: number, y: number, w: number, ht: number, radius: number) {
  const image = g.getImageData(x, y, w, ht)
  const buf = new Uint8ClampedArray(image.data.length)
  function pass(src: Uint8ClampedArray, dst: Uint8ClampedArray, lines: number, length: number, stride: number, step: number) {
    for (let l = 0; l < lines; l++) for (let ch = 0; ch < 4; ch++) {
      const at = l * stride + ch
      const read = (i: number) => src[at + Math.min(length - 1, Math.max(0, i)) * step]!
      let sum = 0
      for (let i = -radius; i <= radius; i++) sum += read(i)
      for (let i = 0; i < length; i++) {
        dst[at + i * step] = sum / (2 * radius + 1)
        sum += read(i + radius + 1) - read(i - radius)
      }
    }
  }
  pass(image.data, buf, ht, w, 4 * w, 4)
  pass(buf, image.data, w, ht, 4, 4 * w)
  g.putImageData(image, x, y)
}

function paintMark(g: CanvasRenderingContext2D, m: Mark) {
  const { width, height } = g.canvas
  const x = Math.round(m.x * width / 100), y = Math.round(m.y * height / 100)
  const endX = Math.round(m.endX * width / 100), endY = Math.round(m.endY * height / 100)
  const dx = endX - x, dy = endY - y
  const line = Math.max(2, Math.min(width, height) / 150)
  g.lineWidth = line; g.fillStyle = g.strokeStyle = '#de4226'
  if (m.kind === 'arrow') {
    const angle = Math.atan2(dy, dx)
    g.beginPath(); g.moveTo(x, y); g.lineTo(endX, endY)
    for (const a of [angle + 0.55, angle - 0.55]) {
      g.moveTo(endX, endY); g.lineTo(endX - line * 4 * Math.cos(a), endY - line * 4 * Math.sin(a))
    }
    g.stroke()
  } else if (m.kind === 'text') {
    g.font = `bold ${line * 5}px sans-serif`; g.textBaseline = 'top'; g.fillText(m.text, x, y)
  } else if (m.kind === 'highlight') {
    g.fillStyle = 'rgba(255,210,0,0.48)'; g.fillRect(x, y, dx, dy)
  } else if (dx && dy) soften(g, Math.min(x, endX), Math.min(y, endY), Math.abs(dx), Math.abs(dy), Math.ceil(line * 2))
}

export const annotate: Setup = ({ options, changed, signal }) => {
  const mode = radioField('Mark', [['arrow', 'Arrow'], ['highlight', 'Highlight'], ['blur', 'Blur'], ['text', 'Text']], 'arrow')
  const x = num('Start X (%)', 20, 0, 100, 0.1), y = num('Start Y (%)', 20, 0, 100, 0.1)
  const endX = num('End X (%)', 70, 0, 100, 0.1), endY = num('End Y (%)', 55, 0, 100, 0.1)
  const text = textField('Annotation', { value: 'Note' })
  const add = h('button', { type: 'button' }, 'Add mark'), undo = h('button', { type: 'button' }, 'Undo')
  const board = h('canvas', { class: 'draw-board', 'aria-label': 'Screenshot preview', hidden: true })
  const status = h('p', { 'aria-live': 'polite' })
  options.append(mode.el, text.el, row(x, y, endX, endY), hint('Drag on the screenshot or enter percentages and choose Add mark. Blur is a visual effect; details may still be readable.'),
    h('div', { class: 'field-row' }, add, undo), status, board)
  const marks: Mark[] = []
  let original: HTMLCanvasElement | undefined, generation = 0
  function render(preview?: Mark) {
    board.hidden = !original; add.disabled = !original; undo.disabled = !marks.length
    status.textContent = original ? `${marks.length} marks` : ''
    if (!original) return
    const g = board.getContext('2d')!
    g.clearRect(0, 0, board.width, board.height); g.drawImage(original, 0, 0)
    for (const m of marks) paintMark(g, m)
    if (preview) paintMark(g, preview)
  }
  const mark = () => ({ kind: mode.get(), x: x.get(), y: y.get(), endX: endX.get(), endY: endY.get(), text: text.get() })
  add.onclick = () => {
    if (![x, y, endX, endY].every(f => f.input.reportValidity())) return
    if (marks.length >= 100) { status.textContent = 'Use at most 100 marks per run.'; return }
    marks.push(mark()); changed(); render()
  }
  undo.onclick = () => { marks.pop(); changed(); render() }
  function point(e: PointerEvent, start = false) {
    const rect = board.getBoundingClientRect()
    const coord = (d: number) => Math.min(100, Math.max(0, d * 100)).toFixed(1)
    const left = coord((e.clientX - rect.left) / rect.width), top = coord((e.clientY - rect.top) / rect.height)
    if (start) { x.input.value = left; y.input.value = top }
    endX.input.value = left; endY.input.value = top
  }
  board.addEventListener('pointerdown', e => { board.setPointerCapture(e.pointerId); point(e, true) })
  board.addEventListener('pointermove', e => {
    if (!board.hasPointerCapture(e.pointerId)) return
    point(e); render(mark())
  })
  board.addEventListener('pointerup', e => {
    if (board.hasPointerCapture(e.pointerId)) { point(e); add.click() }
  })
  board.addEventListener('pointercancel', () => render())
  return {
    selection(files) {
      const mine = ++generation
      marks.length = 0; original = undefined; board.width = 0; render()
      if (!files[0]) return
      void bitmap(files[0], signal).then(src => {
        try {
          if (mine !== generation) return
          original = thumbnail(src, 'Original')
          board.width = original.width; board.height = original.height; render()
        } finally { src.close() }
      }).catch(() => { if (mine === generation && !signal.aborted) status.textContent = 'Cannot preview this image.' })
    },
    async run(ctx) {
      if (!marks.length) throw new ValidationError('Add at least one mark to the screenshot first.')
      const src = await bitmap(ctx.files[0]!, ctx.signal)
      try {
        const g = full(src)
        for (const m of marks) paintMark(g, m)
        return [{ name: 'annotated.png', bytes: await encode(g.canvas, 'png'), type: 'image/png' }]
      } finally { src.close() }
    },
  }
}
