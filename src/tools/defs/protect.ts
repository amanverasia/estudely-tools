import { h } from '../../dom'
import { ValidationError } from '../../lib/errors'
import { outName } from '../../lib/names'
import { radioField, textField } from '../../ui/fields'
import type { ToolDef } from '../types'

// Passwords live only in the inputs' value property. They are copied into the
// run options for the duration of one run and the inputs are blanked when it
// succeeds, and when the form is torn down (Clear, new files,
// leaving the page) via the form's abort signal.
interface Opts { userPassword: string; ownerPassword: string; print: 'full' | 'low' | 'none'; extract: boolean; modify: boolean; clear(): void }

// A 16-character owner password nobody needs to know, used when restrictions are set without one.
function randomPassword(): string {
  const a = crypto.getRandomValues(new Uint8Array(16))
  return Array.from(a, b => 'abcdefghijkmnpqrstuvwxyz23456789'[b % 32]).join('')
}

const def: ToolDef<Opts> = {
  form({ signal }) {
    const pw = textField('Password', { type: 'password', autocomplete: 'off', hint: 'Anyone with this password can open the PDF. There is no way to recover it if you forget it.' })
    const confirm = textField('Confirm password', { type: 'password', autocomplete: 'off' })
    const owner = textField('Owner password (optional)', { type: 'password', autocomplete: 'off', hint: 'A second password that also opens the file and lifts any restrictions below. Leave it empty and a random one is used if you set restrictions.' })
    const print = radioField<'full' | 'low' | 'none'>('Printing', [['full', 'Allowed'], ['low', 'Low quality only'], ['none', 'Not allowed']], 'full')
    const extract = radioField<'y' | 'n'>('Copying text and images', [['y', 'Allowed'], ['n', 'Not allowed']], 'y')
    const modify = radioField<'y' | 'n'>('Editing', [['y', 'Allowed'], ['n', 'Not allowed']], 'y', 'These ask a viewer not to allow the action. Most do honour it, but it is not security: anyone holding the file and its open password can remove the restrictions, including with this site’s Remove password tool.')
    const weak = h('p', { class: 'hint', 'aria-live': 'polite' })
    pw.input.addEventListener('input', () => { weak.textContent = pw.get() && pw.get().length < 6 ? 'Short passwords are easy to guess.' : '' })
    const clear = () => { pw.input.value = ''; confirm.input.value = ''; owner.input.value = ''; weak.textContent = '' }
    signal.addEventListener('abort', clear, { once: true })
    return {
      el: h('div', {}, pw.el, weak, confirm.el, h('details', {}, h('summary', {}, 'Advanced'), owner.el, print.el, extract.el, modify.el)),
      read() {
        if (!pw.get()) throw new ValidationError('Enter a password.')
        if (pw.get() !== confirm.get()) throw new ValidationError('Passwords don’t match.')
        return { userPassword: pw.get(), ownerPassword: owner.get(), print: print.get(), extract: extract.get() === 'y', modify: modify.get() === 'y', clear }
      },
    }
  },
  async run({ files, ops, signal, progress, warn }, opts) {
    progress(0, 0, 'Adding the password…')
    const f = files[0]!
    const restricted = opts.print !== 'full' || !opts.extract || !opts.modify
    // Restrictions only bind when the owner password differs from the one that opens the file.
    const ownerPassword = restricted && !opts.ownerPassword ? randomPassword() : opts.ownerPassword
    const bytes = await ops.run('encryptPdf', [f.bytes, { userPassword: opts.userPassword, ownerPassword, print: opts.print, extract: opts.extract, modify: opts.modify }], signal)
    if (restricted) {
      const set = [opts.print === 'none' ? 'printing not allowed' : opts.print === 'low' ? 'printing in low quality only' : '', opts.extract ? '' : 'copying not allowed', opts.modify ? '' : 'editing not allowed'].filter(Boolean)
      warn(`Restrictions set: ${set.join(', ')}.${opts.ownerPassword ? '' : ' A random owner password was used and is not kept.'} Viewers are asked to honour them; they are not security, and anyone with the open password can remove them.`)
    }
    opts.clear() // only after success: after a wrong password or a bad file the user can fix and retry
    return [{ name: outName(f.name, 'protected', 'pdf'), type: 'application/pdf', bytes }]
  },
}
export default def
