import type { PDFDocumentProxy } from 'pdfjs-dist'
import { h } from '../dom'
import type { InputFile } from '../job/task'
import { userMessage } from '../lib/errors'
import { warmRenderer } from '../lib/render'
import { MAX_MATCHING_PAGES, type PageMatch, searchPages } from '../lib/search-pages'

export function readerButton(label: string, click: () => void, short?: string) {
  const b = h('button', { type: 'button', 'aria-label': short ? label : undefined, title: short ? label : undefined }, short ?? label)
  b.addEventListener('click', click)
  return b
}

export function matchContext(hit: PageMatch) {
  return h('p', { class: 'pdf-excerpt', dir: 'auto' },
    ...hit.excerpt.map((part, i) => i % 2 ? h('mark', {}, part) : part))
}

export function matchCount({ count }: PageMatch) {
  return `${count} ${count === 1 ? 'match' : 'matches'}${count > 3 ? ' · first 3 shown' : ''}`
}

export const searchHint = 'Search ignores case and uses selectable text only. For scans, use Make searchable (English, Hindi or Gujarati OCR) first. Recognition can be wrong.'

export function readerSearch(
  files: InputFile[], signal: AbortSignal, results: (hits: PageMatch[]) => void,
  borrow?: () => Promise<PDFDocumentProxy>,
) {
  void warmRenderer().catch(() => {})
  const input = h('input', {
    type: 'search', 'aria-label': 'Find text', placeholder: 'Find text', enterkeyhint: 'search',
    autocomplete: 'off', autocapitalize: 'none', autocorrect: 'off', spellcheck: 'false',
  })
  const status = h('p', { class: 'pdf-find-status', role: 'status', 'aria-live': 'polite', 'aria-atomic': 'true' })
  const search = readerButton('Search', () => void start())
  const stop = readerButton('Stop search', () => {
    reset()
    status.textContent = 'Search stopped.'
    input.focus()
  })
  stop.hidden = true
  const el = h('div', { class: 'pdf-find' }, h('div', { class: 'pdf-find-row' }, input, search, stop), status)
  let active: AbortController | null = null

  function reset() {
    active?.abort()
    active = null
    status.textContent = ''
    stop.hidden = true
    search.disabled = false
    results([])
  }

  async function start() {
    if (signal.aborted || active) return
    reset()
    const ac = active = new AbortController()
    stop.hidden = false
    if (document.activeElement === search) stop.focus({ preventScroll: true })
    search.disabled = true
    status.textContent = 'Searching…'
    try {
      const { matches, skipped, empty, limited } = await searchPages(files, input.value, ac.signal, (page, total) => {
        if (page === 1 || page % 10 === 0 || page === total) status.textContent = `Searching page ${page} of ${total}…`
      }, borrow)
      if (ac.signal.aborted) return
      const n = matches.length
      const summary = [limited ? `Showing the first ${MAX_MATCHING_PAGES} matching pages. Try a more specific phrase.`
        : n ? `${n} matching ${n === 1 ? 'page' : 'pages'}.` : 'No matches found.']
      if (skipped) summary.push(`${skipped} ${skipped === 1 ? 'page was' : 'pages were'} too large or could not be read.`)
      if (empty) summary.push(`${empty} ${empty === 1 ? 'page had' : 'pages had'} no selectable text. Try Make searchable (OCR) first.`)
      status.textContent = summary.join(' ')
      results(matches)
    } catch (e) {
      if (!ac.signal.aborted) status.textContent = userMessage(e)
    } finally {
      if (active === ac) {
        active = null
        search.disabled = false
        if (document.activeElement === stop) search.focus({ preventScroll: true })
        stop.hidden = true
      }
    }
  }
  input.addEventListener('input', reset)
  input.addEventListener('keydown', e => {
    if (e.key === 'Enter' && !e.isComposing) { e.preventDefault(); if (!e.repeat) void start() }
  })
  signal.addEventListener('abort', () => { active?.abort(); input.value = '' }, { once: true })
  return { el, input, busy: () => active !== null }
}
