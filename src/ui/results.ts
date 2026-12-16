import { h } from '../dom'
import { formatBytes } from '../lib/bytes'
import { ValidationError } from '../lib/errors'
import { MiB } from '../lib/file-limits'
import { zipBlobs } from '../lib/zip'
import type { InputFile, OutputFile } from '../job/task'
import type { Item } from '../tools/catalog'
import { continueWith, recordHandoffs } from './continue'
import { resultActions } from './result-actions'
import { renameButton } from './result-name'
import { workspaceAction } from './workspace'

let uid = 0

// If a browser treats a Blob download as a navigation, keep the in-memory
// task in its original tab. Use the same fallback for both ZIP save attempts.
const downloadAttrs = { target: '_blank', rel: 'noopener' }

interface ResultOptions {
  source: Item['id']
  signal: AbortSignal
  inputs?: (File | InputFile)[]
  notes?: string[]
  details?: HTMLElement[]
}

// A ZIP belongs to one selection and set of names, not to the entire tool run.
function zipButton(o: ResultOptions) {
  const button = h('button', { type: 'button', 'aria-live': 'polite', 'aria-atomic': 'true' })
  const cancel = h('button', { type: 'button' }, 'Cancel ZIP')
  const bar = h('progress', { 'aria-label': 'ZIP progress' })
  const percent = h('span', { 'aria-hidden': 'true' })
  const pending = h('div', { hidden: true }, h('div', { class: 'select-row' }, cancel, percent), bar)
  const hint = h('p', { class: 'hint', hidden: true },
    'Large ZIPs can take time and memory. Select fewer files for each ZIP or save them individually below.')
  const feedback = h('div', { role: 'status', 'aria-live': 'polite' })
  const error = h('div', { class: 'zip-error', 'aria-live': 'polite' })
  let url: string | undefined
  let job: AbortController | undefined
  let files: OutputFile[] = []
  let label = ''
  function idle() {
    job = undefined
    button.removeAttribute('aria-disabled')
    if (document.activeElement === cancel) button.focus()
    pending.hidden = true
  }
  function reset() {
    job?.abort()
    idle()
    error.textContent = ''
    feedback.textContent = ''
    if (url) URL.revokeObjectURL(url)
    url = undefined
  }
  o.signal.addEventListener('abort', reset, { once: true })
  cancel.addEventListener('click', () => {
    if (!job) return
    reset()
    button.textContent = label
    feedback.textContent = 'ZIP cancelled. Your files are still ready to save.'
    button.focus()
  })
  for (const control of [button, cancel]) control.addEventListener('keydown', e => {
    if (e.key === 'Escape' && job) { e.preventDefault(); cancel.click() }
  })
  button.addEventListener('click', async () => {
    if (!files.length || job || o.signal.aborted) return
    // On a repeat tap there must be no await before saving (iOS user activation).
    if (!url) {
      error.textContent = ''
      feedback.textContent = ''
      button.setAttribute('aria-disabled', 'true')
      button.textContent = 'Preparing zip…'
      pending.hidden = false
      bar.value = 0
      percent.textContent = '0%'
      job = new AbortController()
      const { signal } = job
      try {
        const zip = await zipBlobs(files, signal, (done, total) => {
          if (signal.aborted || !total) return
          bar.max = total
          bar.value = done
          percent.textContent = `${Math.floor(100 * done / total)}%`
        })
        if (signal.aborted) return
        url = URL.createObjectURL(zip)
        button.textContent = 'Save the zip'
      } catch (err) {
        if (!signal.aborted) {
          button.textContent = label
          error.textContent = err instanceof ValidationError ? err.message
            : 'The zip could not be built in this browser’s memory. Save the files one by one using their links.'
        }
        return
      } finally {
        if (!signal.aborted) idle()
      }
    }
    const a = h('a', { href: url, download: `esdy-${o.source}.zip`, ...downloadAttrs })
    document.body.append(a); a.click(); a.remove()
  })
  function update(selected: OutputFile[], all: boolean) {
    reset()
    files = selected
    button.disabled = !files.length
    hint.hidden = files.length <= 100 && files.reduce((bytes, f) => bytes + f.size, 0) < 64 * MiB
    label = all ? 'Download all (.zip)' : 'Download selected (.zip)'
    button.textContent = label
  }
  return { button, pending, hint, feedback, error, update }
}

export function results(outputs: OutputFile[], o: ResultOptions) {
  recordHandoffs(o.source, o.inputs ?? [], outputs)
  const hid = `res${++uid}`
  const heading = h('h2', { id: hid, tabindex: '-1' }, 'Ready')
  const batch = outputs.length > 1
  const checks: HTMLInputElement[] = []
  const summary = h('span', { role: 'status', 'aria-live': 'polite' })
  const zip = batch ? zipButton(o) : null
  const keep = workspaceAction(outputs, o)
  const next = h('div')
  function update() {
    const selected = batch ? outputs.filter((_, i) => checks[i]!.checked) : outputs
    keep?.update(selected)
    const all = selected.length === outputs.length
    if (zip) {
      zip.update(selected, all)
      summary.textContent = `${selected.length} of ${outputs.length} selected · ${formatBytes(selected.reduce((n, f) => n + f.size, 0))}`
    }
    const choices = continueWith(o.source, selected, !all)
    next.replaceChildren(...(choices ? [choices] : []))
  }
  const list = h('ul', { class: 'result-files', 'aria-label': 'Result files' })
  for (const [i, file] of outputs.entries()) {
    const check = batch ? h('input', { type: 'checkbox', checked: true, 'aria-label': `Select ${file.name}` }) : null
    if (check) {
      checks.push(check)
      check.addEventListener('change', update)
    }
    const link = h('a', { id: `${hid}-file${i}`, class: 'download', href: file.url, download: file.name, ...downloadAttrs }, file.name)
    const row = h('li', {}, h('div', { class: 'result-file' },
      check ? h('label', { class: 'choice' }, check) : null, link, h('span', { class: 'meta' }, formatBytes(file.size))))
    const rename = renameButton(link, file, outputs, () => {
      check?.setAttribute('aria-label', `Select ${file.name}`)
      if (!check || check.checked) update()
    })
    row.append(h('div', { class: 'result-controls', role: 'group', 'aria-labelledby': link.id }, rename, resultActions(file, o.signal)))
    list.append(row)
  }
  const el = h('section', { class: 'results', 'aria-labelledby': hid }, heading,
    ...(o.notes ?? []).map(n => h('p', { class: 'notice' }, n)))
  if (zip) {
    const select = (checked: boolean) => h('button', { type: 'button', click: () => {
      if (checks.every(check => check.checked === checked)) return
      for (const check of checks) check.checked = checked
      update()
    } }, checked ? 'Select all' : 'Select none')
    el.append(zip.hint, h('div', { class: 'result-batch' }, select(true), select(false), summary, zip.button),
      zip.pending, zip.feedback, zip.error)
  }
  el.append(list, ...(o.details ?? []))
  if (keep) el.append(keep.el)
  el.append(next)
  update()
  return { el, heading }
}
