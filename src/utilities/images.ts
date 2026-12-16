import { h } from '../dom'
import { ValidationError } from '../lib/errors'
import { outName } from '../lib/names'
import type { OutSpec } from '../tools/types'
import { radioField, textField } from '../ui/fields'
import { sizeControls } from '../ui/size-request'
import { bulkImages } from './bulk-images'
import { cropFrame } from './crop'
import { bitmap, contain, context, cover, draw, encode, ext, type Format, full, hint,
  livePreview, num, pixels, row, size, targetJpegBytes, withoutCanvasExif } from './pixels'
import { annotate, compare, palette, stitch } from './pictures'
import { sizeFields } from './portal-fields'
import { checkedLimits, portalHint, portalReport } from './portal-limits'
import type { Editor, Operation, Run, Setup } from './types'
import { textOutput } from './types'

type Transform = (src: ImageBitmap, signal: AbortSignal) => Promise<{ blob: Blob; caption: string }>
function formatField(value: Format, compress: boolean) {
  const webp = document.createElement('canvas').toDataURL('image/webp').startsWith('data:image/webp')
  const choices: [Format, string][] = [['jpeg', 'JPEG']]
  if (!compress) choices.push(['png', 'PNG'])
  if (webp) choices.push(['webp', 'WebP'])
  return radioField('Save as', choices, value === 'webp' && !webp ? 'jpeg' : value,
    `JPEG uses white behind transparent pixels.${webp ? '' : ' This browser cannot export WebP.'}`)
}

function resizeFields(editor: Editor) {
  const mode = radioField('Dimensions', [['px', 'Pixels'], ['percent', 'Percentage'], ['mm', 'Millimetres']], 'px')
  const width = num('Width', 800, 1, 16384, 0.1)
  const height = num('Height', 600, 1, 16384, 0.1)
  const dpi = num('Pixels per inch', 300, 1, 2400)
  const percent = num('Scale (%)', 50, 1, 1000, 0.1)
  const fit = radioField('Aspect ratio', [['width', 'Match width'], ['fit', 'Fit inside'], ['fill', 'Crop to fill'], ['exact', 'Stretch to size']], 'width')
  const dims = row(width, height, dpi, percent)
  function update() {
    const scaled = mode.get() === 'percent'
    fit.el.hidden = scaled
    for (const [field, show] of [[width, !scaled], [height, !scaled && fit.get() !== 'width'], [dpi, mode.get() === 'mm'], [percent, scaled]] as const) {
      field.el.hidden = !show; field.input.disabled = !show
    }
  }
  mode.onChange(() => {
    width.input.value = mode.get() === 'mm' ? '35' : '800'
    height.input.value = mode.get() === 'mm' ? '45' : '600'
    update()
  })
  fit.onChange(update); update()
  editor.options.append(mode.el, fit.el, dims, hint('Physical dimensions calculate the pixel count. Set the same print size in your print dialog.'))
  return (src: ImageBitmap, white: boolean) => {
    if (mode.get() === 'percent') return full(src, size(src.width * percent.get() / 100, src.height * percent.get() / 100), white)
    const unit = (v: number) => mode.get() === 'mm' ? pixels(v, dpi.get()) : v
    const w = unit(width.get()), ht = unit(height.get())
    if (fit.get() === 'width') return full(src, size(w, src.height * w / src.width), white)
    const dest = size(w, ht)
    if (fit.get() === 'fill') return draw(src, cover(src, w / ht), dest, white)
    return full(src, fit.get() === 'exact' ? dest : contain(src, dest), white)
  }
}

function cropFields({ options, signal }: Editor) {
  const frame = cropFrame(signal)
  options.append(frame.el,
    hint('Position the crop between the left or top edge (0) and the opposite edge (100). Presets use a percentage of the largest matching frame.'))
  return frame
}

