import { h } from '../dom'
import { isDirty } from '../lib/dirty'
import { selectedForOffer, setPending, type SizeOffer } from '../lib/handoff'
import { filesOfKind } from '../lib/suggest'
import { parseRoute } from '../router'
import { accepts, itemById, searchTools } from '../tools/catalog'
import { searchTask } from '../tools/search'
import { applySizeRequest } from './size-request'
import './task-search.css'

function currentTool() {
  const route = parseRoute(location.hash)
  return route.name === 'utility' ? route.meta.id : route.name === 'tool' ? route.id : undefined
}

function offerRow(offer: SizeOffer, place: string) {
  const tool = itemById(offer.id)!
  const { minKB, maxKB, strictMax } = offer.settings
  const label = (s: string) => h('span', { 'data-i18n': '' }, s)
  const limit = minKB !== undefined
    ? h('div', {}, `${minKB}–${maxKB} KB · `, label('Both limits included'))
    : h('div', {}, label(strictMax ? 'Less than' : 'At most'), ` ${maxKB} KB · `, label('No minimum'))
  const details = h('div', { id: `${place}-settings` }, h('strong', { 'data-i18n': '' }, tool.title),
    limit, h('span', { class: 'hint' }, '1 KB = 1,024 bytes.'))
  const action = h('a', { href: `#/${tool.id}`, class: 'chip chip-go', 'data-size-action': 'true',
    'aria-describedby': details.id }, 'Use these settings')
  action.addEventListener('click', e => {
    if (e.defaultPrevented || e.button || e.ctrlKey || e.metaKey || e.shiftKey || e.altKey) return
    if (currentTool() === tool.id) {
      e.preventDefault()
      action.closest('dialog')?.close()
      if (applySizeRequest(offer.settings) || isDirty()) return
      // An empty PDF frame may not have built its form yet. No hashchange
      // fires for the same route, so mount the reviewed settings explicitly.
      setPending([], undefined, offer)
      window.dispatchEvent(new HashChangeEvent('hashchange'))
      return
    }
    // Keep compatible originals in order, but never guess which of several
    // pictures belongs in a single-image tool.
    const files = filesOfKind(selectedForOffer(), 'input' in tool ? 'images' : 'mixed')
    setPending('input' in tool && !accepts(tool, files) ? [] : files, undefined, offer)
  })
  return h('div', { class: 'size-offer' }, details, action)
}

export function taskResults(query: string, place: 'directory' | 'palette') {
  const task = searchTask(query)
  const tools = searchTools(task)
  const { offer } = task
  let proposal: HTMLElement | undefined
  if (offer) {
    const busy = currentTool() === offer.id && (document.querySelector('main .options[inert]') ||
      (isDirty() && !document.querySelector('main .size-controls')))
    proposal = busy ? h('p', { class: 'hint' }, 'Finish the current job before changing settings.') : offerRow(offer, place)
  } else if (!tools.length && /\d\s*(?:[km]i?b|bytes?)\b/.test(task.raw)) {
    proposal = h('p', { class: 'hint' }, 'Try one limit in whole KB, or a KB range for a photo or signature.')
  }
  return { tools, proposal }
}
