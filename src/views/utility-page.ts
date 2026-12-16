import { LARGE_FILE_WARN, LARGE_FILE_WARN_BYTES, PRIVACY_LINE } from '../copy'
import { h } from '../dom'
import { translate } from '../i18n/translate'
import { OpsClient } from '../job/ops-client'
import { type OutputFile, Task } from '../job/task'
import { abortable } from '../lib/abortable'
import { setDirtyProbe } from '../lib/dirty'
import { userMessage, ValidationError } from '../lib/errors'
import { offerSelection, takeIntake } from '../lib/handoff'
import { audioAccept, isImage, isSupported } from '../lib/file-kind'
import { maxText } from '../lib/file-limits'
import { categories, type Utility } from '../tools/catalog'
import { dropzone } from '../ui/dropzone'
import { fileList } from '../ui/file-list'
import { offlineControl } from '../ui/offline'
import { results } from '../ui/results'
import { statusRegion } from '../ui/status'
import { clearedMessage, confirmClearResults } from '../ui/workspace'
import type { Operation, Run, Setup } from '../utilities/types'

// Keep larger editors and media engines out of the ordinary family bundles.
function loadUtility(meta: Utility): Promise<{ default: Setup }> {
  switch (meta.id) {
    case 'packet': return import('../utilities/packet')
    case 'personalise': return import('../utilities/personalise')
    case 'photo-sheets': case 'omr': case 'answer-sheets': return import('../utilities/print-sheets')
    case 'eligibility': case 'attendance': return import('../utilities/education')
    case 'chains': return import('../utilities/chains')
    case 'compare-folders': return import('../utilities/folders')
    case 'background': return import('../utilities/background')
    case 'trim-audio': return import('../utilities/media')
    case 'csv-editor': return import('../utilities/csv-editor')
    case 'json-workbench': return import('../utilities/json-workbench')
    case 'rupees': case 'gst': case 'finance': return import('../utilities/finance')
  }
  switch (meta.category) {
    case 'images': return import('../utilities/images')
    case 'applications': return import('../utilities/applications')
    case 'text': return import('../utilities/text')
    case 'files': return import('../utilities/files')
    case 'qr': return import('../utilities/qr')
    case 'data': return import('../utilities/data')
  }
}

// Keep original File handles until a particular operation needs the bytes.
// In particular, splitting, joining and comparing need no full-file copy.
class Selection {
  inputs: { file: File; id: string; name: string; size: number }[] = []
  sequence = 0
  add(file: File) { this.inputs.push({ file, id: `u${++this.sequence}`, name: file.name, size: file.size }) }
  move(id: string, to: number) {
    const i = this.inputs.findIndex(it => it.id === id)
    if (i !== -1) this.inputs.splice(to, 0, ...this.inputs.splice(i, 1))
  }
  remove(id: string) { this.inputs = this.inputs.filter(it => it.id !== id) }
  files() { return this.inputs.map(it => it.file) }
}

async function outputPreview(first: OutputFile, signal: AbortSignal) {
  if (['image/jpeg', 'image/png', 'image/webp', 'image/avif'].includes(first.type))
    return h('figure', { class: 'preview' }, h('img', { src: first.url, alt: 'Preview of the first result' }))
  if (first.size > 1024 * 1024 || !/^(text\/(plain|csv|markdown)|application\/json)(;|$)/.test(first.type)) return
  const s = await first.blob.text()
  signal.throwIfAborted()
  const box = h('textarea', { readonly: true, rows: Math.min(12, s.split('\n').length + 1), 'aria-label': 'Result text', spellcheck: 'false' })
  box.value = s
  const copy = h('button', { type: 'button' }, 'Copy text')
  copy.addEventListener('click', async () => {
    try { await navigator.clipboard.writeText(s); copy.textContent = 'Copied' }
    catch { box.select(); copy.textContent = 'Text selected — copy with your device' }
  })
  return h('div', { class: 'result-text' }, box, copy)
}

