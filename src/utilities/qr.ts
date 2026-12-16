import { h } from '../dom'
import { ValidationError } from '../lib/errors'
import type { OutSpec } from '../tools/types'
import { radioField, textField } from '../ui/fields'
import { contactPayload, qrPng, upiPayload, wifiPayload } from './qr-code'
import { scanner } from './scanner'
import type { Editor, Run, Setup } from './types'

interface Generator {
  values(ctx: Run): string[] | Promise<string[]>
  success?(): void
}

function generator({ id, options, text, signal }: Editor): Generator {
  switch (id) {
    case 'make-qr':
      text.placeholder = 'Enter text or a URL'
      return { values: ctx => [ctx.text] }
    case 'bulk-qr': {
      text.placeholder = 'First code,extra column\nSecond code,extra column'
      const skip = h('input', { type: 'checkbox' })
      options.append(h('label', { class: 'choice' }, skip, h('span', {}, 'Skip the first row (header)')),
        h('span', { class: 'blurb' }, 'One PNG per non-empty first cell, in CSV order. Make at most 100 codes per batch.'))
      return {
        async values(ctx) {
          const { readRows } = await import('./data-csv')
          ctx.signal.throwIfAborted()
          const rows = readRows(ctx.text, ',', true)
          const values = rows.slice(Number(skip.checked)).map(row => row[0]!).filter(value => value.trim())
          if (!values.length) throw new ValidationError('Enter at least one value in the first column.')
          if (values.length > 100) throw new ValidationError('Use a smaller batch of 100 QR codes or fewer.')
          return values
        },
      }
    }
    case 'wifi-qr': {
      const ssid = textField('Network name (SSID)')
      const password = textField('Wi-Fi password', { type: 'password', hint: 'Anyone with the code can read the password.' })
      const security = radioField('Security', [['WPA', 'WPA / WPA2'], ['WEP', 'WEP'], ['nopass', 'Open (no password)']], 'WPA')
      const hidden = h('input', { type: 'checkbox' })
      const clear = () => { password.input.value = '' }
      signal.addEventListener('abort', clear, { once: true })
      security.onChange(() => {
        password.el.hidden = security.get() === 'nopass'
        if (password.el.hidden) clear()
      })
      options.append(security.el, h('div', { class: 'field-row' }, ssid.el, password.el),
        h('label', { class: 'choice' }, hidden, h('span', {}, 'Hidden network')))
      return {
        values: () => [wifiPayload(ssid.get(), security.get(), password.get(), hidden.checked)],
        success: clear,
      }
    }
    case 'contact-qr': {
      const name = textField('Full name')
      const phone = textField('Phone number', { hint: 'Optional' })
      phone.input.inputMode = 'tel'
      const email = textField('Email', { hint: 'Optional' })
      email.input.inputMode = 'email'
      options.append(name.el, h('div', { class: 'field-row' }, phone.el, email.el))
      return { values: () => [contactPayload(name.get(), phone.get().trim(), email.get().trim())] }
    }
    case 'upi-qr': {
      const name = textField('Payee name')
      const upi = textField('UPI ID', { placeholder: 'name@bank' })
      const amount = textField('Amount (₹)', { hint: 'Optional · for example, 25.50' })
      amount.input.inputMode = 'decimal'
      options.append(h('div', { class: 'field-row' }, name.el, upi.el, amount.el),
        h('span', { class: 'blurb' }, 'The UPI ID is not verified here. Check the recipient in your payment app.'))
      return { values: () => [upiPayload(name.get(), upi.get().trim(), amount.get().trim())] }
    }
    default: throw new ValidationError('Choose a QR code tool.')
  }
}

const setup: Setup = editor => {
  if (editor.id === 'read-qr') return scanner(editor)
  const job = generator(editor)
  const size = radioField('PNG size', [['512', '512 px'], ['1024', '1024 px'], ['2048', '2048 px']], '1024')
  editor.options.append(size.el)
  return {
    async run(ctx) {
      ctx.signal.throwIfAborted()
      const values = await job.values(ctx)
      const outputs: OutSpec[] = []
      ctx.progress('Creating QR codes…', 0, values.length)
      for (const [i, value] of values.entries()) {
        const bytes = await qrPng(value, Number(size.get()), ctx.signal)
        const name = editor.id === 'bulk-qr' ? `qr-${String(i + 1).padStart(3, '0')}.png`
          : editor.id === 'make-qr' ? 'qr.png' : `${editor.id}.png`
        outputs.push({ name, type: 'image/png', bytes })
        ctx.progress('Creating QR codes…', i + 1, values.length)
      }
      ctx.signal.throwIfAborted()
      job.success?.()
      return outputs
    },
  }
}
export default setup
