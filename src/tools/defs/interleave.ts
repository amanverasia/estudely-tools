import { h } from '../../dom'
import type { ToolDef } from '../types'
import { numberField } from '../../ui/fields'
import { ValidationError } from '../../lib/errors'
import { outName } from '../../lib/names'
import type { InterleaveOptions } from '../../lib/page-workspace'

const def: ToolDef<InterleaveOptions> = {
  form({ files }) {
    const chunk = numberField('Pages at a time', { value: 1, min: 1, hint: 'Pages are taken in turn from each PDF, in the order the files are listed above. With 1, the result is page 1 of the first file, page 1 of the second, and so on.' })
    const note = h('p', { class: 'hint' }, files.map(f => `${f.name} (${f.pageCount ?? '?'} pages)`).join(' · '))
    return {
      el: h('div', {}, note, chunk.el),
      read() {
        const v = chunk.get()
        if (!Number.isInteger(v) || v < 1) throw new ValidationError('Pages at a time must be a whole number of at least 1.')
        return { chunk: v }
      },
    }
  },
  async run({ files, ops, signal, progress }, opts) {
    progress(0, files.length, 'Interleaving files…')
    const bytes = await ops.run('interleavePdf', [files.map(f => f.bytes), opts], signal)
    return [{ name: outName(files[0]!.name, 'interleaved', 'pdf'), type: 'application/pdf', bytes }]
  },
}
export default def