export function utilityPage(root: HTMLElement, meta: Utility) {
  const task = new Task()
  const ops = new OpsClient()
  const selected = new Selection()
  const offline = offlineControl()
  const status = statusRegion()
  status.el.classList.add('utility-status')
  const page = new AbortController()
  const isText = meta.input === 'text'
  let generation = 0
  let operation: Operation | undefined
  let editor = new AbortController()
  let job: AbortController | undefined
  let saved = new AbortController()
  let dirty = false
  let loadedText = ''
  let reading = false
  const options = h('div', { class: 'options utility-options' })
  const text = h('textarea', { rows: 8, placeholder: 'Paste or type here…', spellcheck: 'false',
    autocomplete: 'off', autocapitalize: 'off', 'aria-label': 'Input text' })
  const run = h('button', { type: 'submit', class: 'primary', disabled: true, 'aria-keyshortcuts': 'Control+Enter Meta+Enter' }, 'Run')
  const cancel = h('button', { type: 'button', hidden: true }, 'Cancel')
  // A long input list can put the live status several screens above Cancel.
  const runProgress = meta.id === 'bulk-images' || meta.id === 'zip'
    ? h('span', { class: 'run-progress', hidden: true, 'aria-hidden': 'true' }) : null
  const clear = h('button', { type: 'button' }, 'Clear')
  const result = h('div')
  const warning = h('div')
  const validation = h('div', { class: 'hint', 'aria-live': 'polite' })
  const folder = h('input', { class: 'sr-only', type: 'file', webkitdirectory: true, multiple: true })
  const list = fileList(selected, { reorderable: meta.max > 1, onChange: () => {
    refreshSelection()
    if (!selected.inputs.length) drop.input.focus()
  } })
  const skipped = h('div', { 'aria-live': 'polite' })
  const drop = dropzone({ accept: meta.input === 'image' ? 'image' : meta.input === 'application' ? 'mixed' : 'any',
    multiple: meta.max > 1, status, onFiles: choose, label: isText ? 'Open a text file' : undefined,
    onSkipped: msg => skipped.replaceChildren(...(msg ? [h('p', { class: 'notice' }, msg)] : [])) })
  if (meta.input === 'zip') drop.input.accept = '.zip,application/zip'
  if (meta.input === 'audio') drop.input.accept = audioAccept
  if (isText) drop.input.accept = 'text/*,.txt,.md,.csv,.json,.tsv,.xml,.log,.srt,.vtt'
  status.loading('Loading tool…')
  const form = h('form', { autocomplete: 'off', spellcheck: 'false', class: 'utility-form' },
    isText ? h('label', { class: 'field' }, 'Input text', text) : null, options, validation,
    h('div', { class: 'run-row' }, run, cancel, clear, runProgress))
  root.append(h('a', { class: 'breadcrumb', href: `#/${meta.category}` }, `← ${categories[meta.category]}`),
    h('h1', { tabindex: '-1' }, meta.title), h('p', {}, meta.blurb),
    h('p', { class: 'privacy-line' }, PRIVACY_LINE), status.el, warning,
    ...(meta.input === 'none' ? [] : [drop.el, skipped]),
    ...(meta.id === 'folder-size' ? [h('label', { class: 'camera' }, folder, 'Select folder')] : []),
    list.el, form, result)
  if (meta.id === 'age-cutoff') root.append(h('p', {}, 'Checking marks, dates or age relaxations too? ',
    h('a', { href: '#/eligibility' }, 'Open the eligibility checklist')))
  root.append(h('section', { class: 'tool-offline', 'aria-label': 'Offline copy' }, offline.el))

  function discard() {
    saved.abort(); saved = new AbortController()
    result.replaceChildren()
    task.clearOutputs()
  }
  function changed(event?: Event) {
    if (page.signal.aborted || job) return
    // The primary draft and independently edited fields (e.g. Revised text)
    // have different lifetimes. Removing the file only clears the former.
    if (event?.target !== text) dirty = true
    if (result.childElementCount) discard()
    if (!reading) status.idle()
    if (operation?.validate) validate()
  }
  function validate() {
    const enough = selected.inputs.length >= meta.min
    const locked = !!job || reading
    const problem = !locked && enough ? operation?.validate?.() ?? '' : ''
    if (problem !== validation.textContent) validation.textContent = problem
    run.disabled = locked || !operation || !enough || !!problem
  }
  function sync() {
    const locked = !!job || reading
    validate()
    cancel.hidden = !locked
    cancel.textContent = reading ? 'Cancel reading' : 'Cancel'
    if (runProgress) { runProgress.hidden = !job; runProgress.textContent = job ? 'Working…' : '' }
    clear.disabled = !!job
    drop.setDisabled(locked)
    folder.disabled = locked
    list.setLocked(locked)
    options.inert = locked
    text.readOnly = locked
  }
  function refreshSelection() {
    discard()
    const files = selected.files()
    const size = files.reduce((n, f) => n + f.size, 0)
    warning.replaceChildren(...(size > LARGE_FILE_WARN_BYTES ? [h('p', { class: 'notice' }, LARGE_FILE_WARN(size))] : []))
    if (operation) status.idle(files.length < meta.min ? `Select ${meta.min === 1 ? 'a file' : `at least ${meta.min} files`} to begin.` : '')
    if (isText && !files.length) { text.value = loadedText = ''; text.dispatchEvent(new Event('input')) }
    operation?.selection?.(files)
    sync()
  }
  function choose(files: File[]) {
    if (reading || job || !files.length || meta.input === 'none') return
    if (files.length > meta.max || (meta.max > 1 && files.length + selected.inputs.length > meta.max)) {
      status.error(`Choose ${meta.max === 1 ? 'one file' : `up to ${meta.max} files`} at a time.`)
      return
    }
    if ((meta.input === 'image' && !files.every(isImage)) || (meta.input === 'application' && !files.every(isSupported))) {
      status.error('Select compatible images or documents.'); return
    }
    if (isText && files[0]!.size > maxText) {
      status.error('Open a text file of 4 MB or less.'); return
    }
    if (!isText) {
      if (meta.max === 1) selected.inputs = []
      for (const file of files) selected.add(file)
      list.render()
      refreshSelection()
      return
    }
    // The old draft, file and download links stay usable if the replacement
    // cannot be read, or the visitor cancels before it finishes.
    const mine = ++generation
    reading = true; sync()
    status.busy('Reading text…')
    files[0]!.arrayBuffer().then(bytes => {
      if (mine !== generation) return
      let value = ''
      try { value = new TextDecoder('utf-8', { fatal: true }).decode(bytes) }
      catch {
        // Text encoding can read the original bytes with a different decoder.
        // Leave its editor empty rather than substituting replacement characters.
        if (meta.id !== 'encoding') {
          reading = false; sync()
          status.error('Choose a UTF-8 file. Use Text encoding to convert other encodings first.')
          return
        }
      }
      if (text.value !== loadedText && !window.confirm(translate('Replace your edited text with the new file? Your edits and results will be cleared.'))) {
        reading = false; sync()
        status.idle('Cancelled.')
        text.focus()
        return
      }
      selected.inputs = []
      selected.add(files[0]!)
      list.render()
      text.value = value
      loadedText = text.value // The textarea normalises line endings.
      text.dispatchEvent(new Event('input'))
      reading = false; refreshSelection()
      if (!operation) status.loading('Loading tool…')
    }, () => {
      if (mine !== generation) return
      reading = false; sync()
      status.error('The text file could not be read.')
    })
  }
  async function execute() {
    if (run.disabled || !operation || job || !form.reportValidity()) return
    discard()
    const current = new AbortController()
    const { signal } = current
    job = current; sync(); status.busy('Working…')
    const notes: string[] = []
    const details: HTMLElement[] = []
    const ctx: Run = {
      files: selected.files(), text: text.value, ops, signal, resultSignal: saved.signal,
      note: msg => { if (!notes.includes(msg)) notes.push(msg) },
      detail: el => { details.push(el) },
      progress: (msg, done, total) => {
        if (signal.aborted) return
        status.busy(msg, done, total)
        if (runProgress) runProgress.textContent = total && done ? `${Math.floor(100 * done / total)}% · ${msg}` : msg
      },
    }
    try {
      const out = await abortable(operation.run(ctx), signal)
      signal.throwIfAborted()
      if (!out.length) throw new ValidationError('There is no output for this selection.')
      const outputs = task.setOutputs(out)
      const preview = await outputPreview(outputs[0]!, signal)
      signal.throwIfAborted()
      if (preview) details.push(preview)
      const finished = results(outputs, { source: meta.id, inputs: ctx.files, signal: saved.signal, notes, details })
      result.append(finished.el)
      status.done('Done. Review the result before saving.')
      finished.heading.focus()
    } catch (err) {
      if (!signal.aborted) { discard(); status.error(userMessage(err)) }
    } finally {
      if (job === current) { job = undefined; sync() }
    }
  }
  const intake = takeIntake(meta.id)
  let sizeRequest = ['target-size', 'form-photo', 'signature'].includes(meta.id) ? intake.sizeRequest : undefined
  function init(setup: Setup) {
    if (page.signal.aborted) return
    editor.abort(); editor = new AbortController()
    options.replaceChildren()
    const { signal } = editor
    operation = setup({ id: meta.id, options, signal, text, changed, ...(sizeRequest && { sizeRequest }),
      acceptFiles: files => { if (!signal.aborted) choose(files) } })
    sizeRequest = undefined
    operation.selection?.(selected.files())
    if (!reading && status.state() === 'loading') status.idle()
    sync()
  }
  function stop() {
    generation++; reading = false
    job?.abort(); job = undefined; discard()
  }
  const ready = loadUtility(meta)
  const load = () => ready.then(m => init(m.default)).catch(() => {
    if (!page.signal.aborted) status.error('This tool’s files didn’t load. Check your connection and reload.')
  })
  void load()
  folder.addEventListener('change', () => { choose(Array.from(folder.files ?? [])); folder.value = '' })
  function clearTask() {
    sizeRequest = undefined
    stop(); editor.abort(); ops.dispose(); operation = undefined
    selected.inputs = []; list.render(); dirty = false; skipped.replaceChildren(); refreshSelection()
    status.idle(clearedMessage())
    void load()
    if (isText) text.focus(); else if (meta.input !== 'none') drop.input.focus()
  }
  window.addEventListener('tools-clear-workspace', clearTask, { signal: page.signal })
  clear.addEventListener('click', () => {
    if (task.outputs.length && !confirmClearResults()) return
    clearTask()
  })
  cancel.addEventListener('click', () => {
    if (reading) { generation++; reading = false } else stop()
    sync()
    status.idle('Cancelled.')
    if (isText) text.focus()
    else if (!run.disabled) run.focus()
    else drop.input.focus()
  })
  form.addEventListener('input', changed)
  form.addEventListener('submit', e => { e.preventDefault(); void execute() })
  document.addEventListener('keydown', e => {
    if (e.isComposing || e.defaultPrevented || document.querySelector('dialog[open]')) return
    if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); void execute() }
    if (e.key === 'Escape' && !cancel.hidden) cancel.click()
  }, { signal: page.signal })
  for (const type of ['dragover', 'drop'] as const) {
    window.addEventListener(type, e => {
      if (e.defaultPrevented || !Array.from(e.dataTransfer?.types ?? []).includes('Files')) return
      e.preventDefault()
      if (type === 'drop') drop.take(e.dataTransfer?.files ?? null)
    }, { signal: page.signal })
  }
  offerSelection(() => selected.files(), page.signal)
  choose(intake.files)
  setDirtyProbe(() => dirty || reading || !!job || !!selected.inputs.length || !!task.outputs.length || text.value !== loadedText)
  return () => {
    page.abort(); editor.abort(); stop(); ops.dispose(); offline.dispose()
    selected.inputs = []; text.value = loadedText = ''; setDirtyProbe(null); root.replaceChildren()
  }
}
