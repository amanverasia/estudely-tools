import { h } from '../dom'
import type { InputFile } from '../job/task'
import { withBatchRenderer } from '../lib/batch-render'
import { openPdf, renderThumbnail } from '../lib/render'
import { dragReorder } from './drag-reorder'

type Card = {
  i: number
  li: HTMLLIElement
  thumb: HTMLElement
  controls?: { earlier: HTMLButtonElement; later: HTMLButtonElement }
}

// Display-only page picker/orderer. Operations always run on the original
// bytes. Every page gets a cell at once, but a thumbnail is rendered only when
// its cell nears the viewport (IntersectionObserver), one at a time, so a
// 500-page file does not render 500 canvases up front. URLs are freed on
// abort/destroy.
export function pageGrid(file: InputFile, o: { mode: 'select' | 'order'; signal: AbortSignal; bounded?: boolean; onChange?(): void }) {
  const el = h('div', { class: 'page-grid-wrap' })
  const ul = h('ul', { class: 'page-grid' })
  if (o.bounded) ul.classList.add('batch-thumbnails')
  const urls = new Map<number, string>()
  let items: Card[] = []
  let byPage: Card[] = [] // by original page index; `items` is reordered by moves
  let active: Card | undefined
  let onStop: (() => void) | null = null
  const work = new AbortController()
  const selectedSet = new Set<number>()

  const stopped = () => work.signal.aborted
  function release(i: number) {
    byPage[i]?.thumb.querySelector('img')?.removeAttribute('src')
    byPage[i]?.thumb.replaceChildren()
    const url = urls.get(i)
    if (url) URL.revokeObjectURL(url)
    urls.delete(i)
  }
  function destroy() {
    o.signal.removeEventListener('abort', destroy)
    work.abort()
    onStop?.()
    for (const i of urls.keys()) release(i)
  }
  if (o.signal.aborted) destroy()
  else o.signal.addEventListener('abort', destroy, { once: true })

  function setSel(it: { i: number; li: HTMLElement }, on: boolean) {
    if (on) selectedSet.add(it.i); else selectedSet.delete(it.i)
    it.li.setAttribute('aria-selected', String(on))
  }
  // Called after a person changes the selection (not when setSelected() does).
  const changed = () => { count.textContent = selectedSet.size ? `${selectedSet.size} of ${items.length} pages selected` : ''; o.onChange?.() }
  const count = h('p', { class: 'hint', 'aria-live': 'polite' })

  function move(from: number, to: number, button?: HTMLButtonElement) {
    const card = items[from]
    if (!card || !items[to] || from === to) return
    const focus = button ?? (ul.contains(document.activeElement) ? document.activeElement as HTMLButtonElement : null)
    const first = items[0]!, last = items[items.length - 1]!
    // As in the file list, the destination is the target's slot before removal.
    items.splice(from, 1)
    items.splice(to, 0, card)
    ul.insertBefore(card.li, items[to + 1]?.li ?? null)
    const newFirst = items[0]!, newLast = items[items.length - 1]!
    if (first !== newFirst) {
      first.controls!.earlier.disabled = false
      newFirst.controls!.earlier.disabled = true
    }
    if (last !== newLast) {
      last.controls!.later.disabled = false
      newLast.controls!.later.disabled = true
    }
    // Moving a focused node detaches it. At a boundary use its enabled partner.
    if (focus?.disabled) focus.parentElement?.querySelector<HTMLButtonElement>('button:enabled')?.focus()
    else focus?.focus()
  }

  function setTab(card: Card, tab: number) {
    if (card.controls) {
      card.controls.earlier.tabIndex = tab
      card.controls.later.tabIndex = tab
    } else card.li.tabIndex = tab
  }

  function build(count: number) {
    items = Array.from({ length: count }, (_, i) => {
      // The thumbnail box has its final size from the start, so a preview arriving
      // later never shifts the Move buttons under the pointer.
      const thumb = h('span', { class: 'thumb' })
      const li = h('li', { 'data-page': i }, thumb, h('span', { class: 'cap' }, `Page ${i + 1}`))
      const it: Card = { i, li, thumb }
      if (o.mode === 'select') {
        li.setAttribute('role', 'option'); li.setAttribute('aria-selected', 'false')
        li.setAttribute('aria-label', `Page ${i + 1}`)
        li.addEventListener('click', () => { setSel(it, !selectedSet.has(i)); changed() })
        li.addEventListener('keydown', e => { if (e.key === ' ' || e.key === 'Enter') { e.preventDefault(); setSel(it, !selectedSet.has(i)); changed() } })
      } else {
        const mk = (act: string, text: string, by: -1 | 1) => {
          const b = h('button', { type: 'button', 'data-act': act, 'aria-label': `${text}: page ${i + 1}`, disabled: i + by < 0 || i + by >= count }, text)
          b.addEventListener('click', () => {
            const from = items.indexOf(it)
            move(from, from + by, b)
          })
          return b
        }
        it.controls = { earlier: mk('earlier', 'Move earlier', -1), later: mk('later', 'Move later', 1) }
        li.append(h('span', { class: 'controls' }, it.controls.earlier, it.controls.later))
        li.draggable = true
      }
      setTab(it, i === 0 ? 0 : -1)
      return it
    })
    byPage = items.slice()
    ul.append(...items.map(x => x.li))
    active = items[0]
  }

  // Only the active card is in the tab order; arrow keys, Home and End
  // navigate the list without changing the selection.
  const cardAt = (li: Element | null) => li ? byPage[Number(li.getAttribute('data-page'))] : undefined
  ul.addEventListener('focusin', e => {
    const card = cardAt((e.target as Element).closest('li'))
    if (!card || card === active) return
    if (active) setTab(active, -1)
    setTab(card, 0)
    active = card
  })
  ul.addEventListener('keydown', e => {
    const li = (e.target as Element).closest('li')
    if (!li) return
    const to = e.key === 'ArrowRight' || e.key === 'ArrowDown' ? li.nextElementSibling
      : e.key === 'ArrowLeft' || e.key === 'ArrowUp' ? li.previousElementSibling
      : e.key === 'Home' ? ul.firstElementChild : e.key === 'End' ? ul.lastElementChild : undefined
    if (to === undefined) return
    e.preventDefault()
    const card = cardAt(to)
    if (!card) return
    if (!card.controls) card.li.focus()
    else (card.controls.earlier.disabled ? card.controls.later : card.controls.earlier).focus()
  })
  if (o.mode === 'select') {
    ul.setAttribute('role', 'listbox'); ul.setAttribute('aria-multiselectable', 'true'); ul.setAttribute('aria-label', 'Page thumbnails')
    const all = h('button', { type: 'button' }, 'Select all')
    const none = h('button', { type: 'button' }, 'Select none')
    all.addEventListener('click', () => { items.forEach(it => setSel(it, true)); changed() })
    none.addEventListener('click', () => { items.forEach(it => setSel(it, false)); changed() })
    el.append(h('div', { class: 'select-row' }, all, none), count)
  } else {
    ul.setAttribute('aria-label', 'Page order')
    const position = (page: string) => items.indexOf(byPage[Number(page)]!)
    dragReorder(ul, 'page', (from, to) => move(position(from), position(to)))
  }
  el.append(ul)

  // Renders visible-ish cells in page order, one at a time. A cell that scrolls
  // away before its turn is dropped from the queue (and re-queued if it returns).
  function renderLazily(doc: Awaited<ReturnType<typeof openPdf>>): Promise<void> {
    return new Promise<void>(resolve => {
      const queued = new Set<number>()
      const done = new Set<number>()
      let busy = false
      let io: IntersectionObserver | null = null
      const finish = () => { io?.disconnect(); resolve() }
      async function pump() {
        if (busy) return
        busy = true
        try {
          while (!stopped() && (!o.bounded || done.size < 24)) {
            const next = Math.min(...queued)
            if (!Number.isFinite(next)) break
            const it = byPage[next]!
            try {
              const blob = await renderThumbnail(doc, next, 120, work.signal, o.bounded ? 512 : undefined)
              if (stopped()) break
              if (!queued.has(next)) continue
              const url = URL.createObjectURL(blob)
              urls.set(next, url)
              it.thumb.append(h('img', { src: url, alt: `Page ${next + 1}`, draggable: o.mode === 'order' ? 'false' : undefined }))
            } catch {
              if (stopped()) break
              if (!queued.has(next)) continue
              it.thumb.append(h('span', { class: 'nothumb' }, 'No preview')) // the page can still be chosen
            }
            queued.delete(next)
            done.add(next)
            if (!o.bounded) io?.unobserve(it.li)
            if (done.size === items.length) break
          }
        } finally { busy = false }
        if (stopped() || done.size === items.length || !io) finish()
      }
      // Let the active canvas finish its finally block before another job
      // can open the document, even if Cancel arrived inside toBlob().
      onStop = () => { io?.disconnect(); if (!busy) finish() }
      if (typeof IntersectionObserver === 'undefined') {
        items.forEach(it => {
          if (!o.bounded || it.i < 24) queued.add(it.i)
          else it.thumb.append(h('span', { class: 'nothumb' }, 'No preview'))
        })
        void pump()
        return
      }
      io = new IntersectionObserver(entries => {
        for (const e of entries) {
          const i = Number((e.target as HTMLElement).dataset.page)
          if (o.bounded && !e.isIntersecting && done.delete(i)) release(i)
          if (done.has(i)) continue
          if (e.isIntersecting) queued.add(i); else queued.delete(i)
        }
        void pump()
      }, o.bounded ? { root: ul } : { rootMargin: '600px 0px' })
      items.forEach(it => io!.observe(it.li))
    })
  }

  async function load() {
    let doc: Awaited<ReturnType<typeof openPdf>> | null = null
    try {
      try { doc = await openPdf(file.bytes, undefined, work.signal) } catch { /* previews unavailable; selection still works */ }
      if (stopped()) return
      if (!items.length) {
        if (!doc?.numPages) { el.append(h('p', { class: 'notice' }, 'Page previews are not available for this file.')); return }
        build(doc.numPages)
      }
      if (!doc) return
      await renderLazily(doc)
    } finally {
      try { await doc?.loadingTask.destroy() } catch { /* already closed */ }
    }
  }
  // Selection and order must work synchronously even if previews are queued.
  if (file.pageCount) build(file.pageCount)
  void (o.bounded ? withBatchRenderer(work.signal, load) : load()).catch(() => {})

  return {
    el,
    selected: () => [...selectedSet].sort((a, b) => a - b),
    /** Sets the selection from outside (the typed list); does not call onChange. */
    setSelected(indices: number[]) { const want = new Set(indices); items.forEach(it => setSel(it, want.has(it.i))); count.textContent = want.size ? `${want.size} of ${items.length} pages selected` : '' },
    order: () => items.map(x => x.i),
    destroy,
  }
}
