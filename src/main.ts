import '@fontsource/ibm-plex-mono/400.css'
import '@fontsource/ibm-plex-mono/500.css'
import '@fontsource/ibm-plex-mono/700.css'
import '@fontsource-variable/source-serif-4/opsz.css'
import './styles.css'
import { h } from './dom'
import { translate } from './i18n/translate'
import { initTheme } from './theme'
import { isDirty, LEAVE_MESSAGE } from './lib/dirty'
import { clearPending } from './lib/handoff'
import { onRoute, parseRoute, type Route } from './router'
import { mountShell } from './shell'
import { homeView } from './views/home'
import { aboutView } from './views/about'
import { toolPage } from './views/tool-page'
import { toolMeta } from './tools/registry'
import { toolList } from './ui/tool-list'
import { openToolsShortcut, rememberTool } from './ui/tool-palette'
import { categories } from './tools/catalog'
import { utilityPage } from './views/utility-page'
import { offlineControl } from './ui/offline'
import { hasWorkspace, mountWorkspace } from './ui/workspace'

initTheme()
const { main, placeLauncher } = mountShell(document.getElementById('app')!)
mountWorkspace()
document.addEventListener('keydown', openToolsShortcut)
// The skip link must only move focus: a '#main' hash would be parsed as a route
// and replace (and dispose) the current page.
document.querySelector<HTMLAnchorElement>('.skip-link')?.addEventListener('click', e => { e.preventDefault(); main.focus() })
function confirmLeave(destination?: Route, sizeAction = false) {
  if (!isDirty(false, destination)) return true
  const message = sizeAction
    ? 'Open with these settings? Compatible inputs will follow. Other unsaved changes and results will be cleared.'
    : hasWorkspace() ? 'Leave this tool? Only files kept in the workspace will remain.' : LEAVE_MESSAGE
  return window.confirm(translate(message))
}
// Ask before link handlers fill the handoff slot or dismiss the palette.
document.addEventListener('click', e => {
  if (e.defaultPrevented || e.button !== 0 || e.ctrlKey || e.metaKey || e.shiftKey || e.altKey) return
  const a = (e.target as Element | null)?.closest?.('a')
  const href = a?.getAttribute('href') ?? ''
  if (!a || a.target === '_blank' || !href.startsWith('#/') || href === location.hash || a.dataset.handoff) return
  if (!confirmLeave(parseRoute(href), !!a.dataset.sizeAction)) e.preventDefault()
}, true)
window.addEventListener('beforeunload', e => {
  if (!isDirty() && !hasWorkspace()) return
  e.preventDefault()
  e.returnValue = '' // the browser shows its own wording; nothing about the files is included
})
let dispose: ((next: Route) => void) | null = null
const SUFFIX = 'Estudely Tools'

onRoute(route => {
  document.querySelector<HTMLDialogElement>('.commands[open]')?.close()
  dispose?.(route); dispose = null
  main.replaceChildren()
  switch (route.name) {
    case 'home': dispose = homeView(main); document.title = `${SUFFIX} — Free tools that run on your device`; break
    case 'category': dispose = homeView(main, route.key); document.title = `${categories[route.key]} — ${SUFFIX}`; break
    case 'offline': {
      const offline = offlineControl()
      main.append(h('h1', { tabindex: '-1' }, 'Offline tools'),
        h('p', {}, 'Choose the collections and recognition languages you need, or save the full app. Only app files are saved.'),
        offline.el, h('p', {}, h('a', { href: '#/all' }, 'Browse all tools')))
      dispose = offline.dispose
      document.title = `Offline tools — ${SUFFIX}`
      break
    }
    case 'utility':
      dispose = utilityPage(main, route.meta)
      rememberTool(route.meta.id)
      document.title = `${route.meta.title} — ${SUFFIX}`
      break
    case 'about': dispose = aboutView(main); document.title = `About & privacy — ${SUFFIX}`; break
    case 'tool': {
      const meta = toolMeta(route.id)!
      dispose = toolPage(main, meta)
      rememberTool(meta.id)
      document.title = `${meta.title} — ${SUFFIX}`
      break
    }
    default: {
      const directory = toolList({ category: 'all' })
      main.append(h('h1', { tabindex: '-1' }, 'No such tool.'), h('p', {}, 'Here is everything this site can do.'), directory.el)
      dispose = directory.dispose
      document.title = `Not found — ${SUFFIX}`
    }
  }
  // All destination views claim their intake synchronously, before lazy
  // loading. An intervening About, Offline or unknown route must drop it too.
  clearPending()
  placeLauncher()
  // The category heading follows the shared file bar. Keep the picker first in the Tab order.
  if (route.name === 'category') main.focus()
  else main.querySelector<HTMLElement>('h1')?.focus()
  window.scrollTo(0, 0)
}, route => {
  // Browsing categories can keep a Home draft. Traversing history to a
  // tool, unlike clicking its link, must never replay a file handoff.
  return confirmLeave(route.name === 'home' || route.name === 'category' ? route : undefined)
})
