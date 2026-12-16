import { h } from '../dom'
import { ValidationError } from '../lib/errors'
import { numberField, radioField } from '../ui/fields'
import type { PictureFormat } from './packet-rules'
import { hint, row } from './pixels'
import { sizeFields } from './portal-fields'
import { effectiveLimits, type SizeMode } from './portal-limits'
import { type Part, type Proposal, parseRequirements, partNames } from './requirements'
import type { Editor } from './types'

export interface PictureFields {
  width: HTMLInputElement
  height: HTMLInputElement
  format: { get(): PictureFormat; set(value: PictureFormat): void }
}
export interface KitFields {
  group: HTMLElement
  minKB: HTMLInputElement
  maxKB: HTMLInputElement
  getSizeMode(): SizeMode
  setSizeMode(mode: SizeMode): void
  picture?: PictureFields
  required?: HTMLInputElement
}

const example = 'Photograph: 200 × 230 pixels, JPEG, 20–50 KB. Signature: 140 × 60 pixels, 10–20 KB. Certificates: PDF, maximum 500 KB.'
const warnings = (messages: string[]) => messages.map(s => h('p', { class: 'notice' }, s))

function review(item: Proposal, fields: KitFields) {
  const name = partNames[item.part]
  const include = h('input', { type: 'checkbox', checked: true })
  const controls = h('fieldset', { class: 'field packet-slot' }, h('legend', {}, `${name} · proposed settings`))
  include.addEventListener('change', () => { controls.disabled = !include.checked })
  const el = h('div', { class: 'packet-list' },
    h('label', { class: 'choice' }, include, `Use ${name.toLowerCase()} suggestions`), ...warnings(item.warnings), controls)
  const edits: { input: HTMLInputElement; target: HTMLInputElement }[] = []
  function proposal(label: string, target: HTMLInputElement, value?: number) {
    const field = numberField(label, { value: value ?? 0, min: Number(target.min), max: Number(target.max) })
    if (value === undefined) field.input.value = ''
    field.input.placeholder = 'Keep current'
    edits.push({ input: field.input, target })
    return field
  }
  const picture = fields.picture
  const format = radioField<PictureFormat | 'keep'>('Proposed format', [
    ['keep', 'Keep current'], ['JPEG', 'JPEG'], ['PNG', 'PNG'], ['WebP', 'WebP'],
  ], item.format && item.format !== 'PDF' ? item.format : 'keep')
  const requirement = radioField('Certificate requirement', [
    ['keep', 'Keep current'], ['required', 'Required'], ['optional', 'Optional'],
  ], item.required === undefined ? 'keep' : item.required ? 'required' : 'optional')
  const current = picture ? `${picture.format.get()}, ${picture.width.value} × ${picture.height.value} px` :
    `PDF, ${fields.required?.checked ? 'required' : 'optional'}`
  const existing = () => ({ ...fields.getSizeMode(), minKB: fields.minKB.valueAsNumber, maxKB: fields.maxKB.valueAsNumber })
  controls.append(hint(`Current: ${current}, ${effectiveLimits(existing())}.`))
  if (picture) controls.append(format.el, row(proposal('Proposed width (px)', picture.width, item.width),
    proposal('Proposed height (px)', picture.height, item.height)))
  else controls.append(requirement.el)
  const hasLimits = item.minKB !== undefined || item.maxKB !== undefined
  const size = sizeFields({
    minKB: item.minKB, maxKB: item.maxKB,
    unit: hasLimits ? item.unit ?? 'binary' : fields.getSizeMode().unit,
    strictMax: item.maxKB === undefined ? fields.getSizeMode().strictMax : !!item.strictMax,
  }, 'proposal', existing)
  if (hasLimits && !item.unit)
    controls.append(h('p', { class: 'notice' }, 'Check the unit. If the form says only KB, it may mean 1,000 or 1,024 bytes. Choose Fit both to meet both limits.'))
  controls.append(size.el)
  return {
    el, include,
    validate() {
      if (!include.checked) return
      for (const { input } of edits) if (!input.reportValidity()) return `Check the proposed values for ${name.toLowerCase()}.`
      size.update()
      for (const input of [size.minKB, size.maxKB]) if (!input.reportValidity()) return input.validationMessage
      if (picture && edits.reduce((n, e) => n * Number(e.input.value || e.target.value), 1) > 16_777_216)
        return 'Check the proposed dimensions. Choose 16.7 megapixels or fewer.'
    },
    apply() {
      if (!include.checked) return
      let changed = false
      for (const { input, target } of edits) if (input.value && target.value !== input.value) {
        target.value = input.value
        changed = true
      }
      const limits = size.read()
      const before = existing()
      if (limits.minKB !== before.minKB || limits.maxKB !== before.maxKB || limits.unit !== before.unit || limits.strictMax !== before.strictMax) {
        fields.minKB.value = String(limits.minKB)
        fields.maxKB.value = String(limits.maxKB)
        fields.setSizeMode(limits)
        changed = true
      }
      const chosen = format.get()
      if (picture && chosen !== 'keep' && chosen !== picture.format.get()) {
        picture.format.set(chosen)
        changed = true
      }
      if (fields.required && requirement.get() !== 'keep' && fields.required.checked !== (requirement.get() === 'required')) {
        fields.required.checked = requirement.get() === 'required'
        changed = true
      }
      // One invalidation (including the live preview) per altered output.
      if (changed) fields.group.dispatchEvent(new Event('input', { bubbles: true }))
    },
  }
}

