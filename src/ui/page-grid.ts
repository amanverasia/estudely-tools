import { h } from '../dom'
import type { InputFile } from '../job/task'
import { withBatchRenderer } from '../lib/batch-render'
import { openPdf, renderThumbnail } from '../lib/render'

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
  let items: { i: number; li: HTMLElement; thumb: HTMLElement }[] = []
  let byPage: typeof items = [] // by original page index; `items` is reordered by moves
  let onStop: (() => void) | null = null
  const work = new AbortController()
  const selectedSet = new Set<number>()
  let dragging: { i: number; li: HTMLElement; thumb: HTMLElement } | null = null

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

  function build(count: number) {
    items = Array.from({ length: count }, (_, i) => {
      // The thumbnail box has its final size from the start, so a preview arriving
      // later never shifts the Move buttons under the pointer.
      const thumb = h('span', { class: 'thumb' })
      const li = h('li', { 'data-page': i }, thumb, h('span', { class: 'cap' }, `Page ${i + 1}`))
      const it = { i, li, thumb }
      if (o.mode === 'select') {
        li.setAttribute('role', 'option'); li.tabIndex = i === 0 ? 0 : -1; li.setAttribute('aria-selected', 'false')
        li.setAttribute('aria-label', `Page ${i + 1}`)
        li.addEventListener('click', () => { setSel(it, !selectedSet.has(i)); changed() })
        li.addEventListener('keydown', e => { if (e.key === ' ' || e.key === 'Enter') { e.preventDefault(); setSel(it, !selectedSet.has(i)); changed() } })
      } else {
        const move = (by: -1 | 1, act: string) => {
          const at = items.indexOf(it), to = at + by
          if (to < 0 || to >= items.length) return
          items.splice(at, 1); items.splice(to, 0, it)
          ul.append(...items.map(x => x.li))
          refreshOrder()
          // A button that just became disabled (first or last place) hands focus to its partner.
          const btn = li.querySelector<HTMLButtonElement>(`button[data-act="${act}"]`)
          const other = li.querySelector<HTMLButtonElement>(`button[data-act="${act === 'earlier' ? 'later' : 'earlier'}"]`)
          ;(btn?.disabled ? other : btn)?.focus()
        }
        const mk = (act: string, text: string, by: -1 | 1) => {
          const b = h('button', { type: 'button', 'data-act': act, 'aria-label': `${text}: page ${i + 1}` }, text)
          b.addEventListener('click', () => move(by, act))
          return b
        }
        li.append(h('span', { class: 'controls' }, mk('earlier', 'Move earlier', -1), mk('later', 'Move later', 1)))
        li.draggable = true
        li.addEventListener('dragstart', e => { e.dataTransfer?.setData('text/plain', String(i)) ; dragging = it })
        li.addEventListener('dragend', () => { dragging = null }) // Escape / drop elsewhere must not leave a live drag
        li.addEventListener('dragover', e => { if (dragging) e.preventDefault() })
        li.addEventListener('drop', e => {
          e.preventDefault()
          if (!dragging || dragging === it) return
          // Same rule as the file list (Task.move): the dragged card takes the target's slot.
          // The target index must be read before the removal shifts it.
          const to = items.indexOf(it)
          items.splice(items.indexOf(dragging), 1)
          items.splice(to, 0, dragging)
          dragging = null
          ul.append(...items.map(x => x.li))
          refreshOrder()
        })
      }
      return it
    })
    byPage = items.slice()
    ul.append(...items.map(x => x.li))
    if (o.mode === 'order') refreshOrder()
    else active = items[0]?.li ?? null
  }

  // Only the active card is in the tab order; arrow keys, Home and End
  // navigate the list without changing the selection.
  // Move earlier is off on the first card and Move later on the last.
  let active: HTMLElement | null = null
  const buttons = (li: HTMLElement) => [...li.querySelectorAll<HTMLButtonElement>('button')]
  function refreshOrder() {
    const first = items[0], last = items[items.length - 1]
    if (!active || !items.some(x => x.li === active)) active = first?.li ?? null
    for (const it of items) {
      const [earlier, later] = buttons(it.li)
      if (!earlier || !later) continue
      earlier.disabled = it === first
      later.disabled = it === last
      const tab = it.li === active ? '0' : '-1'
      earlier.tabIndex = Number(tab); later.tabIndex = Number(tab)
    }
  }
  function focusCard(to: number) {
    const it = items[Math.max(0, Math.min(items.length - 1, to))]
    if (!it) return
    if (o.mode === 'select') { it.li.focus(); return }
    active = it.li
    refreshOrder()
    const [earlier, later] = buttons(it.li)
    ;(earlier && !earlier.disabled ? earlier : later)?.focus()
  }
  ul.addEventListener('focusin', e => {
    const li = (e.target as Element).closest('li')
    if (!li || li === active) return
    if (o.mode === 'select') {
      if (active) active.tabIndex = -1
      li.tabIndex = 0
    }
    active = li
    if (o.mode === 'order') refreshOrder()
  })
  ul.addEventListener('keydown', e => {
    const li = (e.target as Element).closest('li')
    if (!li) return
    const at = items.findIndex(x => x.li === li)
    const to = e.key === 'ArrowRight' || e.key === 'ArrowDown' ? at + 1 : e.key === 'ArrowLeft' || e.key === 'ArrowUp' ? at - 1 : e.key === 'Home' ? 0 : e.key === 'End' ? items.length - 1 : -2
    if (to === -2) return
    e.preventDefault(); focusCard(to)
  })
  if (o.mode === 'select') {
    ul.setAttribute('role', 'listbox'); ul.setAttribute('aria-multiselectable', 'true'); ul.setAttribute('aria-label', 'Page thumbnails')
    const all = h('button', { type: 'button' }, 'Select all')
    const none = h('button', { type: 'button' }, 'Select none')
    all.addEventListener('click', () => { items.forEach(it => setSel(it, true)); changed() })
    none.addEventListener('click', () => { items.forEach(it => setSel(it, false)); changed() })
    el.append(h('div', { class: 'select-row' }, all, none), count)
  } else ul.setAttribute('aria-label', 'Page order')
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
              it.thumb.append(h('img', { src: url, alt: `Page ${next + 1}` }))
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
