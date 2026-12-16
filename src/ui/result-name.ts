import { h } from '../dom'
import type { OutputFile } from '../job/task'
import { leafName, nameKey } from '../lib/names'

// Build the editor only for the file being renamed. A batch can have hundreds of rows.
export function renameButton(link: HTMLAnchorElement, file: OutputFile, outputs: OutputFile[], changed: () => void) {
  const button = h('button', { type: 'button', 'aria-label': `Rename ${file.name}` }, 'Rename')
  button.addEventListener('click', () => {
    const dot = file.name.lastIndexOf('.')
    const stem = dot > 0 ? file.name.slice(0, dot) : file.name
    const ext = file.name.slice(stem.length)
    const error = h('span', { id: `${link.id}-error`, role: 'alert' })
    const input = h('input', { type: 'text', autocomplete: 'off', spellcheck: 'false', autocapitalize: 'off',
      'aria-label': 'File name', 'aria-describedby': error.id, value: stem, maxlength: 255 })
    const cancel = h('button', { type: 'button' }, 'Cancel')
    const form = h('form', { class: 'result-rename', autocomplete: 'off' },
      h('label', {}, input, h('bdi', {}, ext)), h('button', { type: 'submit' }, 'Apply'), cancel, error)
    function close() {
      form.remove()
      button.hidden = false
      button.focus()
    }
    function invalid(message: string) {
      input.setAttribute('aria-invalid', 'true')
      error.textContent = message
      input.focus()
    }
    cancel.addEventListener('click', close)
    input.addEventListener('input', () => {
      input.removeAttribute('aria-invalid')
      error.textContent = ''
    })
    form.addEventListener('keydown', e => {
      if (e.isComposing) return
      if (e.key === 'Escape') { e.preventDefault(); close() }
      // Ctrl/Command + Enter must not rerun the tool while editing a result.
      if (e.key === 'Enter' || e.key === 'Escape') e.stopPropagation()
    })
    form.addEventListener('submit', e => {
      e.preventDefault()
      let base = input.value.trim().normalize()
      if (ext && base !== stem && base.toLowerCase().endsWith(ext.toLowerCase())) base = base.slice(0, -ext.length).trim()
      const name = base + ext
      if (!base || base.endsWith('.') || leafName(name) !== name) return invalid('Use a valid file name without folders or reserved characters.')
      if (!ext && base.lastIndexOf('.') > 0) return invalid('Keep this file without an extension.')
      if (new TextEncoder().encode(name).length > 255) return invalid('Choose a shorter file name.')
      if (outputs.some(other => other !== file && nameKey(other.name) === nameKey(name))) return invalid('Another result already has this name.')
      if (file.name !== name) {
        file.name = name
        link.textContent = link.download = name
        button.setAttribute('aria-label', `Rename ${name}`)
        changed()
      }
      close()
    })
    button.hidden = true
    link.closest('li')!.append(form)
    input.focus()
    input.select()
  })
  return button
}
