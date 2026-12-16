import { clear, h } from '../dom'
import { LARGE_FILE_WARN, LARGE_FILE_WARN_BYTES, PRIVACY_LINE } from '../copy'
import { OpsClient } from '../job/ops-client'
import { type InputFile, Task } from '../job/task'
import { type BatchItems, runBatch, runTool } from '../job/workflow'
import { userMessage } from '../lib/errors'
import { setDirtyProbe } from '../lib/dirty'
import { formatBytes } from '../lib/bytes'
import { offerSelection, takeIntake } from '../lib/handoff'
import { safetyNotices } from '../lib/safety-notices'
import { isPdf } from '../lib/file-kind'
import { MAX_IMAGES } from '../lib/image-names'
import { uniqueNames } from '../lib/names'
import { filesOfKind } from '../lib/suggest'
import { loadTool } from '../tools/registry'
import { toolPolicy } from '../tools/policy'
import type { OutSpec, ToolCtx, ToolForm, ToolMeta, WorkerFormTool } from '../tools/types'
import { dropzone } from '../ui/dropzone'
import { fileList } from '../ui/file-list'
import { results } from '../ui/results'
import { statusRegion } from '../ui/status'
import { offlineControl } from '../ui/offline'
import { clearedMessage, confirmClearResults } from '../ui/workspace'

const LOAD_FAILED = 'This tool’s files didn’t load. Check your connection and reload.'
const FINISH_LABEL = 'Stop and keep what’s done'

interface ResultView { out: OutSpec[]; notes: string[]; details: HTMLElement[]; unchecked: Set<OutSpec> }
interface Retry { items: BatchItems; view: ResultView; required: boolean[] }

// A newly successful file can precede an existing download with the same
// name. Reserve all existing names (including edits) before naming new parts.
function reserveNames(previous: OutSpec[], merged: OutSpec[]) {
  const kept = new Set(previous)
  const added = merged.filter(o => !kept.has(o))
  const names = uniqueNames([...previous, ...added].map(o => o.name))
  for (const [i, o] of added.entries()) o.name = names[previous.length + i]!
}

