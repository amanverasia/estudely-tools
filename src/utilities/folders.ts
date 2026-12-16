import { h } from '../dom'
import { formatBytes } from '../lib/bytes'
import { ValidationError } from '../lib/errors'
import { displayName } from '../lib/names'
import { radioField, textField } from '../ui/fields'
import { compareFolders, type Comparison, type Difference, type Folder, folderReport, indexFolder } from './folders-compare'
import { type Editor, type Setup, textOutput } from './types'
import './folders.css'

function picker(label: string, { changed, signal }: Editor) {
  const input = h('input', { type: 'file', class: 'sr-only', webkitdirectory: true, multiple: true })
  const summary = h('span', { 'aria-live': 'polite' }, 'No folder selected')
  let folder: Folder | undefined
  input.addEventListener('change', () => {
    folder = undefined
    try {
      folder = indexFolder(input.files ?? [])
      const count = folder.entries.size
      summary.replaceChildren(h('bdi', {}, displayName(folder.root)),
        ` · ${count} ${count === 1 ? 'file' : 'files'} · ${formatBytes(folder.bytes)}`)
    } catch (error) {
      summary.textContent = error instanceof ValidationError ? error.message : 'Select a readable folder.'
    }
    input.value = ''
    changed()
  }, { signal })
  signal.addEventListener('abort', () => {
    folder = undefined
    input.value = ''
    summary.replaceChildren()
  }, { once: true })
  return {
    el: h('div', { class: 'field' }, h('label', { class: 'camera' }, input, label), summary),
    get: () => folder,
  }
}

const labels = {
  added: 'Added', removed: 'Removed', modified: 'Modified', verified: 'Verified match', 'same-size': 'Same size (unverified)',
}

function entry(row: Difference) {
  function side(label: string, info: Difference['original']) {
    return h('div', {}, h('dt', {}, label), h('dd', {}, ...(info ? [
      `${info.bytes.toLocaleString()} ${info.bytes === 1 ? 'byte' : 'bytes'}`,
      h('span', {}, info.modifiedUtc?.replace('T', ' ').replace('Z', ' UTC') ?? 'Date unknown'),
    ] : ['Not present'])))
  }
  return h('li', {}, h('div', { class: 'folder-path' }, h('bdi', {}, displayName(row.path)),
    h('strong', {}, labels[row.status])),
  h('dl', {}, side('Original', row.original), side('Revised', row.revised)))
}

function review(rows: Difference[], mode: Comparison) {
  const filters: ['all' | Difference['status'], string][] = [['all', `All (${rows.length})`]]
  for (const key of ['added', 'removed', 'modified', mode === 'verify' ? 'verified' : 'same-size'] as const) {
    filters.push([key, `${labels[key]} (${rows.filter(row => row.status === key).length})`])
  }
  const status = radioField('Filter by change', filters, 'all')
  const path = textField('Filter by path')
  path.input.maxLength = 4096
  const list = h('ul', { class: 'folder-list', 'aria-label': 'File comparison' })
  const count = h('span', { 'aria-live': 'polite' })
  const previous = h('button', { type: 'button' }, 'Previous')
  const next = h('button', { type: 'button' }, 'Next')
  const size = 25
  let matches = rows, first = 0
  function show() {
    const page = matches.slice(first, first + size)
    count.textContent = page.length ? `Showing ${first + 1}–${first + page.length} of ${matches.length}` : 'No matching paths.'
    previous.disabled = first === 0
    next.disabled = first + size >= matches.length
    previous.hidden = next.hidden = matches.length <= size
    list.replaceChildren(...page.map(entry))
  }
  function filter() {
    const kind = status.get(), query = path.get().toLowerCase()
    matches = rows.filter(row => (kind === 'all' || row.status === kind) && row.path.toLowerCase().includes(query))
    first = 0
    show()
  }
  status.onChange(filter)
  path.input.addEventListener('input', filter)
  previous.addEventListener('click', () => { first -= size; show() })
  next.addEventListener('click', () => { first += size; show() })
  show()
  return h('div', { class: 'folder-review' }, h('p', {},
    'The JSON report includes all relative paths, byte counts and modification dates, regardless of filters.'),
  status.el, path.el, h('div', { class: 'field-row' }, count, previous, next), list)
}

const setup: Setup = editor => {
  const { options } = editor
  if (typeof document.createElement('input').webkitdirectory !== 'boolean') {
    const message = 'Folder selection is unavailable in this browser. Try a browser with a folder picker.'
    return { validate: () => message, async run() { throw new ValidationError(message) } }
  }
  const original = picker('Select original folder', editor)
  const revised = picker('Select revised folder', editor)
  const mode = radioField<Comparison>('Comparison', [
    ['verify', 'Verify contents'], ['quick', 'Quick check (size only)'],
  ], 'verify', 'Verify reads equal-size pairs byte for byte (512 MiB per folder). Quick check leaves equal sizes unverified.')
  options.append(h('p', {}, 'Select two folders with 1–5,000 files each. Added and removed files are relative to the original.'),
    h('div', { class: 'field-row folder-pickers' }, original.el, revised.el),
    h('p', { class: 'hint' }, 'Paths are case-sensitive. The top folder names, empty directories and changes to dates alone are ignored. Nothing is changed on disk.'),
    mode.el)
  return {
    validate: () => original.get() && revised.get() ? undefined : 'Select both folders to compare them.',
    async run(ctx) {
      const a = original.get(), b = revised.get()
      if (!a || !b) throw new ValidationError('Select both folders and check that each has files to compare.')
      const comparison = mode.get()
      const rows = await compareFolders(a, b, comparison, ctx)
      if (comparison === 'quick') ctx.note('Only paths and sizes were checked. Files of the same size can have different contents.')
      ctx.detail(review(rows, comparison))
      return [textOutput(folderReport(comparison, rows), 'folder-comparison.json', 'application/json')]
    },
  }
}

export default setup
