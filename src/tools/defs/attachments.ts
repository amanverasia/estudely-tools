import { h } from '../../dom'
import type { ToolDef } from '../types'

// Saves the files attached to the PDF (the EmbeddedFiles name tree and
// file-attachment annotations) exactly as stored, keeping their names
// apart from characters that cannot be in a saved file name.

type Opts = Record<string, never>
const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`

const def: ToolDef<Opts> = {
  form() {
    return {
      el: h('div', {},
        h('p', { class: 'hint' }, 'Attached files are saved exactly as they are stored in the PDF, with their names kept (characters that cannot be in a file name are replaced).')),
      read: () => ({}),
    }
  },
  async run({ files, ops, signal, progress, warn }, _opts) {
    const f = files[0]!
    progress(0, 0, 'Saving the attached files…')
    const res = await ops.run('extractAttachments', [f.bytes], signal)
    warn(`Saved ${plural(res.length, 'attached file')}.`)
    return res
  },
}
export default def
