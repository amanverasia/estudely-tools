import { h } from '../dom'
import { abortable } from '../lib/abortable'
import { SAMPLE_EDGE, type ScanAssessment, type ScanFinding } from '../lib/scan-quality'
import type { RgbaImage } from '../lib/scan-pixels'

export type QualitySource =
  | { file: File; original?: File }
  | { before: HTMLCanvasElement; after: HTMLCanvasElement; edit: () => void }

interface Frame { label: string; canvas: HTMLCanvasElement }
const zones = ['Top left', 'Top', 'Top right', 'Left', 'Centre', 'Right', 'Bottom left', 'Bottom', 'Bottom right']
const advice: Record<ScanFinding['kind'], [string, string]> = {
  dark: ['Likely underexposure', 'Most of the page is dark. Use even light and retake without casting a shadow.'],
  glare: ['Possible glare', 'A bright area may hide marks. Try indirect light with the flash off.'],
  blur: ['Possible blur', 'Edges look soft. Hold the camera steady, tap to focus and retake.'],
  tilt: ['Possible tilt', 'Lines seem slanted. Align the corners or straighten the page in Deskew scans.'],
  edge: ['Possible cut edge', 'Marks reach the margin. Widen the crop or retake with space around the sheet.'],
}

const text = (s: string) => h('span', { 'data-i18n': true }, s)

// Read only from the displayed previews. The worker receives fresh, bounded
// copies, never the original pixels needed for export or later corrections.
function sample({ canvas }: Frame): RgbaImage {
  const scale = Math.min(1, SAMPLE_EDGE / Math.max(canvas.width, canvas.height))
  const width = Math.max(1, Math.round(canvas.width * scale)), height = Math.max(1, Math.round(canvas.height * scale))
  const scratch = h('canvas', { width, height })
  try {
    const ctx = scratch.getContext('2d', { alpha: false })!
    ctx.drawImage(canvas, 0, 0, width, height)
    return { width, height, data: ctx.getImageData(0, 0, width, height).data }
  } finally { scratch.width = scratch.height = 0 }
}

async function measure(frames: Frame[], signal: AbortSignal) {
  signal.throwIfAborted()
  const worker = new Worker(new URL('../worker/scan-quality.worker.ts', import.meta.url), { type: 'module', name: 'scan-quality' })
  try {
    return await abortable(new Promise<ScanAssessment[]>((resolve, reject) => {
      worker.onmessage = ({ data }) => resolve(data)
      worker.onerror = event => { event.preventDefault(); reject(new Error('Quality check unavailable')) }
      worker.onmessageerror = () => reject(new Error('Invalid response'))
      const pixels = frames.map(sample)
      worker.postMessage(pixels, pixels.map(p => p.data.buffer as ArrayBuffer))
    }), signal)
  } finally { worker.terminate() }
}

function report(label: string, { findings, limited }: ScanAssessment) {
  const result = h('div', { class: 'scan-quality-report' }, h('strong', { 'data-i18n': true }, label))
  for (const finding of findings) {
    const [title, reason] = advice[finding.kind]
    const area = 'zone' in finding && finding.zone !== undefined ? zones[finding.zone]! : 'Whole page'
    result.append(h('p', {}, h('strong', { 'data-i18n': true }, title), ' · ',
      finding.kind === 'edge' ? text(finding.side) : text(area), ' — ', text(reason)))
  }
  if (limited) result.append(text('Uncertain. Too little clear detail to judge blur or tilt. Check faint marks and blank areas by eye.'))
  else if (!findings.length) result.append(text('No obvious issue in this preview.'))
  return result
}

function figure({ canvas, label }: Frame) {
  canvas.setAttribute('role', 'img')
  canvas.setAttribute('aria-label', label)
  return h('figure', {}, h('figcaption', { 'data-i18n': true }, label), canvas)
}