export function requirementsPreview(editor: Editor, fields: Record<Part, KitFields>) {
  const input = h('textarea', { rows: 4, placeholder: example, spellcheck: 'false', autocomplete: 'off', autocapitalize: 'off' })
  const preview = h('button', { type: 'button' }, 'Preview requirements')
  const discard = h('button', { type: 'button' }, 'Discard requirements')
  const message = h('p', { 'aria-live': 'polite' })
  const draft = h('div', { class: 'packet-review' })
  const el = h('div', { class: 'packet-requirements' },
    h('label', { class: 'field' }, 'Paste requirements (optional)', input),
    hint('Label each part Photograph, Signature or Certificates. Use pixels, KB or bytes. “Under” excludes the limit. Review every suggestion against your form.'),
    h('div', { class: 'packet-buttons' }, preview, discard), message, draft)
  function reset(text = '') {
    input.value = ''
    draft.replaceChildren()
    message.textContent = text
    if (text) input.focus()
  }
  discard.addEventListener('click', () => reset('Discarded. Kit settings were kept.'))
  input.addEventListener('input', () => {
    draft.replaceChildren()
    message.textContent = input.value.trim() ? 'Preview or discard this text. No changes applied.' : ''
  })
  for (const part of Object.values(fields)) part.group.addEventListener('input', () => {
    if (!draft.childElementCount) return
    draft.replaceChildren()
    message.textContent = 'Kit settings changed. Preview the requirements again.'
  }, { signal: editor.signal })
  preview.addEventListener('click', () => {
    const parsed = parseRequirements(input.value)
    const items = parsed.items.map(item => review(item, fields[item.part]))
    const title = h('h3', { tabindex: '-1' }, 'Review requirements')
    const problem = h('p', { role: 'alert' })
    draft.replaceChildren(title, ...warnings(parsed.warnings))
    message.textContent = 'No changes applied.'
    if (items.length) {
      const apply = h('button', { type: 'button' }, 'Apply reviewed requirements')
      draft.append(hint('Correct the proposed fields below. Blanks and unchecked sections keep the current kit settings. Edit the pasted text to start a new preview.'),
        ...items.map(item => item.el), problem, h('div', { class: 'packet-buttons' }, apply))
      apply.addEventListener('click', () => {
        if (!items.some(item => item.include.checked)) {
          problem.textContent = 'Choose a section to apply or discard the draft.'
          return
        }
        for (const item of items) {
          const error = item.validate()
          if (error) { problem.textContent = error; return }
        }
        draft.replaceChildren()
        for (const item of items) item.apply()
        reset('Applied the reviewed settings. Check each part below before running the kit.')
      })
    }
    title.focus()
  })
  editor.signal.addEventListener('abort', () => { input.value = ''; draft.replaceChildren() }, { once: true })
  return {
    el, reset,
    check() {
      if (input.value.trim()) throw new ValidationError('Preview and apply the pasted requirements, or discard them to keep your settings.')
    },
  }
}