// The generic frame shared by every tool. Returns dispose(), which the router
// calls on leaving the page: it aborts work and releases every URL and buffer.
export function toolPage(root: HTMLElement, meta: ToolMeta): () => void {
  const task = new Task()
  // A palette handoff can reuse the original File even while the PDF buffer
  // is lent to a worker. Removed inputs do not keep their handles alive.
  const handles = new WeakMap<InputFile, File>()
  const policy = toolPolicy(meta.id)
  const ops = new OpsClient()
  let resultsAc = new AbortController()
  let disposed = false
  let def: WorkerFormTool | null = null
  let previewAc: AbortController | null = null
  let previewTimer: ReturnType<typeof setTimeout> | undefined
  let form: ToolForm<unknown> | null = null
  let formAc: AbortController | null = null
  let passwords: HTMLInputElement[] = []
  let retry: Retry | null = null
  let runAc: AbortController | null = null
  let finishAc: AbortController | null = null
  let intakeAc = new AbortController() // aborted by Clear and leaving, so a file still being read stops being parsed
  let reading = 0 // addFiles batches in flight; Run waits for them
  let skippedNote = '' // "N files skipped" from the last drop: a note, not an error, because the other files were added

  const status = statusRegion()
  const notice = h('div', { 'aria-live': 'polite' })
  const options = h('div', { class: 'options', hidden: true })
  const resultsHost = h('div')
  const runBtn = h('button', { type: 'submit', class: 'primary', 'aria-keyshortcuts': 'Control+Enter Meta+Enter' }, meta.id === 'reader' ? 'Save current page' : 'Run')
  const retryFailed = h('button', { type: 'button', hidden: true, 'aria-describedby': 'retry-hint' }, 'Retry failed items')
  const retryHint = h('p', { id: 'retry-hint', class: 'hint', 'aria-live': 'polite', hidden: true })
  const cancelBtn = h('button', { type: 'button', hidden: true }, 'Cancel')
  const cancelRead = h('button', { type: 'button', hidden: true }, 'Cancel reading')
  const runProgress = h('span', { class: 'run-progress', 'aria-hidden': 'true', hidden: true })
  const clearBtn = h('button', { type: 'button' }, 'Clear')
  const finishBtn = h('button', { type: 'button', hidden: true }, FINISH_LABEL)
  const previewLabel = policy.preview === 'compare' ? 'Estimate size and compare' : policy.preview === 'live' ? 'Preview changes' : 'Preview selected page'
  const previewBtn = h('button', { type: 'button', hidden: !policy.preview }, previewLabel)
  const previewHost = h('div', { 'aria-live': 'polite' })
  const runRow = h('div', { class: 'run-row', hidden: true }, runBtn, retryFailed, previewBtn, finishBtn, cancelBtn, clearBtn, runProgress)
  // Choices that apply to every tool rather than to one tool's form.
  const checkbox = (text: string) => { const input = h('input', { type: 'checkbox' }); return { input, el: h('label', { class: 'choice' }, input, h('span', {}, text)) } }
  const dropInfo = checkbox('Remove the title, author and other document information from the result. This does not erase the original file.')
  const confirmSigned = checkbox('Continue even though the digital signature will no longer be valid.')
  const extras = h('div', { class: 'extras', hidden: true }, dropInfo.el, confirmSigned.el)
  const list = fileList(task, { reorderable: meta.multiple, onChange: () => {
    discardResults()
    onFilesChanged()
    status.idle(selectionSummary())
    if (!task.inputs.length) drop.input.focus()
  } })
  const drop = dropzone({
    accept: meta.accept, multiple: meta.multiple || meta.batch, onFiles: files => void addFiles(files), status,
    onSkipped: message => { skippedNote = message; renderNotice() },
  })
  const camera = h('input', { type: 'file', class: 'sr-only', accept: 'image/*', capture: 'environment' })
  const capture = meta.id === 'photo-scan' || meta.accept === 'mixed' ? h('label', { class: 'camera' }, camera, 'Take a photo') : null
  camera.addEventListener('change', () => { drop.take(camera.files); camera.value = '' })
  const retryBtn = h('button', { type: 'button', hidden: true }, 'Try again')
  // One form, so Enter in any field runs the tool, like pressing Run.
  const optionsForm = h('form', { novalidate: true, autocomplete: 'off', spellcheck: 'false' }, options, extras, retryHint, runRow)
  const heading = h('h1', { tabindex: '-1' }, meta.title)
  const offline = offlineControl()

  root.append(
    h('a', { class: 'breadcrumb', href: '#/pdf' }, '← PDF'),
    heading, h('p', {}, meta.blurb), h('p', { class: 'privacy-line' }, PRIVACY_LINE),
    status.el, cancelRead, retryBtn, notice, drop.el, ...(capture ? [capture] : []), list.el, optionsForm, previewHost, resultsHost,
    h('section', { class: 'tool-offline', 'aria-label': 'Offline copy' }, offline.el),
  )

  function discardPreview() {
    clearTimeout(previewTimer); previewTimer = undefined
    previewAc?.abort(); previewAc = null
    clear(previewHost)
    previewBtn.textContent = previewLabel
    previewBtn.disabled = running || reading > 0
  }
  function resetResultView() { resultsAc.abort(); resultsAc = new AbortController(); clear(resultsHost) }
  function discardResults() { discardPreview(); resetResultView(); task.clearOutputs(); setRetry(null) }
  options.addEventListener('workflow-preset-applied', () => {
    // A newly applied workflow needs its own confirmation for signed inputs.
    confirmSigned.input.checked = false
    discardResults()
    status.idle(selectionSummary())
  })
  let running = false
  function syncControls() {
    runBtn.disabled = running || reading > 0
    retryFailed.disabled = runBtn.disabled
    cancelBtn.hidden = !running
    finishBtn.hidden = !running || !(def?.canFinishEarly || (meta.batch && task.inputs.length > 1))
    cancelRead.hidden = reading === 0
    runProgress.hidden = !running
    clearBtn.disabled = running
    // Inputs cannot change under a run (it would produce output for the wrong file).
    const locked = running || reading > 0
    retryBtn.disabled = locked
    drop.setDisabled(locked, running ? undefined : 'Still reading the file…'); list.setLocked(locked)
    camera.disabled = locked
    // Options are read once at Run; editing them mid-run would make the screen disagree with the output.
    options.toggleAttribute('inert', running)
    extras.toggleAttribute('inert', running)
    previewBtn.disabled = locked
    options.setAttribute('aria-busy', String(running))
  }
  const setBusy = (b: boolean) => { running = b; syncControls() }

  function resetForm() {
    formAc?.abort(); formAc = null; form = null
    passwords = []
    clear(options); options.hidden = true
  }

  function renderNotice() {
    const total = task.inputs.reduce((n, f) => n + f.size, 0)
    const msgs = [...(skippedNote ? [skippedNote] : []), ...(total > LARGE_FILE_WARN_BYTES ? [LARGE_FILE_WARN(total)] : []), ...safetyNotices(meta.id, task.inputs)]
    notice.replaceChildren(...msgs.map(m => h('p', { class: 'notice' }, m)))
  }

  function onFilesChanged() {
    if (disposed) return
    renderNotice()
    const enough = def !== null && task.inputs.length >= meta.minFiles
    const signed = policy.modifies && task.inputs.some(f => f.safety?.signed)
    dropInfo.el.hidden = !policy.stripInfo
    confirmSigned.el.hidden = !signed
    confirmSigned.input.checked = false
    extras.hidden = !enough || (dropInfo.el.hidden && !signed)
    runRow.hidden = !enough
    // A reviewed ceiling can be edited before selecting a file. Keep the
    // current form (including later edits) through reordering and replacement.
    const configure = enough || (meta.id === 'submission' && (sizeRequest || form))
    if (form && configure && (def?.keepForm || form.updateFiles?.(task.inputs.slice()))) return
    resetForm()
    if (configure && def) {
      formAc = new AbortController()
      form = def.form({ files: task.inputs.slice(), signal: formAc.signal, ops, ...(sizeRequest && { sizeRequest }) })
      sizeRequest = undefined
      if (meta.batch && task.inputs.length > 1) {
        options.append(h('p', { class: 'hint' }, 'The same settings apply to each PDF. Page ranges use each file’s length. Any preview shows the first file.'))
      }
      options.append(form.el); options.hidden = false
      // Record which controls are passwords before Show can switch them to text.
      if (meta.batch) passwords = [...options.querySelectorAll<HTMLInputElement>('input[type=password]')]
    }
  }

  async function addFiles(files: File[]) {
    if (running || reading || disposed) return
    if (meta.accept !== 'pdf') {
      const images = meta.accept === 'image' ? task.inputs.length + files.length
        : task.inputs.filter(f => !isPdf(f)).length + files.filter(f => !isPdf(f)).length
      if (images > MAX_IMAGES) {
        syncControls() // release the picker after a Home handoff
        status.error(`Choose up to ${MAX_IMAGES} images per run. No files were added.`)
        return
      }
    }
    const gen = task.generation
    const single = !meta.multiple && !meta.batch
    const replacing = single && (task.inputs.length > 0 || files.length > 1)
    if (single) files = files.slice(-1)
    const { signal } = intakeAc
    reading++; syncControls()
    // The sizes are known before any bytes are read, so a very large selection is flagged first.
    const selected = files.reduce((n, f) => n + f.size, 0) + task.inputs.reduce((n, f) => n + f.size, 0)
    try {
      const { accepted, failures } = await ingest(files, signal, selected)
      if (disposed || gen !== task.generation || signal.aborted) return
      // Only a successful intake owns the form and its download URLs.
      if (accepted.length) {
        discardResults()
        task.inputs = single ? accepted : task.inputs.concat(accepted)
        list.render()
        onFilesChanged()
      }
      if (failures.length) {
        const more = failures.length > 1 ? ` ${failures.length} files were not added.` : ''
        status.error(`${failures[0]}${more}${task.inputs.length ? ' The other files were kept.' : ''}`)
      } else status.idle(replacing ? 'Using the newest file; the previous one was replaced.' : selectionSummary())
    } catch (err) {
      if (!disposed && gen === task.generation && !signal.aborted) status.error(userMessage(err))
    } finally {
      reading--
      if (!disposed) {
        if (gen === task.generation) {
          if (signal.aborted) status.idle(task.inputs.length ? `Reading cancelled. ${selectionSummary()}` : 'Reading cancelled.')
          // Startup may have finished while the selection was being checked.
          if (!form && sizeRequest) onFilesChanged()
        }
        syncControls()
      }
    }
  }

  // Keep candidates separate from the live selection until all checks finish.
  // Clear, Cancel and dispose abort the read and drop the entire staged batch.
  async function ingest(files: File[], signal: AbortSignal, selected: number) {
    const staged = new Task()
    const added = await staged.addFiles(files, signal, i => {
      const warning = selected > LARGE_FILE_WARN_BYTES ? ` ${formatBytes(selected)} in total. This can be slow or fail on a device with little memory.` : ''
      status.busy(`Reading file ${i + 1} of ${files.length}…${warning}`, i, files.length * 2)
    })
    signal.throwIfAborted()
    added.forEach((file, i) => handles.set(file, files[i]!))
    const failures: string[] = []
    const wantSafety = policy.modifies
    for (const [i, f] of added.entries()) {
      if (meta.accept === 'image' || (meta.accept === 'mixed' && !isPdf(f))) continue
      f.type = 'application/pdf'
      status.busy(`Checking file ${i + 1} of ${added.length}…`, added.length + i, added.length * 2)
      let failure: string | null = null
      try {
        if (meta.needsPageCount && wantSafety) {
          // One parse for both answers; the buffer is lent to the worker and comes back with them.
          const r = await ops.run('readPdf', [f.bytes], signal, { lend: true })
          f.bytes = r.bytes; f.pageCount = r.pageCount; f.safety = r.safety
        } else if (meta.needsPageCount) {
          f.pageCount = await ops.run('pageCount', [f.bytes], signal)
        } else if (wantSafety) {
          // A file that cannot be inspected simply gets no notice.
          try { f.safety = await ops.run('inspectPdf', [f.bytes], signal) } catch { /* no notice */ }
        }
        if (f.pageCount === 0) failure = 'That PDF has no pages, so it was not added.'
      } catch (err) {
        failure = userMessage(err)
      }
      signal.throwIfAborted()
      if (failure) { staged.remove(f.id); failures.push(failure) }
    }
    return { accepted: staged.inputs, failures }
  }

  // The first selected page as it will appear in the saved PDF.
  function previewIndex(opts: unknown) {
    const o = opts as { indices?: number[]; pages?: number[]; options?: { pages?: number[] } }
    return o.indices?.[0] ?? o.pages?.[0] ?? o.options?.pages?.[0] ?? 0
  }
  async function showPreview(into: HTMLElement, blob: Blob, signal: AbortSignal, caption = 'Preview of page 1', index = 0) {
    try {
      const { openPdf, renderThumbnail } = await import('../lib/render')
      if (signal.aborted) return
      const doc = await openPdf(new Uint8Array(await blob.arrayBuffer()), undefined, signal)
      try {
        if (signal.aborted) return
        const img = await renderThumbnail(doc, index, 360, signal)
        if (disposed || signal.aborted || !into.isConnected) return
        const url = URL.createObjectURL(img)
        signal.addEventListener('abort', () => URL.revokeObjectURL(url), { once: true })
        into.append(h('figure', { class: 'preview' }, h('img', { src: url, alt: `Page ${index + 1} of the ${caption.startsWith('Before') ? 'original' : 'result'}` }), h('figcaption', {}, caption)))
      } finally { void doc.loadingTask.destroy().catch(() => {}) }
    } catch {
      if (!signal.aborted && into.isConnected) into.append(h('p', { class: 'hint' }, 'This page couldn’t be previewed.'))
    }
  }

  function selectionSummary(): string {
    const n = task.inputs.length
    if (!n) return ''
    if (meta.accept === 'mixed') return `${n} ${n === 1 ? 'file' : 'files'} selected.`
    if (meta.accept === 'image') return `${n} ${n === 1 ? 'image' : 'images'} selected.`
    const pages = n === 1 ? task.inputs[0]!.pageCount : undefined
    return n === 1 ? `1 PDF selected${pages ? `, ${pages} ${pages === 1 ? 'page' : 'pages'}` : ''}.` : `${n} PDFs selected.`
  }

  function setRetry(next: Retry | null, changed = false) {
    const failed = next ? [...next.items.values()].filter(item => item.state === 'failed').length : 0
    retry = failed ? next : null
    retryFailed.hidden = !retry
    retryHint.hidden = !retry && !changed
    const prompt = passwords.length ? 'Enter your passwords again to retry. ' : ''
    retryHint.textContent = changed ? 'Settings changed. Choose Run to process all files with the new settings.'
      : retry ? `${failed} ${failed === 1 ? 'file failed' : 'files failed'}. ${prompt}Run starts over with all files.` : ''
    return failed
  }
  // Invalidate on edits rather than copying free-form fields into retry state.
  // Passwords are re-entered for each attempt, including when revealed.
  function checkSettings(e: Event) {
    if (meta.id === 'submission' && !running && task.outputs.length) {
      discardResults()
      status.idle(selectionSummary())
    }
    if (!retry || (e.target instanceof HTMLInputElement && passwords.includes(e.target))) return
    setRetry(null, true)
    status.idle(retryHint.textContent!)
  }

  // Results owns the live checkboxes and edits OutputFile.name in place.
  // Keep selection by output identity: one input can produce several parts.
  const resultChecks = () => resultsHost.querySelectorAll<HTMLInputElement>('.result-file input[type=checkbox]')
  function saveEdits(view: ResultView) {
    const checks = resultChecks()
    view.unchecked.clear()
    for (const [i, spec] of view.out.entries()) {
      spec.name = task.outputs[i]!.name
      if (checks[i]?.checked === false) view.unchecked.add(spec)
    }
  }
  function showResults(view: ResultView) {
    const res = results(task.outputs, { source: meta.id, signal: resultsAc.signal, inputs: task.inputs, notes: view.notes, details: view.details })
    resultsHost.append(res.el)
    if (view.unchecked.size) {
      const checks = resultChecks()
      for (const [i, spec] of view.out.entries()) if (view.unchecked.has(spec)) checks[i]!.checked = false
      // One refresh updates the ZIP, selection summary and handoff together.
      checks[0]?.dispatchEvent(new Event('change', { bubbles: true }))
    }
    return res
  }
  function cancelled() {
    if (retry?.view.out.length) showResults(retry.view)
    status.idle('Cancelled.')
  }

  async function run(retryOnly = false) {
    if (running || reading || disposed) return
    const previous = retryOnly ? retry : null
    if (retryOnly && !previous) return
    if (meta.maxFiles && task.inputs.length > meta.maxFiles) { status.error(`Choose exactly ${meta.maxFiles} files.`); return }
    if (!def || !form || task.inputs.length < meta.minFiles) { status.error(def ? 'Select files first.' : 'Tool not built.'); return }
    let opts: unknown
    const batch = meta.batch && task.inputs.length > 1
    const missing = passwords.find((input, i) => previous?.required[i] && !input.value)
    if (missing) {
      const advanced = missing.closest('details')
      if (advanced) advanced.open = true
      status.error('Re-enter your password to retry failed items.')
      missing.focus()
      return
    }
    try {
      if (!batch) opts = form.read()
      else if (passwords.length) form.read() // validate once, without keeping any password in the retry state
    } catch (err) { status.error(userMessage(err)); return }
    if (!confirmSigned.el.hidden && !confirmSigned.input.checked) { status.error('A file you chose is digitally signed. Tick “Continue even though the digital signature will no longer be valid” to go on.'); return }
    if (previous) {
      saveEdits(previous.view)
      // Abort a pending ZIP now. Keep the previous links alive for Cancel.
      discardPreview()
      resetResultView()
    } else discardResults()
    const ac = runAc = new AbortController()
    const finish = finishAc = new AbortController()
    finishBtn.disabled = false; finishBtn.textContent = FINISH_LABEL
    runProgress.textContent = 'Working…'
    setBusy(true)
    status.busy('Working…')
    const view: ResultView = { out: [], notes: [], details: [], unchecked: previous?.view.unchecked ?? new Set() }
    const attempt: Retry | null = batch ? {
      items: new Map(previous?.items), view, required: passwords.map(input => !!input.value),
    } : null
    try {
      const ctx: ToolCtx = {
        files: task.inputs.slice(), ops, signal: ac.signal, finish: finish.signal,
        progress: (done, total, label) => {
          if (ac.signal.aborted) return
          const text = label ?? 'Working…'
          status.busy(text, done, total)
          runProgress.textContent = total > 0 && done > 0 ? `${Math.min(100, Math.round(done * 100 / total))}% · ${text}` : text
        },
        warn: m => { if (!view.notes.includes(m)) view.notes.push(m) },
        detail: el => { view.details.push(el) },
      }
      const strip = dropInfo.input.checked && !dropInfo.el.hidden
      view.out = attempt ? await runBatch(def, form, ctx, attempt.items, strip) : await runTool(def, ctx, opts, strip)
      if (ac.signal.aborted || disposed) return
      if (previous) reserveNames(previous.view.out, view.out)
      const outputs = task.setOutputs(view.out)
      const failed = setRetry(attempt)
      const res = showResults(view)
      if (policy.preview === 'page' && outputs.length === 1 && !batch) {
        const index = previewIndex(opts)
        void showPreview(res.el, outputs[0]!.blob, resultsAc.signal, `Preview of page ${index + 1}`, index)
      }
      const summary = failed ? `${failed} ${failed === 1 ? 'file failed' : 'files failed'}.` : 'Done.'
      status.done(`${summary} ${outputs.length === 1 ? 'Your file is ready to save.' : `${outputs.length} files are ready to save.`}`)
      res.heading.focus()
    } catch (err) {
      if (disposed) return
      // Cancel and Clear already wrote their own status; a late catch must not overwrite it (or a newer run's).
      if (!ac.signal.aborted) {
        if ((err as Error)?.name === 'CancelledError') cancelled()
        else {
          if (attempt && !view.out.length) setRetry(attempt) // every file failed
          status.error(userMessage(err))
        }
      }
    } finally {
      if (runAc === ac) { runAc = null; if (!disposed) setBusy(false) }
    }
  }

  // Runs the tool with the actual selection and draws the result, so size, angle or position can be judged first.
  async function preparePreview() {
    if (!def || !form || running || reading) return
    let opts: Record<string, unknown>
    try { opts = form.read() as Record<string, unknown> } catch (err) { status.error(userMessage(err)); return }
    const first = task.inputs[0]
    if (!first) return
    discardPreview()
    previewBtn.textContent = 'Cancel preview'
    const ac = previewAc = new AbortController()
    const index = previewIndex(opts)
    const preparing = h('p', { class: 'hint' }, 'Preparing preview…')
    previewHost.append(preparing)
    try {
      const [out] = await def.run({
        files: [first], ops, signal: ac.signal,
        progress: (_done, _total, label) => { if (label && !ac.signal.aborted) preparing.textContent = label },
        warn: () => {},
      }, opts)
      if (disposed || ac.signal.aborted || !out || !(out.bytes instanceof Uint8Array)) return
      const holder = h('div', { class: 'preview-holder' })
      previewHost.replaceChildren(holder)
      if (policy.preview === 'compare') {
        holder.append(h('p', { class: 'notice' }, `First file · ${formatBytes(first.size)} → ${formatBytes(out.bytes.length)} before optional metadata removal.`))
      }
      if (policy.preview !== 'page') {
        await showPreview(holder, new Blob([first.bytes as BlobPart]), ac.signal, `Before, page ${index + 1}`, index)
      }
      if (ac.signal.aborted) return
      const sheet = meta.id === 'n-up' || meta.id === 'booklet'
      const after = sheet ? 'After, first sheet' : `${policy.preview === 'page' ? 'Preview' : 'After'}, page ${index + 1} only`
      await showPreview(holder, new Blob([out.bytes as BlobPart], { type: 'application/pdf' }), ac.signal, `${after}. Nothing is saved until you press Run.`, sheet ? 0 : index)
      if (!ac.signal.aborted) previewBtn.textContent = 'Hide preview'
    } catch (err) {
      if (!disposed && !ac.signal.aborted) { discardPreview(); status.error(userMessage(err)) }
    }
  }
  previewBtn.addEventListener('click', () => {
    if (previewAc || previewTimer) discardPreview()
    else void preparePreview()
  })
  if (policy.preview) options.addEventListener('input', () => {
    const refresh = policy.preview === 'live' && (previewAc || previewTimer)
    discardPreview()
    // Opt in once; avoid rewriting large PDFs on every keystroke.
    if (refresh) {
      previewBtn.textContent = 'Cancel preview'
      previewTimer = setTimeout(() => { discardPreview(); void preparePreview() }, 400)
    }
  })

  optionsForm.addEventListener('submit', e => { e.preventDefault(); if (!runBtn.disabled) void run() })
  optionsForm.addEventListener('input', checkSettings)
  optionsForm.addEventListener('change', checkSettings)
  retryFailed.addEventListener('click', () => { void run(true) })
  finishBtn.addEventListener('click', () => {
    finishAc?.abort()
    finishBtn.disabled = true; finishBtn.textContent = def?.canFinishEarly ? 'Finishing the current page…' : 'Finishing the current file…'
  })
  cancelRead.addEventListener('click', () => {
    intakeAc.abort()
    intakeAc = new AbortController()
  })
  cancelBtn.addEventListener('click', () => {
    if (!running) return
    runAc?.abort(); runAc = null // the aborted run's finally must not touch the controls
    setBusy(false)
    cancelled()
  })
  clearBtn.addEventListener('click', () => {
    if (task.outputs.length && !confirmClearResults()) return
    clearTask()
  })
  function clearTask() {
    incoming.length = 0
    sizeRequest = undefined
    runAc?.abort(); runAc = null
    discardResults()
    resetForm()
    task.clear()
    confirmSigned.input.checked = dropInfo.input.checked = false
    extras.hidden = true
    intakeAc.abort(); intakeAc = new AbortController()
    def?.dispose?.()
    ops.dispose()
    list.render()
    skippedNote = ''
    notice.replaceChildren()
    runRow.hidden = true
    setBusy(false)
    status.idle(clearedMessage())
    drop.input.focus()
  }

  // Files chosen on the home page. Taken (and so cleared from the handoff slot)
  // immediately; fed through the normal add path once the tool is ready.
  const intake = takeIntake(meta.id)
  const incoming = intake.files
  let sizeRequest = meta.id === 'submission' ? intake.sizeRequest : undefined
  const releaseSelection = offerSelection(() => incoming.length ? incoming : task.inputs.map(file => handles.get(file)!))

  // Load the tool definition and warm the worker in parallel. If either fails the
  // files from the home page stay in `incoming` and "Try again" repeats this step.
  function boot() {
    retryBtn.hidden = true
    status.loading('Loading tool…')
    // A pending handoff owns the first selection. Don't start another
    // intake alongside it while the worker is warming up.
    if (incoming.length) { drop.setDisabled(true, 'Loading tool…'); camera.disabled = true }
    // Cancelling an early file check can terminate the worker while its
    // warm-up is still queued. OpsClient re-warms it on the next request.
    const warm = meta.warm.length ? ops.warm(meta.warm).catch(err => {
      if ((err as Error)?.name !== 'CancelledError') throw err
    }) : Promise.resolve()
    Promise.all([loadTool(meta.id), warm]).then(([tool]) => {
      if (disposed) return
      def = tool
      if (status.state() === 'loading') status.idle()
      // A selection made during startup may still have its bytes lent to
      // readPdf. Let intake build the form once the worker returns them.
      if (!reading) onFilesChanged()
      if (incoming.length) {
        const usable = filesOfKind(incoming, meta.accept === 'image' ? 'images' : meta.accept)
        incoming.length = 0
        // A single-file tool uses the first file; the home page only offers it for one anyway.
        if (usable.length) void addFiles(meta.multiple || meta.batch ? usable : usable.slice(0, 1))
        else { syncControls(); status.idle('Those files don’t fit this tool.') }
      }
    }, err => {
      if (disposed || (err as Error)?.name === 'CancelledError') return
      status.error((err as Error)?.message === 'tool not built' ? 'Tool not built.' : LOAD_FAILED)
      retryBtn.hidden = false
    })
  }
  retryBtn.addEventListener('click', () => {
    // A failed worker import can stay rejected for that worker's lifetime.
    // Retry with a fresh module map, keeping the pending handoff intact.
    ops.dispose()
    boot()
  })
  boot()

  // Work that leaving would discard; main.ts asks before following an in-app link.
  setDirtyProbe(() => !disposed && (incoming.length > 0 || running || reading > 0 || task.inputs.length > 0 || task.outputs.length > 0))

  // A file dropped anywhere on the page is taken here, so the browser never navigates
  // away to open it (which would destroy the task). The dropzone handles its own drops.
  const hasFiles = (e: DragEvent) => Array.from(e.dataTransfer?.types ?? []).includes('Files')
  const onOver = (e: DragEvent) => { if (hasFiles(e)) e.preventDefault() }
  const onDrop = (e: DragEvent) => {
    if (e.defaultPrevented || !hasFiles(e)) return
    e.preventDefault()
    drop.take(e.dataTransfer?.files ?? null)
  }
  function onKey(e: KeyboardEvent) {
    if (e.defaultPrevented || e.isComposing || e.repeat || e.altKey || document.querySelector('dialog[open]')) return
    if (e.key === 'Enter' && (e.ctrlKey || e.metaKey) && !runRow.hidden && !runBtn.disabled) {
      e.preventDefault()
      runBtn.click()
    } else if (e.key === 'Escape') {
      if (running) cancelBtn.click()
      else if (!cancelRead.hidden) cancelRead.click()
      else if (previewAc || previewTimer) discardPreview()
      else return
      e.preventDefault()
    }
  }
  window.addEventListener('keydown', onKey)
  window.addEventListener('tools-clear-workspace', clearTask)
  window.addEventListener('dragover', onOver)
  window.addEventListener('drop', onDrop)

  return function dispose() {
    if (disposed) return
    disposed = true
    releaseSelection()
    setDirtyProbe(null)
    def?.dispose?.()
    window.removeEventListener('keydown', onKey)
    window.removeEventListener('tools-clear-workspace', clearTask)
    window.removeEventListener('dragover', onOver)
    window.removeEventListener('drop', onDrop)
    incoming.length = 0
    runAc?.abort(); runAc = null
    intakeAc.abort()
    resetForm()
    retry = null
    task.clear()
    discardPreview()
    resultsAc.abort()
    ops.dispose()
    offline.dispose()
    clear(root)
  }
}