function stampFields({ options }: Editor) {
  const label = textField('Watermark text', { value: 'DRAFT' })
  const logo = h('input', { type: 'file', accept: 'image/png,image/jpeg,image/webp' })
  const opacity = num('Opacity (%)', 55, 1, 100)
  const scale = num('Width (%)', 32, 1, 95)
  const position = radioField('Position', [['centre', 'Centre'], ['tl', 'Top left'], ['br', 'Bottom right']], 'br')
  options.append(label.el, h('label', { class: 'field' }, 'Logo instead of text (optional)', logo), row(opacity, scale), position.el)
  return async (g: CanvasRenderingContext2D, signal: AbortSignal) => {
    const { width: w, height: ht } = g.canvas
    const file = logo.files?.[0]
    if (!file && !label.get().trim()) throw new ValidationError('Enter watermark text or select a logo.')
    const mark = file ? await bitmap(file, signal) : null
    try {
      g.font = 'bold 100px sans-serif'
      const ratio = mark ? mark.width / mark.height : Math.max(0.1, g.measureText(label.get()).width / 100)
      const width = Math.min(w * scale.get() / 100, ht * 0.8 * ratio), height = width / ratio
      const frac = position.get() === 'centre' ? 0.5 : position.get() === 'tl' ? 0.05 : 0.95
      const x = (w - width) * frac, y = (ht - height) * frac
      g.globalAlpha = opacity.get() / 100
      if (mark) g.drawImage(mark, x, y, width, height)
      else {
        g.font = `bold ${height}px sans-serif`; g.textBaseline = 'top'
        g.strokeStyle = '#000'; g.lineWidth = height / 24; g.fillStyle = '#fff'
        g.strokeText(label.get(), x, y, width); g.fillText(label.get(), x, y, width)
      }
    } finally { mark?.close() }
  }
}

function batch(editor: Editor): Operation {
  const { id, options } = editor
  const crop = id === 'crop-image' ? cropFields(editor) : undefined
  const resize = id === 'resize-image' ? resizeFields(editor) : crop?.draw
  const stamp = id === 'stamp-images' ? stampFields(editor) : null
  const turn = radioField('Direction', [['90', '90° right'], ['180', '180°'], ['270', '90° left'], ['x', 'Flip horizontally'], ['y', 'Flip vertically']], '90')
  const quality = num('Quality (%)', id === 'compress-image' ? 75 : 90, 1, 100)
  const limit = id === 'target-size' ? sizeFields({ minKB: 0, maxKB: 50 }, 'picture') : undefined
  const defaultFormat = ['heic-to-jpg', 'target-size', 'convert-image', 'compress-image'].includes(id) ? 'jpeg' : 'png'
  const format = formatField(defaultFormat, id === 'compress-image')
  if (id === 'heic-to-jpg') options.append(hint('HEIC must be readable by your browser. Only the first still image is used.'))
  if (id === 'rotate-image') options.append(turn.el)
  if (limit) {
    const request = sizeControls(limit.minKB, limit.maxKB, editor.sizeRequest, limit)
    options.append(limit.el, request.el, hint(portalHint))
  }
  if (id !== 'heic-to-jpg' && id !== 'target-size') options.append(format.el)
  if (id !== 'target-size') {
    options.append(quality.el)
    const toggle = () => { quality.el.hidden = quality.input.disabled = format.get() === 'png' }
    format.onChange(toggle); toggle()
  }
  options.append(hint('The first frame is re-encoded without the original metadata. Check the result: re-encoding can increase file size.'))
  const transform: Transform = async (src, signal) => {
    const white = format.get() === 'jpeg'
    function paint() {
      if (resize) return resize(src, white)
      if (id !== 'rotate-image') return full(src, src, white)
      const dir = turn.get()
      const swap = dir === '90' || dir === '270'
      const g = swap ? context(src.height, src.width, white) : context(src.width, src.height, white)
      g.translate(g.canvas.width / 2, g.canvas.height / 2)
      if (dir === 'x' || dir === 'y') g.scale(dir === 'x' ? -1 : 1, dir === 'y' ? -1 : 1)
      else g.rotate(Number(dir) * Math.PI / 180)
      g.drawImage(src, -src.width / 2, -src.height / 2)
      return g
    }
    const g = paint()
    const c = g.canvas
    try {
      if (stamp) await stamp(g, signal)
      const rule = limit?.read()
      const range = rule && checkedLimits(rule)
      const encoded = range ? await targetJpegBytes(c, range.max!, signal, range.min) : await encode(c, format.get(), quality.get() / 100)
      const blob = id === 'strip-exif' ? await withoutCanvasExif(encoded) : encoded
      return { blob, caption: `${c.width} × ${c.height} px · ${rule ? portalReport(blob.size, rule) : `${blob.size} bytes`}` }
    } finally { c.width = 0 }
  }
  return {
    selection: livePreview(editor, transform, crop),
    async run({ files, signal, progress, detail }) {
      const output: OutSpec[] = []
      const report = h('div', { class: 'size-report' })
      for (const [i, file] of files.entries()) {
        progress(`Preparing image ${i + 1} of ${files.length}…`, i, files.length)
        const src = await bitmap(file, signal)
        try {
          const { blob, caption } = await transform(src, signal)
          const extension = ext(format.get())
          const name = outName(file.name, id, extension)
          output.push({ name, type: blob.type, bytes: blob })
          report.append(h('p', {}, `#${i + 1} · ${file.size} bytes → ${caption}`))
        } finally { src.close() }
      }
      detail(report)
      return output
    },
  }
}

