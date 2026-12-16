import { h } from '../dom'
import { CancelledError, userMessage, ValidationError } from '../lib/errors'
import { maxText } from '../lib/file-limits'
import { numberField } from '../ui/fields'
import type { Step } from './chains-model'
import { series } from './data-csv'
import '../tools/defs/tables.css'

// The utility page locks its form during a run. A modal outside that form
// gives review its own focus scope and a working Cancel button.
export function review<T>(signal: AbortSignal, title: string, body: HTMLElement, read: () => T, action = 'Continue') {
  signal.throwIfAborted()
  return new Promise<T>((resolve, reject) => {
    const error = h('p', { role: 'alert', class: 'notice', hidden: true })
    const cancel = h('button', { type: 'button' }, 'Cancel run')
    const next = h('button', { type: 'button', class: 'primary' }, action)
    const dialog = h('dialog', { class: 'ocr-review chain-review', 'aria-label': title },
      h('h2', {}, title), body, error, h('div', { class: 'ocr-review-actions' }, cancel, next))
    function close() {
      signal.removeEventListener('abort', stop)
      dialog.removeEventListener('close', stop)
      if (dialog.open) dialog.close?.()
      dialog.remove()
    }
    function stop() {
      close()
      reject(new CancelledError())
    }
    cancel.addEventListener('click', stop)
    dialog.addEventListener('cancel', stop)
    dialog.addEventListener('close', stop)
    next.addEventListener('click', () => {
      try {
        const result = read()
        close()
        resolve(result)
      } catch (err) {
        error.hidden = false
        error.textContent = userMessage(err)
        error.scrollIntoView?.({ block: 'nearest' })
      }
    })
    signal.addEventListener('abort', stop, { once: true })
    document.body.append(dialog)
    try {
      if (dialog.showModal) dialog.showModal()
      else dialog.open = true
    } catch (err) { close(); reject(err) }
  })
}

export function reviewText(text: string, signal: AbortSignal) {
  const area = h('textarea', { rows: 12, spellcheck: 'false', autocomplete: 'off', autocapitalize: 'off' })
  area.value = text
  return review(signal, 'Review extracted text',
    h('label', { class: 'field' }, 'Edit the text for this run', area), () => {
      if (!area.value.trim()) throw new ValidationError('Keep some text to continue.')
      if (new Blob([area.value]).size > maxText) throw new ValidationError('Use 4 MiB of text or less.')
      return area.value
    })
}

type Chart = Extract<Step, { kind: 'chart' }>['options']
export function reviewColumns(rows: string[][], settings: Chart, signal: AbortSignal) {
  const count = rows[0]!.length
  const label = numberField('Label column', { min: 1, max: count, value: settings.label })
  const value = numberField('Value column (0 for automatic)', { min: 0, max: count, value: settings.value })
  const sample = h('div', { class: 'table-scroll', tabindex: 0, role: 'region', 'aria-label': 'Column preview' })
  const preview = () => {
    const indices = new Set(Array.from({ length: Math.min(12, count) }, (_, i) => i))
    for (const n of [label.get(), value.get()]) if (Number.isInteger(n) && n > 0 && n <= count) indices.add(n - 1)
    const cells = [...indices].sort((a, b) => a - b)
    const clip = (s: string) => s.length > 120 ? `${s.slice(0, 119)}…` : s
    const columns = cells.map(i => h('th', { scope: 'col' }, `${i + 1}${settings.header ? ` · ${clip(rows[0]![i]!)}` : ''}`))
    const start = Number(settings.header)
    const lines = rows.slice(start, start + 12).map(row => h('tr', {}, ...cells.map(i => h('td', {}, clip(row[i]!)))))
    sample.replaceChildren(h('table', {}, h('thead', {}, h('tr', {}, ...columns)), h('tbody', {}, ...lines)))
  }
  preview()
  for (const field of [label, value]) field.input.addEventListener('input', preview)
  const body = h('div', { class: 'table-preview' },
    h('p', {}, `${rows.length - Number(settings.header)} data rows × ${count} columns. Showing the first 12 of each and any selected columns.`),
    sample, h('p', { class: 'hint' }, 'Use column numbers starting at 1. Automatic prefers a numeric column other than the labels. Changes here apply only to this run.'),
    h('div', { class: 'field-row' }, label.el, value.el))
  return review(signal, 'Check chart columns', body, () => {
    const x = label.input.valueAsNumber, y = value.input.valueAsNumber
    if (!Number.isInteger(x) || !Number.isInteger(y) || x < 1 || y < 0 || x > count || y > count)
      throw new ValidationError(`Use column numbers from 1 to ${count}, or 0 for automatic values.`)
    const data = series(rows, settings.header, y ? String(y) : '', String(x))
    if (data.points.length > (settings.style === 'bar' ? 80 : 1000))
      throw new ValidationError('Choose at most 80 values for bars or 1,000 for a line. Try a different column or filter rows in Clean CSV.')
    return { ...data, label: x, value: y }
  }, 'Draw chart')
}
