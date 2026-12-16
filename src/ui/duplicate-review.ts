import type { PDFDocumentProxy } from 'pdfjs-dist'
import { h } from '../dom'
import { reviewCanvas } from '../lib/page-match-render'
import './duplicate-review.css'

export interface DuplicateMatch { earlier: number; later: number; exact: boolean } // one-based

export function duplicateReview(doc: PDFDocumentProxy, matches: DuplicateMatch[], limit: number, signal: AbortSignal) {
  const heading = h('p', { role: 'status', 'aria-live': 'polite' })
  const pair = h('div', { class: 'duplicate-pair' })
  const viewport = h('div', { class: 'duplicate-view', role: 'group', 'aria-label': 'Page previews' }, pair)
  const enlarge = h('button', { type: 'button', 'aria-pressed': 'false' }, 'Enlarge previews')
  const allExact = h('button', { type: 'button', hidden: !matches.some(m => m.exact) }, 'Select exact matches')
  const clear = h('button', { type: 'button' }, 'Clear selection')
  const count = h('p', { role: 'status', 'aria-live': 'polite' })
  const list = h('div', { class: 'duplicate-list', role: 'group', 'aria-label': 'Pages to remove' })
  let request: AbortController | undefined

  function release() {
    request?.abort()
    for (const canvas of pair.querySelectorAll('canvas')) canvas.width = canvas.height = 0
    pair.replaceChildren()
  }
  signal.addEventListener('abort', release, { once: true })

  // Only the current pair has live canvases. A superseded render may still
  // finish, but it cannot join a later pair or overwrite its status.
  async function show(match: DuplicateMatch) {
    if (signal.aborted) return
    release()
    const ac = request = new AbortController()
    for (const item of choices) item.button.setAttribute('aria-pressed', String(item.match === match))
    const label = `Pages ${match.earlier} and ${match.later}`
    heading.textContent = `${label} · Preparing previews…`
    try {
      for (const page of [match.earlier, match.later]) {
        const canvas = await reviewCanvas(doc, page, limit, ac.signal)
        if (ac.signal.aborted) { canvas.width = canvas.height = 0; return }
        pair.append(h('figure', {}, canvas, h('figcaption', {}, `Page ${page}`)))
      }
      heading.textContent = `${label} · ${match.exact ? 'Exact rendered match' : 'Possible near duplicate'}`
    } catch {
      if (ac.signal.aborted) return
      release()
      heading.textContent = `${label} · Previews unavailable. Check the original before removing this page.`
    }
  }

  const choices = matches.map(match => {
    const input = h('input', { type: 'checkbox' })
    const button = h('button', { type: 'button' }, `Review pages ${match.earlier} and ${match.later}`)
    button.addEventListener('click', () => void show(match))
    input.addEventListener('change', () => {
      updateCount()
      if (button.getAttribute('aria-pressed') !== 'true') void show(match)
    })
    list.append(h('div', { class: 'duplicate-option' }, button,
      h('span', {}, match.exact ? 'Exact rendered match' : 'Possible near duplicate'),
      h('label', { class: 'choice' }, input, h('span', {}, `Remove page ${match.later}`))))
    return { match, button, input }
  })
  const removed = () => choices.filter(c => c.input.checked).map(c => c.match.later - 1).sort((a, b) => a - b)
  function updateCount() {
    const n = removed().length
    count.textContent = `Selected for removal: ${n}. Pages to keep: ${doc.numPages - n}.`
    clear.disabled = !n
  }
  allExact.addEventListener('click', () => {
    for (const c of choices) if (c.match.exact) c.input.checked = true
    updateCount()
  })
  clear.addEventListener('click', () => {
    for (const c of choices) c.input.checked = false
    updateCount()
  })
  enlarge.addEventListener('click', () => {
    const large = viewport.classList.toggle('enlarged')
    enlarge.setAttribute('aria-pressed', String(large))
    if (large) viewport.tabIndex = 0
    else viewport.removeAttribute('tabindex')
  })
  updateCount()
  void show(matches[0]!)
  return {
    el: h('div', { class: 'duplicate-review' },
      h('p', {}, 'Review the pairs, tick the later pages to remove, then press Run. Unchecked pages stay in their original order.'),
      h('div', { class: 'duplicate-actions' }, heading, enlarge),
      viewport, list, h('div', { class: 'duplicate-actions' }, allExact, clear, count)),
    removed,
  }
}
