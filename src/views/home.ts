import { h } from '../dom'
import { LARGE_FILE_WARN, LARGE_FILE_WARN_BYTES, SELECT_LABEL } from '../copy'
import { formatBytes } from '../lib/bytes'
import { setDirtyProbe } from '../lib/dirty'
import { clearPending, offerSelection, setPending, takeIntake } from '../lib/handoff'
import { MAX_IMAGES } from '../lib/image-names'
import { filesOfKind, suggestTools, type Suggestion } from '../lib/suggest'
import type { Route } from '../router'
import { TOOLS, toolMeta } from '../tools/registry'
import { accepts, categories, type Category, type Item, itemById, utilities } from '../tools/catalog'
import { toolList } from '../ui/tool-list'
import { dropzone } from '../ui/dropzone'
import { homePreview } from '../ui/home-preview'
import { icon } from '../ui/icon'
import { inspectionPanel } from '../ui/inspection'
import { statusRegion } from '../ui/status'

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`
const HANDOFF_TITLE = 'Opens in this tab with your files. A new tab would not have them.'
// Tools that can run once per file on a batch, and ones that take a single file.
const EACH = TOOLS.filter(t => t.batch).map(t => t.id)
const ONE = ['split', 'extract', 'pdf-to-images']
const PROMPT = ['your files.', 'your tab.', 'no accounts.']
const directoryTitles = { ...categories, pdf: 'PDF tools', text: 'Text tools' }

type FileAction = 'up' | 'down' | 'remove'

function fileRow(file: File, index: number, count: number, preview: HTMLButtonElement, edit: (index: number, act: FileAction) => void) {
  // Keep the moved button focusable at either end, but skip unavailable moves when tabbing.
  const button = (act: FileAction, text: string, label: string, edge = false) => h('button', {
    type: 'button', 'data-act': act, 'aria-label': `${label} (file ${index + 1} of ${count})`,
    title: act === 'remove' ? undefined : `Move ${act}`,
    'aria-disabled': edge ? 'true' : undefined, tabindex: edge ? -1 : undefined,
    click: edge ? undefined : () => edit(index, act),
  }, text)
  const name = h('bdi', { id: `home-file-${index}` }, file.name)
  const position = h('span', { id: `home-position-${index}`, 'data-i18n': true }, `File ${index + 1} of ${count}`)
  preview.setAttribute('aria-labelledby', `${preview.id} ${name.id} ${position.id}`)
  return h('li', {},
    h('div', { class: 'drop-preview' }, h('div', {}, name, h('span', { class: 'drop-meta' }, position, ' · ', formatBytes(file.size))), preview),
    h('div', { class: 'drop-actions' },
      button('up', '↑', `Move ${file.name} up`, index === 0),
      button('down', '↓', `Move ${file.name} down`, index === count - 1),
      button('remove', 'Remove', `Remove ${file.name}`)))
}

// Only explicit inspection and preview actions read selected files here.
export function homeView(root: HTMLElement, category?: Category): (next?: Route) => void {
  let files: File[] = []
  let all: File[] = []
  let kind: Suggestion['kind'] = 'none'
  let handedOff = false
  const status = statusRegion()
  // Announce the change and any warnings, not every row and tool link on each move.
  status.text.className = 'sr-only'
  const suggest = h('div', { class: 'suggest' })
  const drop = dropzone({ accept: 'any', multiple: true, onFiles: choose, status, hint: 'Drop files here for tool suggestions' })
  drop.el.classList.add('drop-home')
  const selection = h('div', { class: 'drop-selection' })
  const summary = h('summary', { title: 'View or edit selected files' })
  const rows = h('ul', { 'aria-label': 'Selected files', tabindex: '0' })
  const details = h('details', {}, summary, rows)
  details.addEventListener('toggle', renderList)
  details.addEventListener('keydown', e => {
    if (e.key === 'Escape' && details.open) { details.open = false; summary.focus() }
  })
  const add = h('button', { type: 'button', class: 'add-btn', hidden: true, click: addFiles }, 'Add files')
  const clearSelection = () => { reset(); drop.input.focus() }
  const clear = h('button', { type: 'button', class: 'clear-btn', hidden: true, click: clearSelection }, 'Clear')
  const paste = h('textarea', { id: 'paste-text', rows: 4, hidden: true, 'aria-label': 'Paste text', placeholder: 'Type or paste text here…',
    spellcheck: 'false', autocomplete: 'off', autocapitalize: 'off' })
  const pasteLabel = h('span', {}, 'Paste text')
  const toggle = h('button', { type: 'button', class: 'paste-toggle', 'aria-expanded': 'false', 'aria-controls': paste.id },
    icon('paste'), pasteLabel)
  const bar = h('div', { class: 'prompt-drop' }, h('span', { class: 'drop-tag', 'aria-hidden': 'true' }, 'drop.*'),
    selection, drop.el, add, toggle, clear)
  function addFiles() {
    // A separate picker keeps Replace and drop independent of a cancelled Add.
    const picker = h('input', { type: 'file', multiple: true, hidden: true })
    picker.addEventListener('cancel', () => picker.remove())
    picker.addEventListener('change', () => {
      if (!root.contains(picker)) return
      const picked = Array.from(picker.files ?? [])
      picker.remove()
      if (picked.length) choose([...all, ...picked])
    })
    bar.append(picker)
    picker.click()
  }
  function showText(open: boolean) {
    paste.hidden = !open
    toggle.setAttribute('aria-expanded', String(open))
    pasteLabel.textContent = open ? 'Hide text' : paste.value ? 'Edit text' : 'Paste text'
  }
  toggle.addEventListener('click', () => {
    showText(!!paste.hidden)
    if (!paste.hidden) paste.focus()
  })
  paste.addEventListener('keydown', e => {
    if (e.key === 'Escape' && !e.isComposing) { showText(false); toggle.focus() }
  })
  const fromText = () => {
    if (paste.value) choose([new File([paste.value], 'text.txt', { type: 'text/plain' })], true)
    else reset(true)
  }
  paste.addEventListener('input', fromText)
  const onPaste = (e: ClipboardEvent) => {
    if (e.defaultPrevented || (e.target !== paste && (e.target as Element)?.closest?.('input, textarea, [contenteditable]'))) return
    const list = Array.from(e.clipboardData?.files ?? [])
    if (list.length) { e.preventDefault(); choose(list); return }
    const text = e.clipboardData?.getData('text/plain')
    if (text && e.target !== paste) { e.preventDefault(); paste.value = text; showText(true); fromText(); paste.focus() }
  }
  document.addEventListener('paste', onPaste)

  if (!category) {
    const hero = h('h1', { class: 'prompt', tabindex: '-1' })
    PROMPT.forEach((t, i) => {
      if (i) hero.append(' ')
      hero.append(h('span', { class: 'prompt-line' }, h('span', { class: 'sym', 'aria-hidden': 'true' }, '$'), t,
        i === PROMPT.length - 1 ? h('span', { class: 'cursor', 'aria-hidden': 'true' }) : null))
    })
    root.append(h('div', { class: 'prompt-hero' }, hero, h('img', { class: 'tray-art', src: '/document-tray.svg', alt: '', width: 300, height: 216 })))
  }
  const directory = toolList({ category, pageTitle: category && directoryTitles[category],
    onClick: carry, onBrowse: e => handOff(e, all, paste.value || undefined) })
  const inspection = inspectionPanel(handOff)
  const preview = homePreview(handOff)
  root.append(bar, paste, status.text, inspection.el, suggest, directory.el, preview.dialog)

  // Only a plain click that opens the tool in this tab carries the files: a new-tab
  // click has its own empty page, and must not leave the slot full for the next tool.
  const plain = (e: MouseEvent) => e.button === 0 && !e.ctrlKey && !e.metaKey && !e.shiftKey && !e.altKey && !e.defaultPrevented
  function handOff(e: MouseEvent, only = files, draft?: string) {
    if (!plain(e) || !only.length) return
    setPending(only, draft); handedOff = true
  }

  // The files chosen on this page go to a tool of the right kind; any other tool opens empty.
  function carry(tool: Item, e: MouseEvent) {
    if ('input' in tool) {
      if (accepts(tool, all)) handOff(e, all)
    } else if (tool.accept === 'mixed' || (tool.accept === 'image' ? kind === 'images' : kind === 'pdf')) {
      handOff(e, tool.multiple || tool.batch ? files : files.slice(0, 1))
    }
  }
  function onCommand(e: MouseEvent) {
    const id = (e.target as Element | null)?.closest?.<HTMLAnchorElement>('.commands a')?.dataset.tool
    const tool = id && itemById(id)
    if (tool) carry(tool, e)
  }
  document.addEventListener('click', onCommand)

  function edit(index: number, act: FileAction) {
    // Positions distinguish duplicate names and even repeated picks of the same File.
    const next = all.slice()
    const to = index + (act === 'up' ? -1 : act === 'down' ? 1 : 0)
    if (act === 'remove') next.splice(index, 1)
    else [next[to], next[index]] = [next[index]!, next[to]!]
    const message = act === 'remove' ? `Removed file ${index + 1}.` : `Moved file ${index + 1} to position ${to + 1} of ${next.length}.`
    choose(next, false, message)
    if (next.length === 1) clear.focus()
    else rows.children[Math.min(to, next.length - 1)]?.querySelector<HTMLButtonElement>(`[data-act="${act}"]`)?.focus()
  }

  function previewButton(index: number) {
    const button = h('button', { type: 'button', id: `preview-file-${index}`, 'data-act': 'preview',
      'aria-haspopup': 'dialog', 'aria-controls': preview.dialog.id }, 'Preview')
    button.addEventListener('click', () => { if (selection.contains(button)) preview.open(all, index, button) })
    return button
  }

  function renderList() {
    // Don't build controls for a large batch until the disclosure is opened.
    rows.replaceChildren()
    if (details.open) all.forEach((file, i) => rows.append(fileRow(file, i, all.length, previewButton(i), edit)))
  }

  function updateBar(description = '', pasted = false) {
    const count = all.length
    const ready = count > 0
    bar.toggleAttribute('data-ready', ready)
    clear.hidden = !ready
    add.hidden = !ready || pasted
    drop.label.textContent = ready && !pasted ? 'Replace' : SELECT_LABEL
    if (count < 2) {
      details.open = false
      summary.replaceChildren()
      selection.replaceChildren()
    }
    renderList()
    if (!ready) return
    const name = h('span', { class: 'drop-name' }, pasted ? 'Text ready' : h('bdi', {}, all[0]!.name))
    const meta = h('span', { class: 'drop-meta' }, description)
    if (count === 1) selection.append(icon('selected'), h('div', { class: 'drop-preview' }, h('div', {}, name, meta), previewButton(0)))
    else {
      name.append(h('span', {}, `+ ${count - 1} more`), icon('down'))
      summary.replaceChildren(name, meta)
      if (!selection.contains(details)) selection.replaceChildren(icon('selected'), details)
    }
  }

  function reset(keepOpen = false) {
    preview.close()
    inspection.select([])
    files = []; all = []; paste.value = ''; kind = 'none'; clearPending()
    showText(keepOpen)
    updateBar()
    status.idle('Selection cleared.')
    suggest.replaceChildren()
  }

  function choose(picked: File[], pasted = false, feedback = '') {
    preview.close()
    inspection.select(pasted ? [] : picked)
    if (!pasted) { paste.value = ''; showText(false) }
    all = picked
    const s = suggestTools(picked)
    suggest.replaceChildren()
    kind = s.kind
    files = kind === 'none' ? [] : filesOfKind(picked, kind)
    clearPending()
    const say = (t: string, cls = 'msg') => suggest.append(h('p', { class: cls }, t))
    const total = all.reduce((sum, f) => sum + f.size, 0)
    const description = pasted ? formatBytes(total) : `${plural(all.length, 'file', 'files')} selected · ${formatBytes(total)}`
    const warning = [
      total > LARGE_FILE_WARN_BYTES ? LARGE_FILE_WARN(total) : '',
      s.kind !== 'none' && !s.tools.length ? `To make a PDF, select ${MAX_IMAGES} images or fewer at a time.` : '',
    ].filter(Boolean).join(' ')
    const skipped = s.kind !== 'none' && s.skipped ? `${plural(s.skipped, 'file', 'files')} skipped for PDF tools. File tools use the full selection.` : ''
    updateBar(description, pasted)
    status.idle([feedback, pasted ? 'Text ready.' : '', description, warning, skipped].filter(Boolean).join(' '))
    if (warning) say(warning, 'notice')
    const matches = utilities.filter(t => accepts(t, all))
    // Generic destinations (including Application packet) follow the PDF choices.
    const local = matches.filter(t => t.input !== 'file')
    const generic = matches.filter(t => t.input === 'file')
    function options(tools: Item[], title: string, limit = 4) {
      const links = tools.map(t => h('li', {}, h('a', { class: 'chip chip-go', href: `#/${t.id}`,
        title: HANDOFF_TITLE, click: (e: Event) => carry(t, e as MouseEvent) }, t.title)))
      if (limit) suggest.append(h('ul', { class: 'local-choices' }, ...links.slice(0, limit)))
      if (links.length > limit) suggest.append(h('details', { class: 'more-tools' }, h('summary', {}, title),
        h('ul', { class: 'local-choices' }, ...links.slice(limit))))
    }
    if (local.length) {
      const value = pasted ? paste.value.trimStart() : ''
      const firstLine = value.slice(0, 4096).split(/\r?\n/, 1)[0]!
      const name = all[0]!.name
      const jsonFile = /\.json$/i.test(name)
      const records = /^\[\s*\{/.test(value)
      const json = jsonFile || records || value.startsWith('{') || /^\[\s*(?:["\d-]|\[|\]|true\b|false\b|null\b)/.test(value)
      const table = !json && (/\.(?:csv|tsv)$/i.test(name) || (/[,\t]/.test(firstLine) && value.includes('\n')))
      const first = records ? 'csv-json' : json ? 'json-workbench'
        : /\.tsv$/i.test(name) || (table && firstLine.includes('\t')) ? 'table-csv'
        : table ? 'clean-csv'
        : /^https?:\/\/\S+$/i.test(value.trimEnd()) ? 'make-qr'
        : /\.md$/i.test(name) || /^#{1,6}\s/.test(value) ? 'markdown'
        : /\.hei[cf]$/i.test(name) ? 'heic-to-jpg' : undefined
      const second = records ? 'json-workbench' : table ? 'csv-editor' : jsonFile ? 'csv-json' : undefined
      const rank = (t: typeof local[number]) => t.id === first ? 4 : t.id === second ? 3 : t.category === category ? 2
        : (table || json) && t.category === 'data' ? 1 : 0
      local.sort((a, b) => rank(b) - rank(a))
    }
    // A single PDF can also be a template. Keep common PDF actions first
    // unless the visitor explicitly opened Applications or Workflows.
    const pdfFirst = s.kind === 'pdf' && category !== 'applications' && category !== 'recipes'
    if (local.length && !pdfFirst) options(local, 'More matching tools', 6)
    if (s.tools.length) {
      const n = files.length
      if (s.kind === 'mixed') say('These tools take PDFs and images together.')
      if (skipped) say(skipped)
      const label = (id: string) => id === 'merge' ? `Merge these ${n} PDFs` : id === 'images-to-pdf' ? `Make a PDF from ${plural(n, 'image', 'images')}` : toolMeta(id)!.title
      const chip = (id: string, only?: File[]) => h('li', {},
        h('a', { class: 'chip chip-go', href: `#/${id}`, title: HANDOFF_TITLE, click: (e: Event) => handOff(e as MouseEvent, only) }, label(id)))
      // One PDF: the usual next steps first, everything else one click away.
      const LEAD = ['split', 'compress', 'ocr', 'protect']
      const lead = n > 1 || s.tools.length <= LEAD.length ? s.tools : LEAD.filter(id => s.tools.includes(id as never))
      const rest = s.tools.filter(id => !lead.includes(id))
      suggest.append(h('ul', { class: 'suggest-list' }, ...lead.map(id => chip(id))))
      if (rest.length) suggest.append(h('details', { class: 'more-tools' }, h('summary', {}, 'More tools'), h('ul', { class: 'suggest-list' }, ...rest.map(id => chip(id)))))
      if (s.kind === 'pdf' && n > 1) {
        // Every other tool takes one PDF: offer them for the first file, naming it.
        const first = files[0]!
        say(`These tools run on each of the ${n} files in turn:`)
        suggest.append(h('ul', { class: 'each-file' }, ...EACH.map(id => chip(id))))
        say(`These use just one file, ${first.name}:`)
        suggest.append(h('ul', { class: 'first-only' }, ...ONE.map(id => chip(id, [first]))))
      }
    }
    if (local.length && pdfFirst) options(local, 'More matching tools', 6)
    options(generic, 'File & archive tools', category === 'files' || (s.kind === 'none' && !local.length) ? 5 : 0)
  }

  // While this view is mounted a file dropped anywhere on the page is taken
  // here, so the browser never navigates away to open it.
  const hasFiles = (e: DragEvent) => Array.from(e.dataTransfer?.types ?? []).includes('Files')
  const onOver = (e: DragEvent) => { if (!hasFiles(e)) return; e.preventDefault(); drop.el.dataset.over = 'true' }
  const onLeave = (e: DragEvent) => { if (!e.relatedTarget) drop.el.dataset.over = 'false' }
  const onEnd = () => { drop.el.dataset.over = 'false' }
  const onDrop = (e: DragEvent) => {
    if (e.defaultPrevented || !hasFiles(e)) return // already taken by the dropzone itself
    e.preventDefault(); drop.el.dataset.over = 'false'
    const list = Array.from(e.dataTransfer?.files ?? [])
    if (list.length) choose(list)
  }
  window.addEventListener('dragover', onOver)
  window.addEventListener('dragleave', onLeave)
  window.addEventListener('drop', onDrop)
  window.addEventListener('dragend', onEnd)
  window.addEventListener('pagehide', preview.close)
  const workspaceHandoff = () => { handedOff = true }
  const releaseSelection = offerSelection(() => { handedOff = true; return all })
  setDirtyProbe((replaceIntake, destination) => {
    if (replaceIntake) return all.length > 0 || !!paste.value
    if (!paste.value || destination?.name === 'home' || destination?.name === 'category') return false
    return destination?.name !== 'utility' || !accepts(destination.meta, all)
  })
  window.addEventListener('tools-clear-workspace', clearSelection)
  window.addEventListener('tools-workspace-handoff', workspaceHandoff)
  const incoming = takeIntake()
  if (incoming.draft) { paste.value = incoming.draft; showText(true) }
  if (incoming.files.length) choose(incoming.files, !!incoming.draft)

  return function dispose(next) {
    releaseSelection()
    setDirtyProbe(null)
    preview.close()
    inspection.select([])
    directory.dispose()
    document.removeEventListener('click', onCommand)
    document.removeEventListener('paste', onPaste)
    window.removeEventListener('dragover', onOver)
    window.removeEventListener('dragleave', onLeave)
    window.removeEventListener('drop', onDrop)
    window.removeEventListener('dragend', onEnd)
    window.removeEventListener('pagehide', preview.close)
    window.removeEventListener('tools-clear-workspace', clearSelection)
    window.removeEventListener('tools-workspace-handoff', workspaceHandoff)
    if (paste.value && (next?.name === 'home' || next?.name === 'category')) setPending(all, paste.value)
    else if (!handedOff) clearPending()
    files = []; all = []; paste.value = ''
    root.replaceChildren()
  }
}
