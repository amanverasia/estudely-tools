import { h } from '../dom'
import { ValidationError } from '../lib/errors'
import { checkedEntries, checkedEntry, exportPreset, parsePreset, type Preset, type PresetEntry, type PresetField,
  presetLimit, type Sections, tooLarge } from '../lib/presets'
import { numberField, radioField } from './fields'
import './preset-controls.css'

interface Adapter<S extends Sections> {
  spec: Preset<S>
  signal: AbortSignal
  notice: string
  read(): PresetEntry<S>[]
  describe(entry: PresetEntry<S>, index: number): string
  apply(entries: PresetEntry<S>[]): void
}

function editField(field: PresetField, value: unknown) {
  if (field.type === 'choice') {
    const radio = radioField(field.label, field.choices, String(value))
    return { el: radio.el, read: radio.get }
  }
  if (field.type === 'number') {
    const { min, max, step } = field
    const { el, input } = numberField(field.label, { min, max, step, value: Number(value ?? min) })
    if (value === undefined) input.value = ''
    input.required = !field.optional
    return { el, read: () => field.optional && !input.value && !input.validity.badInput ? undefined : input.valueAsNumber }
  }
  if (field.type === 'flag') {
    const input = h('input', { type: 'checkbox', checked: value === true })
    return { el: h('label', { class: 'choice' }, input, h('span', {}, field.label)), read: () => input.checked }
  }
  const items = field.choices.map(name => {
    const input = h('input', { type: 'checkbox', checked: Array.isArray(value) && value.includes(name) })
    return { name, input, el: h('label', { class: 'choice' }, input, name) }
  })
  return {
    el: h('fieldset', { class: 'field' }, h('legend', {}, field.label), h('div', { class: 'choices' }, ...items.map(i => i.el))),
    read: () => items.filter(i => i.input.checked).map(i => i.name),
  }
}

function reviewEntry<S extends Sections>({ spec, describe }: Adapter<S>, entry: PresetEntry<S>, i: number) {
  const { title, fields } = spec.sections[entry.kind]!
  const summary = h('p', { 'data-i18n': true }, describe(entry, i))
  const el = h('li', {}, h('strong', { 'data-i18n': true }, title), summary)
  let read: () => unknown = () => entry
  if (Object.keys(fields).length) {
    const edit = h('details', {}, h('summary', {}, 'Edit settings'))
    el.append(edit)
    // A packet can have 30 roles. Build controls only for the ones opened.
    edit.addEventListener('toggle', () => {
      const values: Record<string, unknown> = entry.options
      const controls = Object.entries(fields).map(([key, field]) => ({ key, ...editField(field, values[key]) }))
      edit.append(...controls.map(c => c.el))
      read = () => ({ kind: entry.kind, options: Object.fromEntries(controls.map(c => [c.key, c.read()])) })
      edit.addEventListener('input', () => {
        try {
          summary.textContent = describe(checkedEntry(spec, read()), i)
          summary.classList.remove('notice')
        } catch (err) {
          summary.textContent = message(err, 'Check the preset settings.')
          summary.classList.add('notice')
        }
      })
    }, { once: true })
  }
  return { el, read: () => read() }
}

const message = (err: unknown, fallback: string) => err instanceof ValidationError ? err.message : fallback