function splitOrIcon({ id, options }: Editor): Operation {
  const cols = num('Columns', 2, 1, 16), rows = num('Rows', 2, 1, 16)
  if (id === 'split-image') options.append(row(cols, rows))
  else options.append(hint('Icons use a centred square crop. Save the full set with Download all.'))
  return { async run({ files, signal }) {
    const src = await bitmap(files[0]!, signal)
    const output: OutSpec[] = []
    async function piece(area: ReturnType<typeof cover>, name: string, dest = size(area.width, area.height)) {
      signal.throwIfAborted()
      const { canvas } = draw(src, area, dest)
      try { output.push({ name, type: 'image/png', bytes: await encode(canvas, 'png') }) }
      finally { canvas.width = 0 }
    }
    try {
      if (id === 'favicon') {
        for (const n of [16, 32, 48, 64, 180, 192, 512]) await piece(cover(src, 1), `icon-${n}.png`, size(n, n))
      } else {
        if (src.width < cols.get() || src.height < rows.get()) throw new ValidationError('Choose fewer rows or columns than the image has pixels.')
        const x = (n: number) => Math.floor(src.width * n / cols.get())
        const y = (n: number) => Math.floor(src.height * n / rows.get())
        for (let r = 0; r < rows.get(); r++) for (let c = 0; c < cols.get(); c++) {
          await piece({ x: x(c), y: y(r), width: x(c + 1) - x(c), height: y(r + 1) - y(r) }, `tile-${r + 1}-${c + 1}.png`)
        }
      }
      return output
    } finally { src.close() }
  } }
}

async function imageInfo(ctx: Run) {
  const { parse } = await import('exifr')
  const entries = []
  for (const f of ctx.files) {
    ctx.signal.throwIfAborted()
    let dimensions = 'Not decoded'
    try {
      const b = await bitmap(f, ctx.signal)
      dimensions = `${b.width} × ${b.height}`; b.close()
    } catch { ctx.signal.throwIfAborted() }
    const tags = await parse(await f.arrayBuffer(), { gps: true, exif: true, tiff: true }).catch(() => undefined)
    entries.push({ name: f.name, dimensions, bytes: f.size, tags: tags ?? 'No readable EXIF tags' })
  }
  ctx.note('Only readable tags are shown. Missing tags here do not prove that a file contains no metadata.')
  return [textOutput(JSON.stringify(entries, null, 2), 'metadata.json', 'application/json')]
}

function ocr({ options, signal }: Editor): Operation {
  const language = radioField('Language', [['eng', 'English'], ['hin', 'Hindi'], ['guj', 'Gujarati']], 'eng')
  options.append(language.el, hint('One language per run. Review the text before using it, especially for handwriting or poor scans.'))
  let release: (() => void) | undefined
  signal.addEventListener('abort', () => release?.(), { once: true })
  return { async run(ctx) {
    const [{ ocrEngine, stopOcrEngine, recognise }, { linesFromBlocks }, { pageText }] = await Promise.all([
      import('../lib/ocr-engine'), import('../lib/ocr-lines'), import('../lib/ocr-text'),
    ])
    ctx.signal.throwIfAborted()
    release = stopOcrEngine
    ctx.signal.addEventListener('abort', stopOcrEngine, { once: true })
    ctx.progress('Loading recognition files…')
    const engine = await ocrEngine(language.get())
    const parts = []
    for (const [i, f] of ctx.files.entries()) {
      const src = await bitmap(f, ctx.signal)
      try {
        const { canvas } = full(src, contain(src, { width: 3500, height: 3500 }, false), true)
        const blob = await encode(canvas, 'png'); canvas.width = 0
        ctx.signal.throwIfAborted()
        const blocks = await recognise(engine, blob, 300, p => ctx.progress(`Reading image ${i + 1}…`, i + p, ctx.files.length))
        parts.push(pageText(linesFromBlocks(blocks)))
      } finally { src.close() }
    }
    if (!parts.some(s => s.trim())) throw new ValidationError('No words recognised. Try the correct language and a clearer image.')
    if (parts.some(s => !s.trim())) ctx.note('No words were recognised in some images.')
    return [textOutput(parts.join('\n\n'), 'recognised.txt')]
  } }
}

const setup: Setup = editor => {
  switch (editor.id) {
    case 'bulk-images': return bulkImages(editor, formatField('webp', false))
    case 'compare-images': return compare(editor)
    case 'stitch-images': return stitch(editor)
    case 'annotate': return annotate(editor)
    case 'image-info': return { run: imageInfo }
    case 'image-to-text': return ocr(editor)
    case 'split-image': case 'favicon': return splitOrIcon(editor)
    case 'palette': return { run: palette }
    default: return batch(editor)
  }
}
export default setup
