import { h } from '../dom'
import { catalog, categories, type Category, inCategory, type Item, itemById } from '../tools/catalog'
import { icon, toolIcon } from './icon'
import { taskResults } from './task-search'

const picks: [Item['id'], string][] = [
  ['form-photo', 'JPEG target: 20–50 KB'],
  ['merge', 'Combine files in order'],
  ['image-to-text', 'OCR: English, Hindi or Gujarati'],
  ['zip', 'Bundle files in one archive'],
]
const primary = ['pdf', 'images', 'applications', 'text'] as const
const secondary = ['all', 'applications', 'files', 'qr', 'data', 'recipes'] as const

interface DirectoryOptions {
  category?: Category
  pageTitle?: string
  onClick?(tool: Item, e: MouseEvent): void
  onBrowse?(e: MouseEvent): void
}

export function toolList(o: DirectoryOptions) {
  const active = o.category
  const events = new AbortController()
  const title = h(o.pageTitle ? 'h1' : 'h2', { id: 'tools-title', tabindex: '-1' })
  const search = h('input', { type: 'search', placeholder: `Search all ${catalog.length} tools`, 'aria-label': 'Find a tool',
    autocomplete: 'off', spellcheck: 'false' })
  const count = h('p', { class: 'search-count', 'aria-live': 'polite' })
  const settings = h('div', { 'aria-live': 'polite' })
  const groups = h('div', { class: 'tool-groups' })
  const more = h('details', { class: 'more-categories' })
  const summary = h('summary', {}, 'More', icon('down'))
  const close = (e: Event) => {
    const target = e.target as Node
    if (!more.open || more.contains(target)) return
    // WebKit can focus the enclosing <main> on pointerdown inside a link.
    // Hiding the menu before pointerup would swallow that link's click.
    if (e.type === 'focusin' && target.contains(more)) return
    more.open = false
  }
  document.addEventListener('pointerdown', close, { signal: events.signal })
  document.addEventListener('focusin', close, { signal: events.signal })
  more.addEventListener('keydown', e => {
    if (e.key === 'Escape' && more.open) { more.open = false; summary.focus() }
  })

  function tab(key?: Category, menu = false) {
    const label = key ? categories[key] : 'Quick picks'
    const link = h('a', { href: key ? `#/${key}` : '#/', 'aria-label': label,
      'aria-current': active === key ? 'page' : undefined, 'data-category': key,
    }, !menu && key === 'applications' ? 'Applications' : key === 'images' ? 'Media' : label)
    link.addEventListener('click', e => {
      if (e.defaultPrevented || e.button !== 0 || e.ctrlKey || e.metaKey || e.shiftKey || e.altKey) return
      more.open = false
      if (active === key && o.onBrowse) {
        e.preventDefault()
        search.value = ''
        filter()
        if (menu) summary.focus()
      } else o.onBrowse?.(e)
    })
    return link
  }
  more.append(summary, h('div', { class: 'category-menu' }, ...secondary.map(key => tab(key, true))))
  const nav = h('nav', { class: 'categories', 'aria-label': 'Tool categories' },
    tab(), ...primary.map(key => tab(key)), more)

  function row(tool: Item, blurb = tool.blurb) {
    const desc = `tool-desc-${tool.id}`
    return h('li', {}, toolIcon(tool),
      h('a', { class: 'chip', href: `#/${tool.id}`, 'aria-describedby': desc,
        click: (e: Event) => o.onClick?.(tool, e as MouseEvent) }, tool.title),
      icon('out'), h('span', { id: desc, class: 'blurb' }, blurb))
  }
  function filter() {
    const query = search.value.trim()
    title.textContent = query ? 'Search results' : o.pageTitle ?? 'Tool directory'
    count.textContent = ''
    settings.replaceChildren()
    nav.toggleAttribute('data-searching', !!query)
    if (!query && !active) {
      groups.replaceChildren(h('ul', { class: 'tool-items' }, ...picks.map(([id, blurb]) => row(itemById(id)!, blurb))))
      return
    }
    const results = query ? taskResults(query, 'directory') : undefined
    const tools = results?.tools ?? catalog.filter(t => inCategory(t, active!))
    if (results?.proposal) settings.append(results.proposal)
    if (query) {
      count.textContent = tools.length ? `${tools.length} ${tools.length === 1 ? 'tool' : 'tools'} · all categories`
        : 'No matching tools. Try a shorter search.'
    }
    if (query || (active !== 'all' && active !== 'pdf')) {
      groups.replaceChildren(h('ul', { class: 'tool-items' }, ...tools.map(t => row(t))))
      return
    }
    const sections = new Map<string, HTMLUListElement>()
    for (const t of tools) {
      const name = 'category' in t ? categories[t.category] : `PDF / ${t.group}`
      if (!sections.has(name)) sections.set(name, h('ul', { class: 'tool-items' }))
      sections.get(name)!.append(row(t))
    }
    groups.replaceChildren(...Array.from(sections, ([name, list], i) => h('section', { 'aria-labelledby': `tools-${i}` },
      h(o.pageTitle ? 'h2' : 'h3', { id: `tools-${i}`, class: 'group-label' }, name), list)))
  }
  search.addEventListener('input', filter)
  search.addEventListener('keydown', e => {
    if (e.key === 'Enter' && !e.isComposing && search.value.trim()) groups.querySelector<HTMLAnchorElement>('a')?.click()
    const action = settings.querySelector('a')
    if (e.key === 'ArrowDown' && !e.isComposing && action) {
      e.preventDefault()
      action.focus()
    }
  })
  filter()
  const el = h('section', { class: 'tools', 'aria-labelledby': 'tools-title' },
    h('div', { class: 'prompt-index' }, title,
      h('div', { class: 'finder' }, icon('search'), search)), nav, count, settings, groups)
  return { el, dispose: () => events.abort() }
}