export function presetControls<S extends Sections>(adapter: Adapter<S>) {
  const { spec, signal, notice } = adapter
  const picker = h('input', { type: 'file', hidden: true, accept: '.json,application/json', 'aria-label': 'Preset JSON' })
  const load = h('button', { type: 'button', 'aria-haspopup': 'dialog' }, 'Import preset')
  const save = h('button', { type: 'button' }, 'Export preset')
  const cancelRead = h('button', { type: 'button', hidden: true }, 'Cancel import')
  const status = h('p', { class: 'hint', role: 'status' })
  const exported = h('div')
  const el = h('div', { class: 'preset-controls' },
    h('div', { class: 'preset-actions' }, load, save, cancelRead, picker),
    h('p', { class: 'hint' }, 'Settings only · version 1 JSON · 16 KiB maximum. No files, names, free text, passwords, approvals or results.'),
    h('p', { class: 'hint' }, notice), status, exported)
  let version = 0
  let download = ''
  let dialog: HTMLDialogElement | undefined

  function close() {
    if (dialog?.open) dialog.close?.()
    dialog?.remove()
    dialog = undefined
  }
  function cancel() {
    version++
    close()
    cancelRead.hidden = true
    status.textContent = 'Import cancelled. Your settings were kept.'
    load.focus()
  }
  function review(entries: PresetEntry<S>[]) {
    const title = h('h2', { id: 'preset-title', tabindex: '-1', 'data-i18n': true }, 'Review preset')
    const items = entries.map((entry, i) => reviewEntry(adapter, entry, i))
    const problem = h('p', { role: 'alert', tabindex: '-1' })
    const apply = h('button', { type: 'button', class: 'primary' }, 'Apply preset')
    const cancelBtn = h('button', { type: 'button', click: cancel }, 'Cancel import')
    // Keep draft edits and validation entirely outside the task's form.
    const modal = h('dialog', { class: 'preset-review', 'aria-labelledby': title.id },
      title, h('p', { 'data-i18n': true }, 'Review or edit these settings. Applying replaces your settings, keeps selected files and does not run the tool.'),
      h('p', { class: 'hint' }, notice),
      h('form', { autocomplete: 'off', novalidate: true, submit: e => e.preventDefault() },
        h('ol', {}, ...items.map(item => item.el))),
      h('div', { class: 'preset-footer' }, problem, h('div', { class: 'preset-actions' }, apply, cancelBtn)))
    modal.addEventListener('cancel', e => { e.preventDefault(); cancel() })
    modal.addEventListener('drop', e => e.preventDefault())
    modal.addEventListener('input', () => { problem.textContent = '' })
    apply.addEventListener('click', () => {
      if (signal.aborted || dialog !== modal || el.closest('[inert]')) return
      try {
        const draft = checkedEntries(spec, items.map(item => item.read()))
        adapter.apply(draft)
        close()
        exported.replaceChildren()
        status.textContent = 'Preset applied. Check the settings and any fresh inputs before Run.'
        load.focus()
      } catch (err) {
        problem.textContent = message(err, 'Check the preset settings.')
        problem.focus()
      }
    })
    dialog = modal
    ;(el.closest('main') ?? document.body).append(modal)
    if (modal.showModal) modal.showModal()
    else modal.open = true
    title.focus()
  }

  // File pickers dispatch input before change. Neither is a settings edit:
  // even an invalid file must leave existing downloads and previews alone.
  load.addEventListener('click', () => {
    // Supersede an in-flight read even if the new picker is dismissed.
    if (!cancelRead.hidden) cancel()
    picker.click()
  })
  picker.addEventListener('input', e => e.stopPropagation())
  picker.addEventListener('change', async e => {
    e.stopPropagation()
    const file = picker.files?.[0]
    picker.value = ''
    if (!file || signal.aborted) return
    const mine = ++version
    status.textContent = 'Checking preset…'
    cancelRead.hidden = false
    try {
      if (file.size > presetLimit) throw new ValidationError(tooLarge)
      const bytes = await file.arrayBuffer()
      if (mine !== version || signal.aborted) return
      if (el.closest('[inert]')) { cancel(); return }
      const entries = parsePreset(spec, new TextDecoder('utf-8', { fatal: true }).decode(bytes))
      status.textContent = ''
      review(entries)
    } catch (err) {
      if (mine !== version || signal.aborted) return
      close()
      status.textContent = message(err, 'Could not read this preset. Choose a JSON file.')
    } finally {
      if (mine === version) cancelRead.hidden = true
    }
  })
  cancelRead.addEventListener('click', cancel)

  function revoke() {
    if (download) URL.revokeObjectURL(download)
    download = ''
  }
  save.addEventListener('click', () => {
    if (signal.aborted) return
    version++
    cancelRead.hidden = true
    exported.replaceChildren()
    try {
      const entries = adapter.read()
      const content = exportPreset(spec, entries)
      const summary = entries.map((entry, i) => h('li', {},
        h('strong', { 'data-i18n': true }, spec.sections[entry.kind]!.title), ' · ', adapter.describe(entry, i)))
      revoke()
      download = URL.createObjectURL(new Blob([content], { type: 'application/json' }))
      const link = h('a', { href: download, download: `esdy-${spec.tool}-preset.json`, target: '_blank', rel: 'noopener', hidden: true })
      document.body.append(link)
      try { link.click() } finally { link.remove() }
      exported.append(h('details', { open: true }, h('summary', {}, 'Exported settings'), h('ol', {}, ...summary)))
      status.textContent = 'Exported settings only.'
    } catch (err) { status.textContent = message(err, 'Could not export this preset. Check the settings.') }
  })
  signal.addEventListener('abort', () => { version++; close(); revoke() }, { once: true })
  return el
}
