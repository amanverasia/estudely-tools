import { h } from '../../dom'
import type { ToolDef } from '../types'
import { numberField, radioField } from '../../ui/fields'
import { pageSelect } from '../../ui/page-select'
import { parsePageList } from '../../lib/pages'
import { ValidationError } from '../../lib/errors'
import { outName } from '../../lib/names'
import type { ResizeOptions } from '../../lib/page-workspace'

type Paper = 'a4' | 'a5' | 'letter' | 'custom'
const PAPER_PT: Record<Exclude<Paper, 'custom'>, [number, number]> = {
  a4: [595.276, 841.89],
  a5: [419.528, 595.276],
  letter: [612, 792],
}
const MM = 72 / 25.4

const def: ToolDef<ResizeOptions> = {
  form({ files, signal }) {
    const f = files[0]!
    const n = f.pageCount!
    const pages = pageSelect(f, { label: 'Pages to resize', value: 'all', hint: `This PDF has ${n} pages. Pages that are not chosen keep their size. Click pages above, or type "all" or a list like 1-3, 5.`, signal })
    const paper = radioField<Paper>('New page size', [['a4', 'A4 (21 × 29.7 cm)'], ['a5', 'A5 (14.8 × 21 cm)'], ['letter', 'US Letter (21.6 × 27.9 cm)'], ['custom', 'Custom size below']], 'a4')
    const orientation = radioField<'portrait' | 'landscape'>('Orientation', [['portrait', 'Portrait'], ['landscape', 'Landscape']], 'portrait')
    const width = numberField('Custom width (mm)', { value: 210, min: 1 })
    const height = numberField('Custom height (mm)', { value: 297, min: 1 })
    const mode = radioField<'fit' | 'stretch'>('Fit pages how?', [['fit', 'Fit inside, keeping proportions'], ['stretch', 'Stretch to fill the page']], 'fit',
      '“Fit inside” can leave blank bands at the edges. “Stretch” fills the page but changes the proportions, so text and pictures look stretched.')
    const sync = () => {
      const custom = paper.get() === 'custom'
      orientation.el.hidden = custom
      width.el.hidden = height.el.hidden = !custom
    }
    paper.onChange(sync)
    sync()
    return {
      el: h('div', {}, pages.el, paper.el, orientation.el, width.el, height.el, mode.el),
      read() {
        const p = paper.get()
        let w: number, ht: number
        if (p === 'custom') {
          if (!Number.isFinite(width.get()) || width.get() <= 0 || !Number.isFinite(height.get()) || height.get() <= 0)
            throw new ValidationError('The custom size must be wider and taller than 0 mm.')
          w = width.get() * MM; ht = height.get() * MM
        } else {
          const [pw, ph] = PAPER_PT[p]
          ;[w, ht] = orientation.get() === 'landscape' ? [ph, pw] : [pw, ph]
        }
        return { indices: parsePageList(pages.get(), n), width: w, height: ht, mode: mode.get() }
      },
    }
  },
  async run({ files, ops, signal, progress }, opts) {
    const f = files[0]!
    progress(0, 1, 'Resizing pages…')
    const bytes = await ops.run('resizePages', [f.bytes, opts], signal)
    return [{ name: outName(f.name, 'resized', 'pdf'), type: 'application/pdf', bytes }]
  },
}
export default def
