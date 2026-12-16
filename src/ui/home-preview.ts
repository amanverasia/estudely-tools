import { h } from '../dom'
import { abortable } from '../lib/abortable'
import { isImage, isPdf } from '../lib/file-kind'
import { displayName } from '../lib/names'
import { accepts, type Item, itemById, isText } from '../tools/catalog'
import { nextTools } from '../tools/registry'
import type { PreviewProblem } from './workspace-preview'
import './home-preview.css'

type Id = Item['id']
type Handoff = (e: MouseEvent, files: File[]) => void

// Some pickers return no MIME type, or the spreadsheet app's type for CSV.
// This is a hint only: the preview still checks headers before any decode.
function previewType(file: File) {
  const type = file.type.split(';', 1)[0]!.trim()
  if (type === 'application/vnd.ms-excel' && /\.csv$/i.test(file.name)) return 'text/csv'
  if (type && type !== 'application/octet-stream') return type
  if (isPdf(file)) return 'application/pdf'
  if (/\.jpe?g$/i.test(file.name)) return 'image/jpeg'
  if (/\.png$/i.test(file.name)) return 'image/png'
  if (/\.webp$/i.test(file.name)) return 'image/webp'
  if (/\.json$/i.test(file.name)) return 'application/json'
  if (/\.csv$/i.test(file.name)) return 'text/csv'
  if (/\.tsv$/i.test(file.name)) return 'text/tab-separated-values'
  if (/\.(txt|log|md)$/i.test(file.name)) return 'text/plain'
  return type
}

function singleTools(file: File, type: string, problem?: PreviewProblem): Id[] {
  if (problem === 'protected') return ['unlock', 'inspect']
  if (problem === 'encoding') return ['encoding', 'file-type', 'file-info']
  if (problem === 'dimensions') return ['resize-image', 'file-info']
  if (problem === 'unreadable' || problem === 'empty') return ['file-type', 'file-info', 'checksum']
  if (isPdf(file)) return ['reader', 'split', 'compress', 'inspect']
  if (isImage(file)) return ['resize-image', 'crop-image', 'compress-image']
  if (isText(file)) {
    if (/json/.test(type) || /\.json$/i.test(file.name)) return ['json-workbench', 'word-count', 'file-info']
    if (/csv|tab-separated/.test(type) || /\.(csv|tsv)$/i.test(file.name)) return ['csv-editor', 'clean-csv', 'file-info']
    return ['word-count', 'whitespace', 'replace', 'file-info']
  }
  return ['browse-zip', 'file-type', 'file-info', 'checksum']
}

// Always pass the actual originals. Even two picks with the same name can
// represent different files; only an explicit same-tab click fills the slot.
function actions(files: File[], index: number, type: string, problem: PreviewProblem | undefined,
  blocked: Set<number>, handOff: Handoff, signal: AbortSignal) {
  const el = h('div', { class: 'home-preview-actions' })
  const file = files[index]!
  function group(id: string, title: string, subset: File[], ids: Id[], locked = false) {
    const pdf = nextTools(locked ? 'protect' : '', subset)
    const links = h('div', { class: 'home-preview-row' })
    for (const target of ids) {
      const tool = itemById(target)
      if (!tool) continue
      const compatible = 'input' in tool ? accepts(tool, subset) : pdf.some(t => t.id === target)
      if (!compatible) continue
      const link = h('a', { class: 'chip chip-go', href: `#/${target}`, 'aria-describedby': id,
        title: 'Opens in this tab with your files. A new tab would not have them.' }, tool.title)
      link.addEventListener('click', e => handOff(e, subset), { signal })
      links.append(link)
    }
    if (!links.childElementCount) return
    const heading = h('h3', { id }, h('span', { 'data-i18n': true }, title),
      subset.length > 1 ? ` (${subset.length})` : null)
    el.append(h('section', { 'aria-labelledby': id }, heading, links))
  }
  group('preview-one', 'This file only', [file], singleTools(file, type, problem), problem === 'protected')
  if (files.length > 1) {
    const pdf = isPdf(file)
    const matching = pdf ? isPdf : isImage(file) ? isImage : undefined
    const same = matching && !blocked.has(index) ? files.filter((f, i) => !blocked.has(i) && matching(f)) : []
    const tools: Id[] = pdf ? ['merge', 'compare', 'rotate'] : ['images-to-pdf', 'compare-images', 'bulk-images']
    if (same.length > 1 && same.length !== files.length)
      group('preview-matching', pdf ? 'Matching PDFs' : 'Matching images', same, tools)
    const batch: Id[] = same.length === files.length ? tools : blocked.size ? [] : ['submission']
    group('preview-all', 'All selected files', files, [...batch, 'zip', 'rename', 'file-info'])
  }
  return el
}

