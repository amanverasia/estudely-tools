import { h } from '../../dom'
import { CancelledError, ValidationError } from '../../lib/errors'
import { outName } from '../../lib/names'
import type { ImageInput } from '../../lib/pdf-images'
import { prepareEditorImage } from '../../lib/editor-image'
import type { ImagePlacement, ImageWatermarkOptions } from '../../lib/editor-ops'
import { formatRange } from '../../lib/pages'
import { numberField, radioField } from '../../ui/fields'
import { pagesField } from '../../ui/pages-field'
import type { ToolDef } from '../types'

export interface ImageWatermarkToolOptions { image: ImageInput; options: ImageWatermarkOptions }

const def: ToolDef<ImageWatermarkToolOptions> = {
  form({ files, signal }) {
    let image: ImageInput | null = null
    let imageError = ''
    let previewUrl: string | null = null
    let revision = 0
    const inputId = `iw-image-${Math.floor(Math.random() * 1e9)}`
    const input = h('input', { type: 'file', id: inputId, accept: 'image/png,image/jpeg,image/webp,image/gif,image/avif,image/bmp' })
    const preview = h('img', { alt: 'Watermark image preview', hidden: true })
    const note = h('p', { class: 'hint', 'aria-live': 'polite' }, 'No image chosen yet.')
    const imageFieldEl = h('div', { class: 'field' },
      h('label', { for: inputId }, 'Watermark image'),
      input, preview,
      h('span', { class: 'hint' }, 'PNG or JPEG keeps its quality; other images your browser can open are converted to PNG. It is drawn on top of the page, so text underneath can still be selected and copied.'))
    input.addEventListener('change', () => {
      const f = input.files?.[0]
      if (!f) return
      const current = ++revision
      input.value = ''
      image = null
      imageError = 'Still reading the image. Try again in a moment.'
      note.textContent = 'Reading the image…'
      preview.hidden = true
      if (previewUrl) URL.revokeObjectURL(previewUrl)
      previewUrl = null
      void (async () => {
        try {
          let rotated = false
          const prepared = await prepareEditorImage(f, {
            onRotatedKept: () => { rotated = true },
          })
          if (signal.aborted || revision !== current) return
          image = prepared
          imageError = ''
          previewUrl = URL.createObjectURL(new Blob([prepared.bytes as BlobPart], { type: prepared.type }))
          preview.src = previewUrl
          preview.hidden = false
          preview.style.maxWidth = '180px'
          preview.style.height = 'auto'
          note.textContent = rotated ? 'The browser could not turn this photo upright. Check its orientation before saving.' : 'Image ready. It will keep its proportions.'
        } catch (err) {
          if (signal.aborted || revision !== current) return
          image = null
          imageError = err instanceof ValidationError ? err.message : 'That image could not be read. Use a PNG or JPEG image.'
          note.textContent = imageError
        }
      })()
    })
    signal.addEventListener('abort', () => {
      if (previewUrl) URL.revokeObjectURL(previewUrl)
      previewUrl = null
      image = null
    }, { once: true })

    const pages = pagesField('Pages', files[0]?.pageCount ?? 0)
    const placement = radioField<ImagePlacement>('Position', [
      ['top-left', 'Top left'], ['top-center', 'Top centre'], ['top-right', 'Top right'],
      ['middle-left', 'Middle left'], ['center', 'Centre'], ['middle-right', 'Middle right'],
      ['bottom-left', 'Bottom left'], ['bottom-center', 'Bottom centre'], ['bottom-right', 'Bottom right'],
    ], 'center')
    const opacity = radioField('Strength', [
      ['0.15', 'Light (15%)'], ['0.3', 'Medium (30%)'], ['0.5', 'Strong (50%)'], ['1', 'Full (100%)'],
    ], '0.3')
    const angle = radioField('Direction', [['0', 'Horizontal'], ['45', 'Diagonal'], ['-45', 'Other diagonal']], '0')
    const width = numberField('Width', { value: 40, min: 1, max: 100, hint: 'As a percentage of the page width. The image keeps its proportions.' })
    const margin = numberField('Distance from the edge', { value: 36, min: 0, max: 720, hint: 'In points (72 to an inch). Used for edge and corner positions.' })
    return {
      el: h('div', {}, imageFieldEl, note, pages.el, placement.el, opacity.el, angle.el, width.el, margin.el),
      read() {
        if (imageError) throw new ValidationError(imageError)
        if (!image) throw new ValidationError('Choose a watermark image first.')
        const w = width.get()
        if (!Number.isFinite(w) || w < 1 || w > 100) throw new ValidationError('Width must be between 1% and 100% of the page width.')
        const m = margin.get()
        if (!Number.isFinite(m) || m < 0 || m > 720) throw new ValidationError('Distance from the edge must be between 0 and 720.')
        const op = Number(opacity.get())
        return { image, options: { placement: placement.get(), widthPct: w, margin: m, opacity: op, angle: Number(angle.get()), pages: pages.read() } }
      },
    }
  },
  async run({ files, ops, signal, progress, warn }, opts) {
    progress(0, 1, 'Adding the image watermark…')
    if (signal.aborted) throw new CancelledError('cancelled')
    const f = files[0]!
    const bytes = await ops.run('imageWatermark', [f.bytes, opts.image, opts.options], signal)
    if (opts.options.pages) warn(`Watermarked pages ${formatRange(opts.options.pages).replace(/_/g, ', ')}.`)
    return [{ name: outName(f.name, 'image-watermarked', 'pdf'), type: 'application/pdf', bytes }]
  },
}
export default def
