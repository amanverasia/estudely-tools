import { h } from '../dom'
import { translate } from '../i18n/translate'
import type { InputFile, OutputFile } from '../job/task'
import { formatBytes } from '../lib/bytes'
import { isDirty } from '../lib/dirty'
import { LOCKED_REPORT } from '../lib/document-report'
import { clearPending, handoffRules } from '../lib/handoff'
import { itemById, type Item } from '../tools/catalog'
import { maxFiles, maxMiB, workspaceChoices, WorkspaceFiles } from './workspace-files'
import './workspace.css'

const limit = `${maxFiles} files · ${maxMiB} MiB total`
const popup = { 'aria-haspopup': 'dialog', 'aria-controls': 'workspace-dialog' }
let workspace: { files: WorkspaceFiles; open(): void } | undefined

export function hasWorkspace(): boolean { return !!workspace?.files.items.length }
export function clearedMessage() {
  return hasWorkspace() ? 'Cleared. Files kept in the workspace are still available.' : 'Cleared. Nothing from this task is kept by the page.'
}
export function confirmClearResults() {
  return window.confirm(translate('Clear the results? Their download links stop working.'))
}

// No result, original, form state or tool-owned URL crosses the view boundary
// until the visitor explicitly keeps a selection.
export function workspaceAction(outputs: OutputFile[], options: {
  source: Item['id']; signal: AbortSignal; inputs?: (File | InputFile)[]; notes?: string[]
}) {
  const { source, signal, notes } = options
  // A Wi-Fi code and its decoded text can carry a password themselves.
  if (!workspace || signal.aborted || outputs.some(f => handoffRules(f.blob)?.privateCode)) return null
  const inputs = options.inputs?.slice() ?? []
  const lockedInput = source === 'unlock' || (source === 'inspect' && !!notes?.includes(LOCKED_REPORT))
  const sensitive = source === 'protect' || source === 'file-lock' || outputs.some(f => f.protected)
  const originals = h('input', { type: 'checkbox', checked: !sensitive, autocomplete: 'off' })
  const keep = h('button', { type: 'button', ...popup }, 'Keep in workspace')
  const message = h('div', { role: 'status', 'aria-live': 'polite' })
  const el = h('div', { class: 'workspace-keep' },
    h('div', { class: 'workspace-actions' }, keep,
      inputs.length ? h('label', { class: 'choice' }, originals,
        h('span', {}, `Include ${inputs.length} original ${inputs.length === 1 ? 'file' : 'files'} (${formatBytes(inputs.reduce((n, f) => n + f.size, 0))})`)) : null),
    h('p', {}, 'Keep selected results across tools in this tab. Reloading or choosing Clear all ends the task. ', limit, '.'), message)
  let chosen: OutputFile[] = []
  keep.addEventListener('click', () => {
    if (!workspace || !chosen.length) return
    try {
      if (!workspace.files.keep(source, originals.checked ? inputs : [], outputs, chosen, lockedInput)) {
        message.textContent = `Not added. Workspace limit: ${limit}. Choose fewer files, omit originals or remove kept files.`
        return
      }
    } catch {
      message.textContent = 'Could not keep these files. Try a smaller selection.'
      return
    }
    message.textContent = ''
    workspace.open()
  }, { signal })
  function update(selected: OutputFile[]) {
    chosen = selected
    keep.disabled = !chosen.length
    message.textContent = ''
  }
  return { el, update }
}

