import { h } from '../../dom'
import { outName } from '../../lib/names'
import type { ToolDef } from '../types'

// Turns every AcroForm field into fixed page content (pdf-lib flatten):
// the values stay visible but can no longer be edited or filled in.

type Opts = Record<string, never>
const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`

const def: ToolDef<Opts> = {
  form() {
    return {
      el: h('div', {},
        h('p', { class: 'hint' }, 'Each form field becomes fixed page content: the values stay visible, but the fields can no longer be filled in or edited. Dynamic (XFA) forms cannot be flattened here.')),
      read: () => ({}),
    }
  },
  async run({ files, ops, signal, progress, warn }, _opts) {
    const f = files[0]!
    progress(0, 0, 'Flattening the form fields…')
    const res = await ops.run('flattenForms', [f.bytes], signal)
    warn(`Flattened ${plural(res.flattened, 'form field')}. The fields can no longer be edited.`)
    if (res.signed) warn('This PDF carried a signature value. Flattening changes the file, so that signature is no longer valid.')
    return [{ name: outName(f.name, 'flattened', 'pdf'), type: 'application/pdf', bytes: res.bytes }]
  },
}
export default def
