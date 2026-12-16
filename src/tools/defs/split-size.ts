import { h } from '../../dom'
import { pageDigits } from '../../lib/image-names'
import { outName } from '../../lib/names'
import { MAX_OUTPUT_MIB, MAX_PARTS, splitByteLimit, type SizeOptions } from '../../lib/print-tools-options'
import { numberField } from '../../ui/fields'
import type { ToolDef } from '../types'

const def: ToolDef<SizeOptions> = {
  form() {
    const size = numberField('Maximum file size (KB)', {
      value: 1024, min: 1, hint: '1 KB is 1,024 bytes. The limit applies to each PDF, not the ZIP.',
    })
    const note = h('p', { class: 'hint' },
      'Pages stay in order. If a single page is too large, the split stops and tells you which page. ',
      `Each run can make at most ${MAX_PARTS} files totalling ${MAX_OUTPUT_MIB} MiB.`)
    return {
      el: h('div', {}, size.el, note),
      read() {
        const opts = { maxKB: size.get() }
        splitByteLimit(opts)
        return opts
      },
    }
  },
  async run({ files, ops, signal, progress, warn }, opts) {
    const file = files[0]!
    progress(0, file.pageCount!, 'Checking PDF sizes…')
    const parts = await ops.run('splitBySize', [file.bytes, opts], signal, {
      onProgress: (done, total) => progress(done, total, `Checked ${done} of ${total} pages…`),
    })
    if (parts.length === 1) warn('All the pages fit in one PDF at this size.')
    const digits = pageDigits(file.pageCount!)
    const number = (i: number) => String(i + 1).padStart(digits, '0')
    return parts.map(({ bytes, from, to }) => {
      const range = from === to ? number(from) : `${number(from)}-${number(to)}`
      return { name: outName(file.name, `pages-${range}`, 'pdf'), type: 'application/pdf', bytes }
    })
  },
}
export default def
