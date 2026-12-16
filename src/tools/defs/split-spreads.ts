import { h } from '../../dom'
import { outName } from '../../lib/names'
import { checkSpread, type SpreadOptions } from '../../lib/print-tools-options'
import { numberField, radioField } from '../../ui/fields'
import { pagesField } from '../../ui/pages-field'
import { spreadPreview } from '../../ui/spread-preview'
import './split-spreads.css'
import type { ToolDef } from '../types'

const def: ToolDef<SpreadOptions> = {
  form({ files, signal }) {
    const file = files[0]!
    const pages = pagesField('Pages to split', file.pageCount!)
    const order = radioField('Reading order', [['ltr', 'Left to right'], ['rtl', 'Right to left']], 'ltr')
    const position = numberField('Split position (%)', {
      value: 50, min: 1, max: 99, step: 0.1, hint: 'Measured from the left edge of each displayed spread.',
    })
    const slider = h('input', { type: 'range', 'aria-label': 'Move split', min: 1, max: 99, step: 0.1, value: 50 })
    position.el.append(slider)
    const gutter = numberField('Gutter width (mm)', {
      value: 0, min: 0, step: 0.1, hint: 'Hide a strip centred on the split. Use 0 to keep both edges.',
    })
    const fields = h('div', {}, pages.el, order.el, position.el, gutter.el,
      h('p', { class: 'hint' }, 'Unselected pages stay whole. Each half is a cropped view: the full spread stays in the PDF.'))
    function read() {
      const opts = {
        indices: pages.read(), order: order.get(),
        position: position.input.valueAsNumber, gutterMm: gutter.input.valueAsNumber,
      }
      checkSpread(opts)
      return opts
    }
    const preview = spreadPreview(file, signal, read)
    slider.addEventListener('input', () => { position.input.value = slider.value })
    position.input.addEventListener('input', () => { if (position.input.value) slider.value = position.input.value })
    fields.addEventListener('input', preview.refresh)
    pages.input.addEventListener('change', () => {
      try { preview.show(pages.read()?.[0] ?? 0) } catch { /* Run validates the range. */ }
    })
    return { el: h('div', { class: 'spread-tool' }, fields, preview.el), read }
  },
  async run({ files, ops, signal, progress }, opts) {
    const file = files[0]!
    progress(0, 1, 'Splitting spreads…')
    const bytes = await ops.run('splitSpreads', [file.bytes, opts], signal)
    return [{ name: outName(file.name, 'split-spreads', 'pdf'), type: 'application/pdf', bytes }]
  },
}
export default def
