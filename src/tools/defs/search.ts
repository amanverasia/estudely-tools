import { h } from '../../dom'
import { abortable } from '../../lib/abortable'
import { MissingResourceError, userMessage, ValidationError } from '../../lib/errors'
import { openPdf, renderThumbnail } from '../../lib/render'
import type { PageMatch } from '../../lib/search-pages'
import { matchContext, matchCount, readerButton as button, readerSearch, searchHint } from '../../ui/reader-search'
import type { ToolDef } from '../types'
import './search.css'

const WINDOW_SIZE = 20
type ResultPage = Pick<PageMatch, 'source' | 'page'>

const def: ToolDef<ResultPage[]> = {
  form({ files, signal }) {
    let hits: PageMatch[] = []
    const selected = new Set<PageMatch>()
    let start = 0
    let closePreview: (() => void) | undefined
    const list = h('div')
    const count = h('span', { role: 'status', 'aria-live': 'polite' })
    const all = button('Select all', () => select(true))
    const none = button('Select none', () => select(false))
    const back = button('Previous results', () => show(start - WINDOW_SIZE))
    const more = button('Next results', () => show(start + WINDOW_SIZE))
    const range = h('span', { 'aria-live': 'polite' })
    const paging = h('div', { class: 'pdf-search-actions' }, back, range, more)
    const section = h('section', { hidden: true },
      h('h2', {}, 'Matching pages'),
      h('p', {}, 'The selected pages go into one PDF in file order, once per page even if the text appears several times.'),
      h('div', { class: 'pdf-search-actions' }, all, none, count), paging, list)
    const find = readerSearch(files, signal, pages => {
      hits = pages
      selected.clear()
      for (const hit of pages) selected.add(hit)
      section.hidden = !pages.length
      show(0)
    })
    const el = h('div', { class: 'pdf-search' }, find.el, h('p', { class: 'hint' }, searchHint), section)

    function syncCount() {
      count.textContent = `${selected.size} of ${hits.length} selected`
    }

    function select(checked: boolean) {
      selected.clear()
      if (checked) for (const hit of hits) selected.add(hit)
      for (const box of list.querySelectorAll<HTMLInputElement>('input[type="checkbox"]')) box.checked = checked
      syncCount()
    }

    // Only one on-demand preview, even across result windows or a new query.
    async function preview(hit: PageMatch, toggle: HTMLButtonElement, host: HTMLElement, label: string) {
      const open = toggle.getAttribute('aria-expanded') === 'true'
      closePreview?.()
      if (open || signal.aborted) return
      const ac = new AbortController()
      let url = ''
      closePreview = () => {
        ac.abort()
        if (url) URL.revokeObjectURL(url)
        host.replaceChildren()
        toggle.setAttribute('aria-expanded', 'false')
        toggle.setAttribute('aria-label', `Preview ${label}`)
        toggle.textContent = 'Preview'
        closePreview = undefined
      }
      toggle.setAttribute('aria-expanded', 'true')
      toggle.setAttribute('aria-label', `Hide preview of ${label}`)
      toggle.textContent = 'Hide preview'
      host.textContent = 'Preparing preview…'
      try {
        const doc = await openPdf(files[hit.source]!.bytes, undefined, ac.signal)
        try {
          const blob = await abortable(renderThumbnail(doc, hit.page, 520, ac.signal), ac.signal)
          if (ac.signal.aborted) return
          url = URL.createObjectURL(blob)
          const image = h('img', { src: url, alt: `Preview of ${label}` })
          image.addEventListener('error', () => { if (!ac.signal.aborted) host.textContent = 'Preview unavailable.' })
          host.replaceChildren(image)
        } finally {
          await doc.loadingTask.destroy().catch(() => {})
        }
      } catch (e) {
        if (!ac.signal.aborted) host.textContent = e instanceof MissingResourceError ? userMessage(e) : 'Preview unavailable. You can still select this page.'
      }
    }

    function row(hit: PageMatch) {
      const label = `page ${hit.page + 1} of document ${hit.source + 1}`
      const box = h('input', { type: 'checkbox', 'aria-label': `Select ${label}`, checked: selected.has(hit) })
      box.addEventListener('change', () => {
        if (box.checked) selected.add(hit)
        else selected.delete(hit)
        syncCount()
      })
      // The tool frame owns a submit button. Enter here selects the page.
      box.addEventListener('keydown', e => {
        if (e.key === 'Enter') { e.preventDefault(); if (!e.repeat) box.click() }
      })
      const host = h('div', { class: 'pdf-search-preview', 'aria-live': 'polite' })
      const toggle = button(`Preview ${label}`, () => void preview(hit, toggle, host, label), 'Preview')
      toggle.setAttribute('aria-expanded', 'false')
      return h('li', {},
        h('div', { class: 'pdf-search-actions' },
          h('label', { class: 'choice' }, box, `Page ${hit.page + 1}`), h('span', {}, matchCount(hit)), toggle),
        matchContext(hit), host)
    }

    function show(offset: number) {
      closePreview?.()
      start = offset
      const visible = hits.slice(start, start + WINDOW_SIZE)
      list.replaceChildren()
      let source = -1
      let group: HTMLUListElement | undefined
      for (const hit of visible) {
        if (source !== hit.source || !group) {
          source = hit.source
          group = h('ul')
          list.append(h('h3', {}, `Document ${source + 1} · `, h('bdi', {}, files[source]!.name)), group)
        }
        group.append(row(hit))
      }
      syncCount()
      paging.hidden = hits.length <= WINDOW_SIZE
      range.textContent = `${start + 1}–${start + visible.length} of ${hits.length}`
      const focused = document.activeElement
      back.disabled = start === 0
      more.disabled = start + visible.length >= hits.length
      if (!paging.hidden && ((focused === back && back.disabled) || (focused === more && more.disabled))) {
        list.querySelector('input')?.focus()
      }
    }

    signal.addEventListener('abort', () => {
      closePreview?.()
      selected.clear()
      hits = []
      list.replaceChildren()
    }, { once: true })
    return {
      el,
      read() {
        if (find.busy()) throw new ValidationError('Wait for the search to finish.')
        if (!hits.length) throw new ValidationError('Search for text to find matching pages first.')
        if (!selected.size) throw new ValidationError('Select at least one matching page.')
        return hits.filter(hit => selected.has(hit)).map(({ source, page }) => ({ source, page }))
      },
    }
  },
  async run({ files, ops, signal, progress }, pages) {
    // Send only the selected sources, without any query or extracted text.
    const sources = [...new Set(pages.map(p => p.source))]
    const remap = new Map(sources.map((source, i) => [source, i]))
    const items = pages.map(({ source, page }) => ({ source: remap.get(source)!, page }))
    progress(0, 0, 'Copying matching pages…')
    const bytes = await ops.run('organisePages', [sources.map(i => files[i]!.bytes), { items }], signal)
    return [{ name: 'matching-pages.pdf', type: 'application/pdf', bytes }]
  },
}
export default def
