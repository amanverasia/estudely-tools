import { h } from '../dom'
import { translate } from '../i18n/translate'
import { ValidationError } from '../lib/errors'
import { numberField, radioField } from '../ui/fields'
import { row } from './pixels'
import { byteLimits, defaultSizeMode, effectiveLimits, sizeCap, type SizeMode, type SizeRule, unitScale } from './portal-limits'
import './portal-limits.css'

// Packet limits can be omitted. The kit and picture tools require both
// numbers; in a draft, empty fields retain the corresponding kit settings.
export function sizeFields(initial: SizeRule, kind: 'picture' | 'certificate' | 'packet' | 'proposal', current?: () => SizeRule) {
  const unit = radioField<SizeMode['unit']>('File size unit', [
    ['binary', 'KB (1,024 bytes)'], ['decimal', 'KB (1,000 bytes)'], ['both', 'Fit both KB limits'], ['bytes', 'Exact bytes'],
  ], initial.unit ?? defaultSizeMode.unit)
  const upper = radioField('Maximum means', [['inclusive', 'At most (≤)'], ['strict', 'Under (<)']],
    initial.strictMax ? 'strict' : 'inclusive')
  const getSizeMode = (): SizeMode => ({ unit: unit.get(), strictMax: upper.get() === 'strict' })
  const optional = kind === 'packet' || kind === 'proposal'
  const prefix = kind === 'certificate' ? 'Certificate PDF ' : kind === 'proposal' ? 'Proposed ' : ''
  function amount(label: string, min: number, value?: number) {
    const field = numberField('', { value: value ?? min, min })
    field.input.required = !optional
    if (value === undefined) field.input.value = ''
    if (kind === 'proposal') field.input.placeholder = 'Keep current'
    const title = field.el.querySelector('label')!
    const name = prefix ? prefix + label.toLowerCase() : label
    function update(inBytes: boolean) {
      title.textContent = `${name} ${inBytes ? 'bytes' : 'KB'}`
      field.input.max = String(sizeCap(unit.get()))
    }
    return { ...field, update }
  }
  const low = amount('Minimum', 0, initial.minKB)
  const high = amount('Maximum', 1, initial.maxKB)
  const minKB = low.input, maxKB = high.input
  const status = h('p', { role: 'status' })
  const el = h('div', { class: 'portal-limits' }, unit.el, row(low, high), upper.el, status)

  function resolve() {
    const mode = getSizeMode()
    const before = current?.()
    let min = before?.minKB, max = before?.maxKB
    let problem = ''
    // Never turn an omitted 20 KB minimum into 20 bytes (or vice versa).
    // Keep the exact boundary, or ask rather than rounding to whole KB.
    if (before && (before.unit === 'bytes') !== (mode.unit === 'bytes')) {
      const limits = byteLimits(before)
      const scale = unitScale(mode.unit)
      min = limits.min === undefined ? undefined : limits.min / scale.min
      max = limits.max === undefined ? undefined : (limits.max + Number(!!before.strictMax)) / scale.max
      if ((!minKB.value && !Number.isInteger(min)) || (!maxKB.value && !Number.isInteger(max)))
        problem = 'The current limit cannot be kept in whole KB. Enter both limits or use exact bytes.'
    }
    const rule = { ...mode, minKB: minKB.value ? low.get() : min, maxKB: maxKB.value ? high.get() : max }
    if (!optional && (!minKB.value || !maxKB.value)) problem = 'Enter both limits. Use 0 if there is no minimum.'
    return { rule, problem: problem || byteLimits(rule).problem }
  }

  let lastUnit: SizeMode['unit'] | undefined
  function update() {
    if (lastUnit !== unit.get()) {
      lastUnit = unit.get()
      low.update(lastUnit === 'bytes')
      high.update(lastUnit === 'bytes')
    }
    const { rule, problem } = resolve()
    maxKB.setCustomValidity(translate(problem))
    status.className = problem ? 'notice' : 'hint'
    if (problem) status.textContent = problem
    else status.replaceChildren(h('strong', { 'data-i18n': '' }, 'Effective limits'), `: ${effectiveLimits(rule)}`)
  }
  function setSizeMode(mode: SizeMode) {
    unit.set(mode.unit)
    upper.set(mode.strictMax ? 'strict' : 'inclusive')
    update()
  }
  function read() {
    const { rule, problem } = resolve()
    if (problem) throw new ValidationError(problem)
    return rule
  }
  el.addEventListener('input', update)
  maxKB.addEventListener('invalid', update)
  update()
  return { el, minKB, maxKB, getSizeMode, setSizeMode, read, update, summary: () => effectiveLimits(resolve().rule) }
}
