import { h } from '../dom'
import { ValidationError } from '../lib/errors'
import { outName } from '../lib/names'
import { numberField, radioField } from '../ui/fields'
import { loadMatteModel, matteEngine } from './background-client'
import { type MatteModel, matteSize, type Sample } from './background-matte'
import { bitmap, encode, full, hint, row, type Size } from './pixels'
import type { Setup } from './types'
import './background.css'

function supported() {
  if (typeof Worker !== 'function' || typeof createImageBitmap !== 'function' ||
    typeof ImageData !== 'function' || typeof fetch !== 'function') return false
  try {
    const canvas = document.createElement('canvas')
    return !!canvas.getContext('2d') && typeof canvas.toBlob === 'function'
  } catch { return false }
}

function readImage(src: ImageBitmap) {
  try {
    const size = matteSize(src.width, src.height)
    if (size.width < 2 || size.height < 2)
      throw new ValidationError('Choose an image with at least two pixels on each side after resizing.')
    return full(src, size)
  } finally { src.close() }
}

// The utility frame appends the encoded PNG preview immediately after
// details. Inspect that very image instead of keeping a second bitmap.
function review({ width, height }: Size, refine: HTMLInputElement) {
  const surface = radioField('Inspect edges', [
    ['grid', 'Checkerboard'], ['light', 'Light'], ['dark', 'Dark'], ['mask', 'Alpha mask'],
  ], 'grid', 'In the mask, white stays, black disappears and grey is partly transparent. The preview background is never saved.')
  const zoom = radioField('Preview zoom', [['fit', 'Fit'], ['1', 'Actual size'], ['2', '2×']], 'fit')
  const panel = h('div', { class: 'matte-review', 'data-surface': 'grid', 'data-zoom': 'fit' },
    h('p', {}, `PNG · ${width} × ${height} px`),
    surface.el, row(zoom, { el: h('button', { type: 'button', click: () => {
      refine.focus()
      refine.scrollIntoView({ block: 'center' })
    } }, 'Refine cutout') }))
  surface.onChange(() => { panel.dataset.surface = surface.get() })
  zoom.onChange(() => {
    const figure = panel.nextElementSibling
    const image = figure?.querySelector('img')
    if (!figure || !image) return
    const value = zoom.get()
    panel.dataset.zoom = value
    if (value === 'fit') {
      image.removeAttribute('width')
      figure.removeAttribute('tabindex')
      figure.removeAttribute('aria-label')
    } else {
      image.width = width * Number(value)
      figure.setAttribute('tabindex', '0')
      figure.setAttribute('aria-label', 'Zoomed cutout. Scroll with the arrow keys.')
    }
  })
  return panel
}

const setup: Setup = editor => {
  if (!supported()) {
    const message = 'Background removal is unavailable in this browser. It needs module workers, image decoding and Canvas 2D with PNG export.'
    const notice = h('p', { class: 'notice' }, message)
    editor.options.append(notice)
    return {
      selection(files) { notice.hidden = !!files.length },
      validate: () => message,
      async run() { throw new ValidationError(message) },
    }
  }
  const optIn = h('input', { type: 'checkbox' })
  const consent = h('div', { class: 'matte-model' },
    h('label', { class: 'choice' }, optIn, h('span', {}, 'Load the colour model from this site on Run (about 2 KB)')),
    hint('For offline use, choose “Background removal model” separately in Offline copy.'))
  const tolerance = numberField('Background tolerance', {
    value: 12, min: 1, max: 100,
    hint: '1–100. Lower it if the subject fades. Raise it if background remains.',
  })
  tolerance.input.required = true
  const edges = radioField('Edges', [['natural', 'Natural'], ['crisp', 'Crisp']], 'natural',
    'Keep soft transitions or cut a hard outline.')
  const sample = radioField<Sample>('Sample background from', [
    ['border', 'Whole border'], ['tl', 'Top left'], ['tr', 'Top right'], ['bl', 'Bottom left'], ['br', 'Bottom right'],
  ], 'border', 'If the subject fills most of the border, choose a corner that shows only the background.')
  const enclosed = h('input', { type: 'checkbox' })
  editor.options.append(
    hint('Works by colour. Similar shades, hair, shadows and busy backgrounds can give poor results.'),
    row(tolerance, edges), sample.el,
    h('label', { class: 'choice' }, enclosed, h('span', {}, 'Also remove matching areas inside the subject, such as gaps in a handle')),
    hint('First frame only. Larger pictures are reduced to fit 4.19 megapixels and 4,096 px per side.'),
    consent,
  )
  const infer = matteEngine(editor.signal)
  let model: MatteModel | undefined
  const validate = () => model || optIn.checked ? undefined : 'Check the model option to enable Run.'
  return {
    validate,
    async run(ctx) {
      const { files, signal, progress } = ctx
      const problem = validate()
      if (problem) throw new ValidationError(problem)
      if (!model) {
        progress('Loading colour model (about 2 KB)…', 1, 100)
        const loaded = await loadMatteModel(signal)
        signal.throwIfAborted()
        model = loaded
        consent.replaceChildren(hint('Colour model ready for this task. You can adjust the settings and run again.'))
      }
      progress('Reading the image…', 5, 100)
      const source = await bitmap(files[0]!, signal)
      const original = { width: source.width, height: source.height }
      const g = readImage(source)
      const { canvas } = g
      try {
        const { width, height } = canvas
        progress('Sampling the background…', 10, 100)
        const result = await infer({
          width, height, pixels: g.getImageData(0, 0, width, height).data, model,
          options: { tolerance: tolerance.get(), sample: sample.get(), enclosed: enclosed.checked, crisp: edges.get() === 'crisp' },
        }, ctx)
        signal.throwIfAborted()
        if (result.fraction === 1)
          throw new ValidationError('No background was removed. Try higher tolerance or sample a clear corner.')
        if (result.uneven || result.fraction > 0.95)
          ctx.note('The background was hard to separate. Inspect the edges and try sampling one clear corner.')
        if (result.fraction < 0.08)
          ctx.note('Very little remains. If the subject looks faded, lower the tolerance and run again.')
        if (original.width !== width || original.height !== height)
          ctx.note(`Reduced from ${original.width} × ${original.height} to ${width} × ${height} px for processing.`)
        progress('Writing the transparent PNG…', 90, 100)
        g.putImageData(new ImageData(result.pixels, width, height), 0, 0)
        const bytes = await encode(canvas, 'png')
        signal.throwIfAborted()
        ctx.detail(review(canvas, tolerance.input))
        return [{ name: outName(files[0]!.name, 'cutout', 'png'), type: bytes.type, bytes }]
      } finally { canvas.width = 0 }
    },
  }
}

export default setup
