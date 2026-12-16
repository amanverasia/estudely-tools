import { h } from '../dom'

let uid = 0

// A <div class="field"> holding a <label for>, the control, and an optional
// hint linked with aria-describedby. The hint is kept out of the label so the
// control's accessible name stays short.
function wrap(label: string, control: HTMLElement, hint?: string): HTMLElement {
  const id = `fld${++uid}`
  control.id = id
  const kids: HTMLElement[] = [h('label', { for: id }, label), control]
  if (hint) {
    control.setAttribute('aria-describedby', `${id}-hint`)
    kids.push(h('span', { class: 'hint', id: `${id}-hint` }, hint))
  }
  return h('div', { class: 'field' }, ...kids)
}

export function textField(label: string, o: { value?: string; hint?: string; placeholder?: string; type?: 'text' | 'password'; autocomplete?: string } = {}) {
  const input = h('input', { type: o.type ?? 'text', value: o.value ?? '', placeholder: o.placeholder, autocomplete: o.autocomplete ?? 'off', spellcheck: 'false' })
  const el = wrap(label, input, o.hint)
  if (o.type === 'password') {
    // Lets people check what they typed. Named "Show"/"Hide" so it never matches the field's own label.
    const toggle = h('button', { type: 'button', class: 'reveal', 'aria-pressed': 'false', 'aria-controls': input.id }, 'Show')
    toggle.addEventListener('click', () => {
      const shown = input.type === 'password'
      input.type = shown ? 'text' : 'password'
      toggle.textContent = shown ? 'Hide' : 'Show'
      toggle.setAttribute('aria-pressed', String(shown))
    })
    input.after(toggle)
  }
  return { el, input, get: () => input.value }
}

export function numberField(label: string, o: { value: number; min?: number; max?: number; step?: number; hint?: string }) {
  const input = h('input', { type: 'number', value: o.value, min: o.min, max: o.max, step: o.step ?? 1, inputmode: 'decimal' })
  // A scroll over a focused number box would change the value; let go of focus so the page scrolls instead.
  input.addEventListener('wheel', () => { if (document.activeElement === input) input.blur() }, { passive: true })
  return { el: wrap(label, input, o.hint), input, get: () => Number(input.value) }
}

// A radio group (fieldset + legend) instead of a <select>: WebKit applies
// internal inline styles to <select>, which the strict CSP reports. Each option
// is a <label> wrapping a radio, so its accessible name is the option text.
export function radioField<T extends string>(label: string, options: [T, string][], value: T, hint?: string) {
  const id = `fld${++uid}`
  const radios = options.map(([v, text]) => {
    const input = h('input', { type: 'radio', name: id, value: v, checked: v === value })
    return { input, label: h('label', { class: 'choice' }, input, h('span', {}, text)) }
  })
  const kids: HTMLElement[] = [h('legend', {}, label), h('div', { class: 'choices' }, ...radios.map(r => r.label))]
  const attrs: Record<string, string> = { class: 'field radio-group' }
  if (hint) {
    attrs['aria-describedby'] = `${id}-hint`
    kids.push(h('span', { class: 'hint', id: `${id}-hint` }, hint))
  }
  const el = h('fieldset', attrs, ...kids)
  const get = () => (radios.find(r => r.input.checked)?.input.value ?? value) as T
  const set = (v: T) => { for (const r of radios) r.input.checked = r.input.value === v }
  const onChange = (cb: () => void) => el.addEventListener('change', cb)
  return { el, get, set, onChange }
}