export function mountWorkspace() {
  if (workspace) return () => {}
  const files = new WorkspaceFiles()
  const events = new AbortController()
  const main = document.querySelector('main')
  const trigger = h('button', { type: 'button', ...popup, click: open })
  const usage = h('span')
  const bar = h('aside', { class: 'workspace-bar', 'aria-label': 'Kept files', hidden: true }, trigger, usage)
  const close = h('button', { type: 'button', click: dismiss }, 'Close')
  const end = h('button', { type: 'button' }, 'Clear all')
  const total = h('p', { class: 'num' })
  const list = h('ol', { class: 'workspace-files', 'aria-label': 'Workspace files' })
  const status = h('span', { role: 'status', 'aria-live': 'polite' })
  const none = h('button', { type: 'button' }, 'Select none')
  const preview = h('button', { type: 'button' }, 'Preview')
  const review = h('div', { class: 'workspace-review' })
  const next = h('div')
  const dialog = h('dialog', { id: 'workspace-dialog', class: 'workspace', 'aria-labelledby': 'workspace-title' },
    h('div', { class: 'workspace-actions' }, h('h2', { id: 'workspace-title' }, 'Task workspace'), close),
    total,
    h('p', {}, 'Kept in this tab until you reload, leave the site or choose Clear all. Clearing one tool keeps these files.'),
    h('p', {}, 'Select one file to preview or two to compare. Start another tool with your selection in list order.'),
    list, h('div', { class: 'workspace-actions' }, preview, none, status), review, next,
    h('div', { class: 'workspace-actions workspace-end' }, end, h('span', {}, 'End this task, stop work and clear the current tool too.')))
  if (main) main.before(bar, dialog)
  else document.body.append(bar, dialog)

  let request: AbortController | undefined
  function stopReview() {
    request?.abort()
    request = undefined
    review.replaceChildren()
  }
  function release() {
    stopReview()
    for (const link of list.querySelectorAll<HTMLAnchorElement>('a[download]')) URL.revokeObjectURL(link.href)
    list.replaceChildren()
    next.replaceChildren()
    status.textContent = ''
  }
  function dismiss() {
    if (dialog.open) dialog.close()
    release()
  }
  function count() {
    const n = files.items.length
    bar.hidden = !n
    trigger.textContent = `Workspace (${n})`
    const used = `${formatBytes(files.bytes)} of ${maxMiB} MiB`
    usage.textContent = `${used} · This tab only`
    total.textContent = `${n} of ${maxFiles} files · ${used}`
  }
  function refresh(message = '') {
    stopReview()
    const selected = files.selection
    const n = selected.length
    status.textContent = `${message}${n} selected`
    none.disabled = !n
    preview.disabled = n !== 1 && n !== 2
    preview.textContent = n === 2 ? 'Compare' : 'Preview'
    next.replaceChildren()
    if (!n) return
    if (selected.some(f => !f.original && f.source === 'ocr' && f.type !== 'application/pdf'))
      next.append(h('p', {}, 'OCR text stays here. Only searchable PDFs from Make searchable can go to another tool.'))
    const choices = workspaceChoices(selected)
    if (choices) next.append(choices)
    else next.append(h('p', {}, 'No compatible tools for this selection.'))
  }
  function draw(message = '') {
    release()
    count()
    for (const [i, file] of files.items.entries()) {
      const label = `${file.name} (file ${i + 1})`
      const description = `workspace-meta-${file.id}`
      const check = h('input', { type: 'checkbox', checked: files.selected.has(file.id), autocomplete: 'off',
        'aria-label': `Select ${label}`, 'aria-describedby': description })
      check.addEventListener('change', () => {
        if (check.checked) files.selected.add(file.id)
        else files.selected.delete(file.id)
        refresh()
      })
      // Originals and extracted content can have arbitrary or misleading types.
      // Only expose binary downloads, even if a browser ignores `download`.
      const href = URL.createObjectURL(file.blob.slice(0, file.size, 'application/octet-stream'))
      const save = h('a', { href, download: file.name, target: '_blank', rel: 'noopener', 'aria-label': `Download ${label}` }, 'Download')
      const remove = h('button', { type: 'button', 'aria-label': `Remove ${label}` }, 'Remove')
      remove.addEventListener('click', () => {
        files.remove(file.id)
        draw('File removed. ')
        const target = list.children[Math.min(i, files.items.length - 1)]?.querySelector('button')
        ;(target ?? close).focus()
      })
      const meta = `${file.original ? 'Original' : 'Result'} · ${itemById(file.source)!.title} · ${formatBytes(file.size)}${file.protected ? ' · Protected' : ''}`
      list.append(h('li', {}, h('label', { class: 'choice' }, check,
        h('span', {}, `${i + 1}. `, h('bdi', {}, file.name), h('small', { id: description }, meta))),
        h('div', { class: 'workspace-actions' }, save, remove)))
    }
    refresh(message)
  }
  function open() {
    draw()
    dialog.showModal()
    dialog.scrollTop = 0
    close.focus()
  }
  none.addEventListener('click', () => {
    files.selected.clear()
    for (const check of list.querySelectorAll('input')) check.checked = false
    refresh()
    list.querySelector('input')?.focus()
  })
  preview.addEventListener('click', async () => {
    stopReview()
    const { signal } = request = new AbortController()
    review.textContent = 'Preparing preview…'
    try {
      const { reviewFiles } = await import('./workspace-preview')
      // Keep the PDF renderer a separate shell entry for selective offline copies.
      if (!signal.aborted) await reviewFiles(files.selection, review, signal, () => import('../lib/render'))
    } catch {
      if (!signal.aborted) review.textContent = 'The preview could not be prepared.'
    }
  })

  // Unlike a normal result link, a workspace branch may replace an unrelated
  // active job. Ask before continueWith fills the one-use handoff slot.
  function destination(e: MouseEvent) {
    if (e.defaultPrevented || e.button || e.ctrlKey || e.metaKey || e.shiftKey || e.altKey) return
    return (e.target as Element).closest<HTMLAnchorElement>('a[data-handoff]')
  }
  next.addEventListener('click', e => {
    if (destination(e) && isDirty(true) && !window.confirm(translate('Replace the current tool and stop any work in progress? Only files kept in the workspace will remain.')))
      e.preventDefault()
  }, true)
  next.addEventListener('click', e => {
    const link = destination(e)
    if (!link) return
    e.preventDefault()
    window.dispatchEvent(new Event('tools-workspace-handoff'))
    dismiss()
    if (location.hash === link.hash) window.dispatchEvent(new HashChangeEvent('hashchange'))
    else location.hash = link.hash
  })

  function clear() {
    dismiss()
    files.clear()
    clearPending()
    count()
  }
  end.addEventListener('click', () => {
    if (!window.confirm(translate('End this task? Clear all kept files and the current tool, including any work in progress.'))) return
    clear()
    main?.focus()
    window.dispatchEvent(new Event('tools-clear-workspace'))
  })
  dialog.addEventListener('close', () => {
    if (dialog.open) return
    release()
    if (bar.hidden && document.activeElement === document.body) main?.focus()
  })
  dialog.addEventListener('drop', e => e.preventDefault())
  dialog.addEventListener('paste', e => e.stopPropagation())
  window.addEventListener('hashchange', dismiss, { signal: events.signal })
  window.addEventListener('pagehide', clear, { signal: events.signal })
  workspace = { files, open }
  return () => {
    events.abort()
    clear()
    bar.remove()
    dialog.remove()
    workspace = undefined
  }
}
