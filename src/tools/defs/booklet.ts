import { h } from '../../dom'
import type { ToolDef } from '../types'
import { radioField } from '../../ui/fields'
import { outName } from '../../lib/names'
import type { BookletOptions } from '../../lib/page-workspace'

const PAPER_PT: Record<'a4' | 'letter', [number, number]> = { a4: [595.276, 841.89], letter: [612, 792] }

const def: ToolDef<BookletOptions> = {
  form({ files }) {
    const f = files[0]!
    const paper = radioField<'a4' | 'letter'>('Sheet size', [['a4', 'A4'], ['letter', 'US Letter']], 'a4')
    const flip = radioField<'long' | 'short'>('Printer flips on', [['short', 'Short edge'], ['long', 'Long edge']], 'short',
      'Sheets are printed landscape with two pages side by side. Match the duplex setting on your printer. Long-edge printing turns the sheet top to bottom, so the PDF rotates each back by 180°.')
    const note = h('p', { class: 'hint' }, `This PDF has ${f.pageCount} pages. Each page is scaled to fit half a sheet. Blank pages are added at the end so the count is a multiple of four, and the sheets come out in folded order: print them double-sided, stack them in order, and fold the stack in half.`)
    return {
      el: h('div', {}, paper.el, flip.el, note),
      read() {
        const [pw, ph] = PAPER_PT[paper.get()]
        return { width: ph, height: pw, flip: flip.get() }
      },
    }
  },
  async run({ files, ops, signal, progress }, opts) {
    const f = files[0]!
    progress(0, 1, 'Imposing the booklet…')
    const bytes = await ops.run('bookletPdf', [f.bytes, opts], signal)
    return [{ name: outName(f.name, 'booklet', 'pdf'), type: 'application/pdf', bytes }]
  },
}
export default def
