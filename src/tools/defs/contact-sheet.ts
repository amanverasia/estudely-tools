import { h } from '../../dom'
import { outName } from '../../lib/names'
import { parsePageList } from '../../lib/pages'
import { MAX_GRID_SIDE, checkSheet, type SheetOptions } from '../../lib/print-tools-options'
import { numberField, radioField } from '../../ui/fields'
import { pageSelect } from '../../ui/page-select'
import type { ToolDef } from '../types'

const def: ToolDef<SheetOptions> = {
  form({ files, signal }) {
    const file = files[0]!
    const pages = pageSelect(file, {
      label: 'Pages to include', value: 'all', signal,
      hint: 'Use all or a list like 1-3, 5. Thumbnails follow the list from left to right, then down. Each shows its original page number.',
    })
    const cols = numberField('Columns', { value: 3, min: 1, max: MAX_GRID_SIDE })
    const rows = numberField('Rows', { value: 4, min: 1, max: MAX_GRID_SIDE })
    const paper = radioField('Sheet size', [['a4', 'A4'], ['letter', 'US Letter']], 'a4')
    const orientation = radioField('Sheet orientation', [['portrait', 'Portrait'], ['landscape', 'Landscape']], 'portrait')
    const count = h('p', { class: 'hint', role: 'status' })
    const el = h('div', {}, pages.el, h('div', { class: 'field-row' }, cols.el, rows.el), paper.el, orientation.el, count)
    function read() {
      const opts = {
        indices: parsePageList(pages.get(), file.pageCount!), cols: cols.get(), rows: rows.get(),
        paper: paper.get(), orientation: orientation.get(),
      }
      checkSheet(opts)
      return opts
    }
    function update() {
      try {
        const opts = read()
        const n = opts.indices.length, sheets = Math.ceil(n / (opts.cols * opts.rows))
        count.textContent = `${n} ${n === 1 ? 'thumbnail' : 'thumbnails'} on ${sheets} ${sheets === 1 ? 'sheet' : 'sheets'}.`
      } catch { count.textContent = '' } // Run explains an invalid or unfinished entry.
    }
    el.addEventListener('input', update)
    update()
    return { el, read }
  },
  async run({ files, ops, signal, progress }, opts) {
    const file = files[0]!
    progress(0, 1, 'Arranging and numbering thumbnails…')
    const bytes = await ops.run('contactSheet', [file.bytes, opts], signal)
    return [{ name: outName(file.name, 'contact-sheet', 'pdf'), type: 'application/pdf', bytes }]
  },
}
export default def
