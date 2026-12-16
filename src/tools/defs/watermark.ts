import { h } from '../../dom'
import { CancelledError, ValidationError } from '../../lib/errors'
import { missingGlyphWarning } from '../../lib/glyph-warning'
import { outName } from '../../lib/names'
import type { WatermarkOptions } from '../../lib/pdf-stamp'
import { isWinAnsiText } from '../../lib/winansi'
import { numberField, radioField, textField } from '../../ui/fields'
import { pagesField } from '../../ui/pages-field'
import { formatRange } from '../../lib/pages'
import { TARGET_SCALE } from '../../lib/stamp-image-scale'
import type { ToolDef } from '../types'

const def: ToolDef<WatermarkOptions> = {
  form({ files }) {
    const text = textField('Text', { value: 'DRAFT', hint: 'One line, any language. Text outside basic Latin is drawn as a picture using your device’s fonts. The watermark is drawn on top of the page: text underneath can still be selected and copied, and nothing is removed.' })
    const pages = pagesField('Pages', files[0]?.pageCount ?? 0)
    const size = numberField('Size', { value: 60, min: 12, max: 200 })
    const opacity = radioField('Strength', [['0.15', 'Light'], ['0.3', 'Medium'], ['0.5', 'Strong']], '0.3')
    const angle = radioField('Direction', [['45', 'Diagonal'], ['0', 'Horizontal']], '45')
    const color = radioField<WatermarkOptions['color']>('Colour', [['gray', 'Gray'], ['red', 'Red'], ['blue', 'Blue']], 'gray')
    return {
      el: h('div', {}, text.el, pages.el, size.el, opacity.el, angle.el, color.el),
      read(count) {
        const t = text.get().trim()
        if (!t) throw new ValidationError('Enter the watermark text.')
        if (/[\r\n\t]/.test(text.get())) throw new ValidationError('A watermark is one line. Remove the line breaks.')
        const s = size.get()
        if (!Number.isFinite(s) || s < 12 || s > 200) throw new ValidationError('Size must be between 12 and 200.')
        return { text: t, fontSize: s, opacity: Number(opacity.get()), angle: Number(angle.get()), color: color.get(), pages: pages.read(count) }
      },
    }
  },
  async run({ files, ops, signal, progress, warn }, opts) {
    progress(0, 0, 'Adding the watermark…')
    const f = files[0]!
    let o = opts
    if (!o.textImage && !isWinAnsiText(o.text)) {
      // Non-Latin text: draw it with the browser's text engine, embed as a PNG.
      const { renderTextPng } = await import('../../lib/stamp-image')
      let img: Awaited<ReturnType<typeof renderTextPng>>
      try { img = await renderTextPng(o.text, { fontSizePt: o.fontSize, color: o.color }) } catch (e) {
        if (e instanceof ValidationError) throw e
        throw new ValidationError('Your browser couldn’t draw this text as a picture. Try a different browser.')
      }
      if (signal.aborted) throw new CancelledError('cancelled')
      const note = missingGlyphWarning(img.missing ?? [], 'watermark')
      if (note) warn(note)
      if (img.clamped) warn(`This text is long for its size, so the picture was drawn at about ${Math.round(img.scale * 72)} dpi instead of ${TARGET_SCALE * 72} and may look soft.`)
      o = { ...o, textImage: { png: img.png, widthPt: img.widthPt, heightPt: img.heightPt } }
    }
    const bytes = await ops.run('watermark', [f.bytes, o], signal)
    if (o.pages) warn(`Watermarked pages ${formatRange(o.pages).replace(/_/g, ', ')}.`)
    return [{ name: outName(f.name, 'watermarked', 'pdf'), type: 'application/pdf', bytes }]
  },
}
export default def
