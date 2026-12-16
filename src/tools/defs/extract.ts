import type { ToolDef } from '../types'
import { pageSelect } from '../../ui/page-select'
import { formatRange, parsePageList } from '../../lib/pages'
import { outName } from '../../lib/names'

const def: ToolDef<{ indices: number[] }> = {
  form({ files, signal }) {
    const f = files[0]!
    const pages = pageSelect(f, { label: 'Pages to keep', placeholder: 'e.g. 1-3, 5, 8-', hint: `This PDF has ${f.pageCount} pages. Click pages above (they are kept in page order) or type a list: typed order is kept, so 3,1 puts page 3 first. A page listed twice is kept once.`, signal })
    return { el: pages.el, read: () => ({ indices: parsePageList(pages.get(), f.pageCount!) }) }
  },
  async run({ files, ops, signal }, { indices }) {
    const f = files[0]!
    const bytes = await ops.run('selectPages', [f.bytes, indices], signal)
    const name = outName(f.name, `pages-${formatRange(indices)}`, 'pdf', 'extracted')
    return [{ name, type: 'application/pdf', bytes }]
  },
}
export default def
