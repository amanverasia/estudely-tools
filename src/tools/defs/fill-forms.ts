import { h } from '../../dom'
import type { FormFieldInfo, FormValue } from '../../lib/document-tools'
import { ValidationError } from '../../lib/errors'
import { outName } from '../../lib/names'
import { textField } from '../../ui/fields'
import type { WorkerFormTool } from '../types'

// The field list is read in the worker so each
// field gets the right control, pre-filled with its current value. Only
// fields whose control differs from that starting value are sent to the
// worker, which sets them with pdf-lib and re-draws their appearances.

export interface FillFormsOptions { values: Record<string, FormValue> }

let uid = 0

interface Control { name: string; read(): FormValue | undefined }

function wrapField(label: string, control: HTMLElement, hint?: string): HTMLElement {
  const id = `ff${++uid}`
  control.id = id
  const kids = [h('label', { for: id }, label), control]
  if (hint) kids.push(h('span', { class: 'hint' }, hint))
  return h('div', { class: 'field' }, ...kids)
}

// Radio group where nothing needs to be selected, so "no value yet" is
// representable (ui/fields radioField always has one checked).
function radioControl(field: FormFieldInfo, current: string | undefined): { el: HTMLElement; control: Control } {
  const group = `ff${++uid}`
  const radios = (field.options ?? []).map((opt, i) => {
    const value = field.exportValues?.[i] ?? opt
    const input = h('input', { type: 'radio', name: group, value, checked: value === current })
    return { input, label: h('label', { class: 'choice' }, input, h('span', {}, opt)) }
  })
  const el = h('fieldset', { class: 'field radio-group' }, h('legend', {}, field.name), h('div', { class: 'choices' }, ...radios.map(r => r.label)))
  return {
    el,
    control: {
      name: field.name,
      read: () => { const v = radios.find(r => r.input.checked)?.input.value; return v !== undefined && v !== current ? v : undefined },
    },
  }
}

function multiControl(field: FormFieldInfo, current: string[]): { el: HTMLElement; control: Control } {
  const boxes = (field.options ?? []).map((opt, i) => {
    const value = field.exportValues?.[i] ?? opt
    const input = h('input', { type: 'checkbox', value, checked: current.includes(value) })
    return { input, label: h('label', { class: 'choice' }, input, h('span', {}, opt)) }
  })
  const el = h('fieldset', { class: 'field radio-group' }, h('legend', {}, field.name), h('div', { class: 'choices' }, ...boxes.map(b => b.label)))
  const initial = boxes.map(b => b.input.checked)
  return {
    el,
    control: {
      name: field.name,
      read: () => {
        if (boxes.every((b, i) => b.input.checked === initial[i])) return undefined
        return boxes.filter(b => b.input.checked).map(b => b.input.value)
      },
    },
  }
}

function buildControl(field: FormFieldInfo): { el: HTMLElement; control: Control | null } {
  if (field.readOnly) return { el: h('p', { class: 'hint' }, `${field.name} — read-only`), control: null }
  const str = typeof field.value === 'string' ? field.value : ''
  const list = Array.isArray(field.value) ? field.value : field.value !== undefined ? [String(field.value)] : []
  switch (field.type) {
    case 'text': {
      // Compare with the initialized control: browsers normalize line endings
      // in textareas and remove them altogether in single-line inputs.
      if (field.multiline) {
        const area = h('textarea', { rows: 3, autocomplete: 'off', spellcheck: 'false' })
        area.value = str
        const initial = area.value
        const el = wrapField(field.name, area)
        return { el, control: { name: field.name, read: () => (area.value !== initial ? area.value : undefined) } }
      }
      const f = textField(field.name, { value: str })
      const initial = f.get()
      return { el: f.el, control: { name: field.name, read: () => (f.get() !== initial ? f.get() : undefined) } }
    }
    case 'checkbox': {
      const initial = field.value === true
      const input = h('input', { type: 'checkbox', checked: initial })
      const el = h('div', { class: 'field' }, h('label', { class: 'choice' }, input, h('span', {}, field.name)))
      return { el, control: { name: field.name, read: () => (input.checked !== initial ? input.checked : undefined) } }
    }
    case 'radio':
      return radioControl(field, typeof field.value === 'string' ? field.value : undefined)
    case 'dropdown':
    case 'option-list':
      return field.multiple ? multiControl(field, list) : radioControl(field, typeof field.value === 'string' ? field.value : list[0])
    case 'button':
      return { el: h('p', { class: 'hint' }, `${field.name} — a button, not filled in`), control: null }
    case 'signature':
      return { el: h('p', { class: 'hint' }, `${field.name} — a signature field, not filled in`), control: null }
    default:
      return { el: h('p', { class: 'hint' }, `${field.name} — a kind of field this tool cannot fill in`), control: null }
  }
}

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`

const def: WorkerFormTool<FillFormsOptions> = {
  form({ files, signal, ops }) {
    let state: 'loading' | 'ready' | 'failed' = 'loading'
    let controls: Control[] = []
    const status = h('p', { class: 'hint', 'aria-live': 'polite' }, files[0] ? 'Reading the form fields…' : 'Select a PDF first.')
    const host = h('div', {}, status)
    if (files[0]?.safety?.hasXfa) {
      state = 'failed'
      status.textContent = 'This dynamic (XFA) form needs a reader that supports XFA.'
    } else if (files[0]) {
      void ops.run('readFormFields', [files[0].bytes], signal)
        .then(fields => {
          if (signal.aborted) return
          const built = fields.map(buildControl)
          controls = built.flatMap(b => (b.control ? [b.control] : []))
          state = 'ready'
          status.textContent = fields.length
            ? 'Only the fields you change are filled in.'
            : 'This PDF has no form fields to fill in.'
          for (const b of built) host.append(b.el)
        })
        .catch(() => {
          if (signal.aborted) return
          state = 'failed'
          status.textContent = 'The form fields could not be read. This PDF may be password-protected or damaged.'
        })
    } else {
      state = 'failed'
    }
    return {
      el: host,
      read: () => {
        if (state === 'loading') throw new ValidationError('Still reading the form fields — press Run again in a moment.')
        if (state === 'failed') throw new ValidationError(status.textContent!)
        if (!controls.length) throw new ValidationError('This PDF has no supported fields to fill in.')
        const values: Record<string, FormValue> = Object.create(null)
        for (const c of controls) { const v = c.read(); if (v !== undefined) values[c.name] = v }
        return { values }
      },
    }
  },
  async run({ files, ops, signal, progress, warn }, opts) {
    const f = files[0]!
    if (!Object.keys(opts.values).length) {
      warn('No fields were changed, so the original PDF is offered unchanged.')
      return [{ name: outName(f.name, '', 'pdf'), type: 'application/pdf', bytes: f.bytes.slice() }]
    }
    progress(0, 0, 'Filling in the form…')
    const res = await ops.run('fillForm', [f.bytes, opts.values], signal)
    warn(`Filled in ${plural(res.filled.length, 'field')}.`)
    return [{ name: outName(f.name, 'filled', 'pdf'), type: 'application/pdf', bytes: res.bytes }]
  },
}
export default def
