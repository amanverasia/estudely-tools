import { h } from '../dom'
import { scanQualityControl } from '../ui/scan-quality'
import type { Assessment, Verdict } from './packet-rules'
import type { Run } from './types'
import './packet.css'

export interface Entry extends Assessment {
  actions?: HTMLElement
  note?: string
  /** Exact file represented by the measurements, for opt-in visual review. */
  reviewFile?: File
  /** Only compare when the original and checked pages correspond. */
  original?: File
}
const badge = (state: Verdict) => h('strong', { class: 'packet-verdict', 'data-verdict': state }, state)
const disclaimer = 'Checks cover the rules shown here. Review the files and the original instructions before submitting. Acceptance is up to the organisation.'

// Keep the text download and on-screen report on the same set of observations.
export function checklist(ctx: Run, entries: Entry[], heading = 'Document checklist') {
  const summary = (['Pass', 'Fail', 'Missing', 'Extra', 'Optional'] as const)
    .map(state => `${state}: ${entries.filter(e => e.verdict === state).length}`).join(' · ')
  const text = [heading, summary, disclaimer]
  const list = h('section', { class: 'packet-report', 'aria-label': heading }, h('h3', {}, heading),
    h('p', {}, disclaimer))
  ctx.note(`${heading} · ${summary}`)
  for (const { role, file, verdict, checks, actions, note, reviewFile, original } of entries) {
    const label = file ? `${role} · ${file.name}` : role
    const title = h('h4', {}, badge(verdict), h('bdi', {}, label))
    const section = h('article', { 'aria-label': role }, title)
    text.push('', `${verdict} · ${label}`)
    for (const { label, expected, actual, verdict } of checks) {
      // Only the numeric size checks contain no file name or other opaque data.
      const size = label === 'Size' || label === 'Minimum size' || label === 'Maximum size'
      section.append(h('div', { class: 'packet-check' },
        h('span', {}, badge(verdict), label),
        h('span', {}, `Expected: ${expected}`), h('span', {}, 'Actual: ',
          size ? h('span', { 'data-i18n': true }, actual) : h('bdi', {}, actual))))
      text.push(`${verdict} · ${label} · Expected: ${expected} · Actual: ${actual}`)
    }
    const signed = file?.signed && 'Signed PDF detected. Changing its contents invalidates the signature.'
    for (const message of [note, signed]) if (message) {
      section.append(h('p', { class: 'notice' }, message))
      text.push(message)
    }
    if (actions) section.append(actions)
    if (reviewFile && (file?.pixels || file?.pages)) {
      section.append(scanQualityControl(reviewFile, ctx.resultSignal ?? ctx.signal, original))
    }
    list.append(section)
  }
  ctx.detail(list)
  return text.join('\n')
}
