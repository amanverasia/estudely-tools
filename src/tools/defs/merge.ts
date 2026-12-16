import { h } from '../../dom'
import type { ToolDef } from '../types'
import { outName } from '../../lib/names'

const def: ToolDef<null> = {
  form: () => ({ el: h('p', { class: 'hint' }, 'Files are merged top to bottom.'), read: () => null }),
  async run({ files, ops, signal, progress }) {
    progress(0, files.length, `Merging ${files.length} files…`)
    const bytes = await ops.run('merge', [files.map(f => f.bytes)], signal, { onProgress: (done, total) => progress(done, total, `Merged ${done} of ${total} files…`) })
    return [{ name: outName(files[0]!.name, 'merged', 'pdf'), type: 'application/pdf', bytes }]
  },
}
export default def
