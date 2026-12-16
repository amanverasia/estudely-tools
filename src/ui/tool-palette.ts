import { h } from '../dom'
import { type Item, itemById } from '../tools/catalog'
import { taskResults } from './task-search'

// Only mounted tool routes contribute IDs. This list lasts for one page load.
let recentIds: Item['id'][] = []
export function rememberTool(id: string) {
  const tool = itemById(id)
  if (tool) recentIds = [tool.id, ...recentIds.filter(previous => previous !== id)].slice(0, 5)
}

function toolLinks(tools: Item[], labelledBy?: string) {
  return h('ul', { 'aria-labelledby': labelledBy }, ...tools.map(t =>
    h('li', {}, h('a', { href: `#/${t.id}`, 'data-tool': t.id }, h('strong', {}, t.title), h('span', {}, t.blurb)))))
}

// Use real links so the usual leave confirmation and same-tab handoff apply.
export function toolPalette() {
  const button = h('button', {
    type: 'button', class: 'open-tools', 'aria-haspopup': 'dialog', 'aria-keyshortcuts': 'Control+k Meta+k /',
    title: 'Open tools (Ctrl or ⌘ + K)', 'aria-label': 'Tools',
  }, h('span', {}, 'Tools'), h('kbd', { 'aria-hidden': 'true' }, '/'))
  const search = h('input', { type: 'search', 'aria-label': 'Search tools', autocomplete: 'off', spellcheck: 'false', placeholder: 'Search by tool or task…' })
  const close = h('button', { type: 'button' }, 'Close')
  const list = h('div', { class: 'command-list' })
  const clearHistory = h('button', { type: 'button', title: 'Clear recent tools in this tab' }, 'Clear history')
  const found = h('span', { class: 'hint', 'aria-live': 'polite' })
  const dialog = h('dialog', { class: 'commands', 'aria-labelledby': 'palette-title' },
    h('div', { class: 'command-title' }, h('h2', { id: 'palette-title' }, 'Open a tool'), found, close),
    search, list,
    h('p', { class: 'hint' }, 'Ctrl or ⌘ + K opens tools. Ctrl or ⌘ + Enter runs the current tool. Esc closes this list or cancels work.'))
  function filter() {
    const query = search.value.trim()
    const { tools, proposal } = taskResults(query, 'palette')
    if (!query && recentIds.length) {
      list.replaceChildren(
        h('div', { class: 'command-title' }, h('h3', { id: 'palette-recent' }, 'Recent tools'), clearHistory),
        toolLinks(recentIds.map(id => itemById(id)!), 'palette-recent'),
        h('h3', { id: 'palette-other' }, 'Other tools'),
        toolLinks(tools.filter(t => !recentIds.includes(t.id)), 'palette-other'))
    } else list.replaceChildren(...(proposal ? [proposal] : []), toolLinks(tools))
    found.textContent = tools.length ? `${tools.length} ${tools.length === 1 ? 'tool' : 'tools'}` : 'No matches'
    list.scrollTop = 0
  }
  button.addEventListener('click', () => {
    search.value = ''
    filter()
    dialog.showModal()
    search.focus()
  })
  search.addEventListener('input', filter)
  clearHistory.addEventListener('click', () => {
    recentIds = []
    filter()
    search.focus()
  })
  close.addEventListener('click', () => dialog.close())
  dialog.addEventListener('close', () => {
    if (dialog.open) return // A queued close event can arrive after reopening.
    search.value = ''
    list.replaceChildren()
  })
  list.addEventListener('click', e => {
    if (!e.defaultPrevented && (e.target as Element).closest('a')) dialog.close()
  })
  dialog.addEventListener('keydown', e => {
    if (e.isComposing || e.altKey || e.ctrlKey || e.metaKey) return
    if (e.key === 'Escape') {
      // Some browsers otherwise clear a non-empty search input on the first
      // Escape, leaving the dialog open despite the shortcut shown below it.
      e.preventDefault()
      dialog.close()
    } else if (e.key === 'Enter' && e.target === search) {
      e.preventDefault()
      // Enter in the search box always means ordinary navigation. ArrowDown
      // or Tab first focuses the explicit, reviewed settings action.
      list.querySelector<HTMLAnchorElement>('ul a')?.click()
    } else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault()
      const links = [...list.querySelectorAll('a')]
      const index = links.indexOf(document.activeElement as HTMLAnchorElement)
      const next = index === -1 ? (e.key === 'ArrowDown' ? 0 : links.length - 1) : index + (e.key === 'ArrowDown' ? 1 : -1)
      ;(links[next] ?? search).focus()
    }
  })
  return { button, dialog }
}

export function openToolsShortcut(e: KeyboardEvent) {
  if (e.defaultPrevented || e.isComposing || e.repeat || e.altKey || document.querySelector('dialog[open]')) return
  const typing = (e.target as Element | null)?.closest?.('input,textarea,select,[contenteditable]')
  if ((e.key.toLowerCase() === 'k' && (e.ctrlKey || e.metaKey)) || (e.key === '/' && !typing && !e.ctrlKey && !e.metaKey)) {
    e.preventDefault()
    document.querySelector<HTMLButtonElement>('.open-tools')?.click()
  }
}
