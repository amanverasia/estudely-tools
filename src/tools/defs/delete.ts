import type { ToolDef } from '../types'
import { pageSelect } from '../../ui/page-select'
import { complement, parsePageList } from '../../lib/pages'
import { ValidationError } from '../../lib/errors'
import { outName } from '../../lib/names'

const def: ToolDef<{ keep: number[] }> = {
  form({ files, signal }) {
    const f = files[0]!
    const pages = pageSelect(f, { label: 'Pages to delete', placeholder: 'e.g. 2, 4-6', hint: `This PDF has ${f.pageCount} pages. Click pages above or type a list.`, signal })
    return {
      el: pages.el,
      read() {
        const keep = complement(parsePageList(pages.get(), f.pageCount!), f.pageCount!)
        if (keep.length === 0) throw new ValidationError('That would delete every page.')
        return { keep }
      },
    }
  },
  async run({ files, ops, signal }, { keep }) {
    const f = files[0]!
    const bytes = await ops.run('selectPages', [f.bytes, keep], signal)
    return [{ name: outName(f.name, 'edited', 'pdf'), type: 'application/pdf', bytes }]
  },
}
export default def