// Show the same relative third of both pictures. A single file still has
// a full-page reference beside the detail. No new decode on zoom or pan.
function comparison(frames: Frame[], photo: boolean, focus: number, signal: AbortSignal) {
  const toggle = h('button', { type: 'button', 'aria-expanded': 'false' }, 'Zoom comparison')
  const grid = h('div', { class: 'scan-quality-pair' })
  const picker = h('div', { class: 'scan-quality-zones', role: 'group', 'aria-label': 'Zoom area', hidden: true })
  const position = h('span', { 'aria-live': 'polite', class: 'sr-only', 'data-i18n': true })
  const problem = h('span', { 'aria-live': 'polite', 'data-i18n': true })
  const crops: HTMLCanvasElement[] = []
  function release() {
    for (const c of crops) c.width = c.height = 0
    crops.length = 0
    grid.replaceChildren()
  }
  signal.addEventListener('abort', release, { once: true })
  function draw() {
    release()
    if (picker.hidden) {
      if (!photo) grid.append(...frames.map(figure))
      return
    }
    try {
      if (frames.length === 1) grid.append(figure(frames[0]!))
      for (const { canvas, label } of frames) {
        const width = Math.ceil(canvas.width / 3), height = Math.ceil(canvas.height / 3)
        const x = Math.round((canvas.width - width) * (focus % 3) / 2)
        const y = Math.round((canvas.height - height) * Math.floor(focus / 3) / 2)
        const crop = h('canvas', { width, height })
        crops.push(crop)
        crop.getContext('2d')!.drawImage(canvas, x, y, width, height, 0, 0, width, height)
        grid.append(figure({ label: frames.length === 1 ? 'Zoomed detail' : label, canvas: crop }))
      }
    } catch {
      picker.hidden = true
      toggle.setAttribute('aria-expanded', 'false')
      toggle.textContent = 'Zoom comparison'
      toggle.focus()
      problem.textContent = 'Zoom is unavailable. Review the full preview instead.'
      draw()
      return
    }
    buttons.forEach((button, i) => { button.setAttribute('aria-pressed', String(i === focus)) })
    position.textContent = zones[focus]!
  }
  const buttons = zones.map((label, i) => {
    const button = h('button', { type: 'button' }, label)
    button.addEventListener('click', () => { focus = i; draw() }, { signal })
    return button
  })
  picker.append(...buttons)
  toggle.addEventListener('click', () => {
    problem.textContent = ''
    picker.hidden = !picker.hidden
    toggle.setAttribute('aria-expanded', String(!picker.hidden))
    toggle.textContent = picker.hidden ? 'Zoom comparison' : 'Close zoom'
    draw()
  }, { signal })
  draw()
  return h('div', { class: 'scan-quality-compare' }, toggle, position, problem, picker, grid)
}

export async function reviewScan(source: QualitySource, page: number, signal: AbortSignal, onPages: (total: number) => void) {
  const frames: Frame[] = []
  let unavailable = false
  if ('file' in source) {
    const { scanQualityCanvas } = await abortable(import('../lib/scan-quality-file'), signal)
    let pages = 0
    const current = await scanQualityCanvas(source.file, page, signal, total => { pages = total; onPages(total) })
    const compare = source.original && source.original !== source.file
    if (compare && source.original) {
      try {
        const canvas = await scanQualityCanvas(source.original, page, signal, total => {
          if (total !== pages) throw new Error('Different page counts')
        })
        frames.push({ label: 'Original', canvas })
      } catch { signal.throwIfAborted(); unavailable = true }
    }
    frames.push({ label: compare ? 'Corrected copy' : 'Current file', canvas: current })
  } else {
    frames.push({ label: 'Original', canvas: source.before }, { label: 'Corrected preview', canvas: source.after })
  }
  const results = await measure(frames, signal)
  signal.throwIfAborted()
  const located = results.flatMap(r => r.findings).reverse().find(f => 'zone' in f && f.zone !== undefined)
  const zone = located && 'zone' in located ? located.zone ?? 4 : 4
  const view = h('div', { class: 'scan-quality-review' },
    text('Advice only. A small preview can miss problems or flag blank forms, handwriting and photos. Check readability yourself. File rules and downloads are unaffected.'),
    h('div', { class: 'scan-quality-pair' }, ...frames.map((frame, i) => report(frame.label, results[i]!))),
    unavailable ? text('Original comparison unavailable. Only the current file was checked.') : null,
    comparison(frames, 'before' in source, zone, signal))
  if ('edit' in source && source.before.width > 1 && source.before.height > 1) {
    const edit = h('button', { type: 'button' }, 'Straighten with corners')
    edit.addEventListener('click', source.edit, { signal })
    view.append(h('div', { class: 'scan-quality-actions' }, edit,
      text('Align all four corners for this photo. For a retake, use Take a photo, move the new photo into place and remove the old one.')))
  }
  return view
}
