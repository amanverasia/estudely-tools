import { h } from '../../dom'
import { ValidationError } from '../../lib/errors'
import { outName } from '../../lib/names'
import type { ToolDef } from '../types'

// Do not require a working page tree before recovery. Check the NEW file
// independently of qpdf, including the empty-user-password case.
const def: ToolDef<void> = {
  form() {
    return {
      el: h('p', {}, 'Try this when a PDF won’t open or has a broken page index. Missing data cannot be recreated. Keep the original and check the recovered pages.'),
      read() {},
    }
  },
  async run({ files, ops, signal, progress, warn }) {
    const f = files[0]!
    try {
      progress(0, 2, 'Rebuilding the PDF structure…')
      const { bytes, warnings } = await ops.run('repairPdf', [f.bytes], signal)
      progress(1, 2, 'Checking the recovered pages…')
      const count = await ops.run('pageCount', [bytes], signal)
      if (!count) throw new ValidationError('The rebuilt PDF has no readable pages.')
      warn(`Rebuilt a PDF with ${count} ${count === 1 ? 'page' : 'pages'}. ${warnings
        ? 'The file had structural problems. Content may be missing or incomplete.'
        : 'No structural warnings were reported.'} Check the result before using it.`)
      return [{ name: outName(f.name, 'recovered', 'pdf'), type: 'application/pdf', bytes }]
    } catch (err) {
      if ((err as Error).name === 'CorruptPdfError') throw new ValidationError('No readable PDF could be recovered. Try another copy of the original.')
      throw err
    }
  },
}
export default def
