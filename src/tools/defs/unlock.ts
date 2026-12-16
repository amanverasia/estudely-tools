import { h } from '../../dom'
import { ValidationError } from '../../lib/errors'
import { outName } from '../../lib/names'
import { textField } from '../../ui/fields'
import type { ToolDef } from '../types'

// See protect.ts for the password-handling rules.
interface Opts { password: string; clear(): void }

const def: ToolDef<Opts> = {
  form({ signal }) {
    const pw = textField('Password', { type: 'password', autocomplete: 'off', hint: 'Enter the password you use to open this PDF. If the PDF opens without asking but is marked as restricted, type its owner password. This tool can’t remove a password you don’t know.' })
    const clear = () => { pw.input.value = '' }
    signal.addEventListener('abort', clear, { once: true })
    return {
      el: h('div', {}, pw.el),
      read() {
        if (!pw.get()) throw new ValidationError('Enter the PDF’s password.')
        return { password: pw.get(), clear }
      },
    }
  },
  async run({ files, ops, signal, progress }, opts) {
    progress(0, 0, 'Removing the password…')
    const f = files[0]!
    const bytes = await ops.run('decryptPdf', [f.bytes, opts.password], signal)
    opts.clear() // only after success: after a wrong password or a bad file the user can fix and retry
    return [{ name: outName(f.name, 'unlocked', 'pdf'), type: 'application/pdf', bytes }]
  },
}
export default def
