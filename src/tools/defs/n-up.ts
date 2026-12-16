import { h } from '../../dom'
import type { ToolDef } from '../types'
import { radioField } from '../../ui/fields'
import { pageSelect } from '../../ui/page-select'
import { parsePageList } from '../../lib/pages'
import { outName } from '../../lib/names'
import type { NUpOptions } from '../../lib/page-workspace'

type Layout = '2' | '4' | '6' | '9' | '16'
// Pages per sheet, as [columns, rows] on a landscape sheet.
const LAYOUT: Record<Layout, [number, number]> = { '2': [2, 1], '4': [2, 2], '6': [3, 2], '9': [3, 3], '16': [4, 4] }
const PAPER_PT: Record<'a4' | 'letter', [number, number]> = { a4: [595.276, 841.89], letter: [612, 792] }

const def: ToolDef<NUpOptions> = {
  form({ files, signal }) {
    const f = files[0]!
    const n = f.pageCount!
    const pages = pageSelect(f, { label: 'Pages to arrange', value: 'all', hint: `This PDF has ${n} pages, arranged in page order. Click pages above, or type "all" or a list like 1-3, 5.`, signal })
    const layout = radioField<Layout>('Pages per sheet', [['2', '2'], ['4', '4'], ['6', '6'], ['9', '9'], ['16', '16']], '4')
    const paper = radioField<'a4' | 'letter'>('Sheet size', [['a4', 'A4'], ['letter', 'US Letter']], 'a4')
    const orientation = radioField<'portrait' | 'landscape'>('Sheet orientation', [['portrait', 'Portrait'], ['landscape', 'Landscape']], 'portrait')
    const note = h('p', { class: 'hint' }, 'Each chosen page is scaled to fit its slot, keeping its proportions. The last sheet may have empty slots.')
    return {
      el: h('div', {}, pages.el, layout.el, paper.el, orientation.el, note),
      read() {
        const [cols0, rows0] = LAYOUT[layout.get()]
        const landscape = orientation.get() === 'landscape'
        const [cols, rows] = landscape ? [cols0, rows0] : [rows0, cols0]
        const [pw, ph] = PAPER_PT[paper.get()]
        const [width, height] = landscape ? [ph, pw] : [pw, ph]
        return { indices: parsePageList(pages.get(), n), cols, rows, width, height }
      },
    }
  },
  async run({ files, ops, signal, progress }, opts) {
    const f = files[0]!
    const per = opts.cols * opts.rows
    const sheets = Math.max(1, Math.ceil((opts.indices?.length ?? f.pageCount ?? 0) / per))
    progress(0, sheets, `Arranging ${per} pages to a sheet…`)
    const bytes = await ops.run('nUpPdf', [f.bytes, opts], signal)
    return [{ name: outName(f.name, `${per}-up`, 'pdf'), type: 'application/pdf', bytes }]
  },
}
export default def
