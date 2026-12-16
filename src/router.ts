import { toolMeta } from './tools/registry'
import { categories, type Category, utilities, type Utility } from './tools/catalog'
import type { ToolId } from './tools/types'
export type Route = { name: 'home' } | { name: 'about' } | { name: 'offline' } |
  { name: 'category'; key: Category } | { name: 'utility'; meta: Utility } |
  { name: 'tool'; id: ToolId } | { name: 'notfound' }
// Routes carry only the tool id. Nothing document-derived ever goes in the URL.
export function parseRoute(hash: string): Route {
  // Case and a trailing slash do not matter: #/Merge and #/merge/ are the Merge page.
  const path = (hash.replace(/^#\/?/, '').split(/[?#]/)[0] ?? '').replace(/\/+$/, '').toLowerCase()
  if (path === '') return { name: 'home' }
  if (path === 'about') return { name: 'about' }
  if (path === 'offline') return { name: 'offline' }
  if (Object.hasOwn(categories, path)) return { name: 'category', key: path as Category }
  const utility = utilities.find(t => t.id === path)
  if (utility) return { name: 'utility', meta: utility }
  const m = toolMeta(path)
  return m ? { name: 'tool', id: m.id } : { name: 'notfound' }
}
export function onRoute(cb: (r: Route) => void, allowTraversal: (r: Route) => boolean) {
  // New fragment links have no state. A visited entry has only a position,
  // so Back and Forward can be undone without duplicating history or storing
  // any part of a draft. Same-route workspace handoffs fire a synthetic event.
  const position = (): number | undefined => history.state?.toolsPosition
  let current = position() ?? 0
  let returning = false
  const mark = () => history.replaceState({ toolsPosition: current }, '')
  mark()
  addEventListener('hashchange', () => {
    const route = parseRoute(location.hash)
    const next = position()
    if (returning && next === current) { returning = false; return }
    if (next === undefined) {
      current++
      mark()
    } else if (next !== current) {
      if (!allowTraversal(route)) {
        returning = true
        history.go(current - next)
        return
      }
      current = next
    }
    returning = false
    cb(route)
  })
  cb(parseRoute(location.hash))
}
