import { h } from '../dom'
import type { SizeRequest } from '../lib/handoff'
import type { SizeMode } from '../utilities/portal-limits'

interface ModeControl { setSizeMode(mode: SizeMode): void }

// A palette action on the current route edits just these fields, without
// rebuilding the editor, its file selection or an interactive crop.
const setters = new WeakMap<HTMLElement, (request: SizeRequest) => void>()

export function applySizeRequest(request: SizeRequest) {
  const controls = document.querySelector<HTMLElement>('main .size-controls')
  if (!controls || controls.closest('[inert]')) return false
  const set = setters.get(controls)
  if (!set) return false
  set(request)
  return true
}

export function sizeOptions(setTarget: (request?: SizeRequest) => HTMLInputElement, request?: SizeRequest, mode?: ModeControl) {
  const strict = h('input', { type: 'checkbox' })
  const reset = h('button', { type: 'button' }, 'Reset size settings')
  const el = h('div', { class: 'field-row size-controls' },
    mode ? null : h('label', { class: 'choice' }, strict, 'Strictly below maximum'), reset)
  function apply(value?: SizeRequest, initial = false) {
    strict.checked = value?.strictMax ?? false
    const target = setTarget(value)
    mode?.setSizeMode({ unit: 'binary', strictMax: strict.checked })
    if (!initial) {
      // Invalidate old results and refresh the normal preview once.
      target.dispatchEvent(new Event('input', { bubbles: true }))
      target.focus()
    }
  }
  if (request) apply(request, true)
  setters.set(el, apply)
  reset.addEventListener('click', () => apply())
  return { el, strict }
}

export function sizeControls(minimum: HTMLInputElement, maximum: HTMLInputElement, request?: SizeRequest, mode?: ModeControl) {
  const low = minimum.value, high = maximum.value
  return sizeOptions(value => {
    // 0 is the image tools' "no minimum", not their example lower bound.
    minimum.value = value ? String(value.minKB ?? 0) : low
    maximum.value = value ? String(value.maxKB) : high
    return maximum
  }, request, mode)
}
