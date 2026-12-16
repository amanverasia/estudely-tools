import { h } from '../../dom'
import type { ToolDef } from '../types'
import { radioField } from '../../ui/fields'
import { pageSelect } from '../../ui/page-select'
import { parsePageList } from '../../lib/pages'
import { outName } from '../../lib/names'

// all: the whole document, whichever file it is run on (a batch has files of different lengths).
const def: ToolDef<{ indices: number[]; angle: 90 | 180 | 270; all: boolean }> = {
  form({ files, signal }) {
    const f = files[0]!
    const angle = radioField<'90' | '180' | '270'>('Rotate by', [['90', '90° clockwise'], ['180', '180°'], ['270', '90° anticlockwise']], '90')
    const pages = pageSelect(f, { label: 'Pages', value: 'all', hint: `This PDF has ${f.pageCount} pages. Click pages above, or type "all" or a list like 1-3, 5.`, signal })
    return {
      el: h('div', {}, angle.el, pages.el),
      read: (count = f.pageCount!) => ({ indices: parsePageList(pages.get(), count), angle: Number(angle.get()) as 90 | 180 | 270, all: pages.get().trim().toLowerCase() === 'all' }),
    }
  },
  async run({ files, ops, signal }, { indices, angle, all }) {
    const f = files[0]!
    const which = all && f.pageCount ? Array.from({ length: f.pageCount }, (_, i) => i) : indices
    const bytes = await ops.run('rotatePages', [f.bytes, which, angle], signal)
    return [{ name: outName(f.name, 'rotated', 'pdf'), type: 'application/pdf', bytes }]
  },
}
export default def