export function homePreview(handOff: Handoff) {
  const closeButton = h('button', { type: 'button' }, 'Close')
  const previous = h('button', { type: 'button' }, 'Previous file')
  const next = h('button', { type: 'button' }, 'Next file')
  const position = h('span', { class: 'num', id: 'preview-position', 'aria-live': 'polite', 'data-i18n': true })
  const nav = h('div', { class: 'home-preview-row' }, previous, next)
  const meta = h('div', { class: 'home-preview-meta', id: 'preview-metadata' })
  const status = h('p', { role: 'status', 'aria-live': 'polite' })
  const view = h('div', { class: 'home-preview-view' })
  const choices = h('div')
  const dialog = h('dialog', { class: 'home-preview', id: 'home-preview', 'aria-labelledby': 'home-preview-title',
    'aria-describedby': 'preview-position preview-metadata' },
    h('div', { class: 'home-preview-row' }, h('h2', { id: 'home-preview-title', 'data-i18n': true }, 'File preview'), closeButton),
    position, meta, nav, status, view, choices)
  let files: File[] = []
  let index = 0
  let origin: HTMLButtonElement | undefined
  let request: AbortController | undefined
  // Remember only positions to avoid suggesting Merge after discovering a
  // protected or unreadable PDF in this selection. Other files are never probed.
  const blocked = new Set<number>()

  function stop() {
    request?.abort()
    request = undefined
    status.textContent = ''
    meta.replaceChildren()
    view.replaceChildren()
    choices.replaceChildren()
  }
  function dismiss(restore = false) {
    stop()
    files = []
    position.textContent = ''
    const target = origin
    origin = undefined
    if (dialog.open) dialog.close()
    if (restore) target?.focus()
  }
  async function show(at: number) {
    const file = files[at]
    if (!file) return
    stop()
    index = at
    const { signal } = request = new AbortController()
    const type = previewType(file)
    position.textContent = `File ${at + 1} of ${files.length}`
    meta.append(h('bdi', { translate: 'no' }, displayName(file.name)), h('br'),
      type ? h('bdi', { translate: 'no' }, type) : h('span', { 'data-i18n': true }, 'Unknown type'),
      ` · ${file.size} `, h('span', { 'data-i18n': true }, file.size === 1 ? 'byte' : 'bytes'))
    nav.hidden = files.length < 2
    previous.setAttribute('aria-disabled', String(at === 0))
    next.setAttribute('aria-disabled', String(at === files.length - 1))
    previous.tabIndex = at === 0 ? -1 : 0
    next.tabIndex = at === files.length - 1 ? -1 : 0
    dialog.scrollTop = 0
    status.className = ''
    status.textContent = 'Preparing preview…'
    let problem: PreviewProblem | undefined
    try {
      const { previewFile } = await abortable(import('./workspace-preview'), signal)
      signal.throwIfAborted()
      const result = await previewFile({ name: file.name, type, blob: file }, signal)
      if (signal.aborted) return
      if (result.kind === 'ready') {
        view.append(result.content)
        status.className = 'sr-only'
        status.textContent = 'Preview ready.'
      } else {
        problem = result.kind
        if (result.dimensions) meta.append(` · ${result.dimensions}`)
        status.textContent = result.message
      }
    } catch {
      if (signal.aborted) return
      status.textContent = 'The preview could not be prepared.'
    }
    if (problem === 'protected' || problem === 'unreadable' || problem === 'empty') blocked.add(at)
    else blocked.delete(at)
    choices.append(actions(files, at, type, problem, blocked, handOff, signal))
  }
  function open(selection: File[], at: number, trigger: HTMLButtonElement) {
    files = selection
    origin = trigger
    void show(at)
    if (!dialog.open) dialog.showModal()
    closeButton.focus()
  }
  previous.addEventListener('click', () => void show(index - 1))
  next.addEventListener('click', () => void show(index + 1))
  closeButton.addEventListener('click', () => dismiss(true))
  dialog.addEventListener('cancel', e => { e.preventDefault(); dismiss(true) })
  dialog.addEventListener('close', () => { if (!dialog.open) dismiss(true) })
  dialog.addEventListener('paste', e => e.stopPropagation())
  return { dialog, open, close: () => { blocked.clear(); dismiss() } }
}
