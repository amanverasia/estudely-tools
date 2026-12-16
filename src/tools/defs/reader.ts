import { h } from '../../dom'
import { outName } from '../../lib/names'
import type { PageMatch } from '../../lib/search-pages'
import { readerPage } from '../../ui/reader-page'
import { matchContext, matchCount, readerButton as button, readerSearch, searchHint } from '../../ui/reader-search'
import type { ToolDef } from '../types'
import './search.css'
import './reader.css'

const def: ToolDef<{ page: number }> = {
  form({ files, signal }) {
    const file = files[0]!
    const total = file.pageCount!
    const view = readerPage(file, signal)
    let page = -1
    let hits: PageMatch[] = []

    const previous = button('Previous page', () => show(page - 1), '←')
    const next = button('Next page', () => show(page + 1), '→')
    const position = h('span', { class: 'reader-position num', 'aria-live': 'polite', 'aria-atomic': 'true' })
    const jump = h('input', { type: 'number', inputmode: 'numeric', 'aria-label': 'Go to page', title: 'Go to page', min: 1, max: total, step: 1 })
    const error = h('span', { role: 'alert', class: 'reader-error' })
    const nav = h('div', { class: 'reader-nav', role: 'group', 'aria-label': 'Page navigation' },
      previous, position, next, jump, button('Go', go), error)

    const back = button('Previous match', () => moveMatch(-1))
    const forward = button('Next match', () => moveMatch(1))
    const context = h('div', { class: 'reader-context' })
    const matchIndex = h('span', { role: 'status', 'aria-live': 'polite' })
    const matches = h('div', { class: 'reader-matches', hidden: true },
      h('div', { class: 'reader-match-nav' }, back, forward, matchIndex), context)
    const find = readerSearch(files, signal, pages => {
      hits = pages
      matches.hidden = !hits.length
      if (hits.length) {
        show(hits[0]!.page)
        if (find.el.contains(document.activeElement)) view.stage.focus({ preventScroll: true })
      } else context.replaceChildren()
    }, view.getDocument)
    const findPanel = h('div', { class: 'reader-find' }, find.el, matches)
    const findToggle = button('Find', () => showFind(!!findPanel.hidden))
    const full = button('Full screen', toggleFullScreen)
    const actions = h('div', { class: 'reader-actions' }, findToggle, full)
    const surface = h('div', { class: 'reader-surface' },
      h('div', { class: 'reader-tools' }, nav, view.controls, actions), view.stage, findPanel)
    const dialog = h('dialog', { class: 'reader-dialog', 'aria-label': 'Full screen PDF reader' })
    const el = h('div', { class: 'reader' }, surface, dialog,
      h('p', { class: 'hint' }, searchHint),
      h('p', { class: 'hint' }, 'Swipe a fitted page or use ← / → and Page Up / Down to turn pages. Home and End jump to the first and last page. + and − zoom, 0 fits the page, Shift + ← / → pans. Press / to find, [ or ] to visit matching pages, F for full screen and Esc to exit.'))

    function show(index: number) {
      if (signal.aborted || index < 0 || index >= total) return
      const changed = page !== index
      page = index
      const active = document.activeElement
      previous.disabled = page === 0
      next.disabled = page === total - 1
      jump.value = String(page + 1)
      error.textContent = ''
      jump.removeAttribute('aria-invalid')
      position.textContent = `Page ${page + 1} of ${total}`
      if (changed) view.show(page)
      if (hits.length) {
        const i = hits.findIndex(hit => hit.page === page)
        const hit = hits[i]
        back.disabled = forward.disabled = !!hit && hits.length === 1
        matchIndex.textContent = hit
          ? `Matching page ${i + 1} of ${hits.length} · ${matchCount(hit)}`
          : 'No match on this page.'
        context.replaceChildren(...(hit ? [matchContext(hit)] : []))
      }
      if (active instanceof HTMLButtonElement && active.disabled && surface.contains(active)) view.stage.focus({ preventScroll: true })
    }
    function go() {
      const n = jump.valueAsNumber
      if (!Number.isInteger(n) || n < 1 || n > total) {
        jump.setAttribute('aria-invalid', 'true')
        error.textContent = `Enter a page from 1 to ${total}.`
        jump.focus()
        return
      }
      show(n - 1)
      view.stage.focus({ preventScroll: true })
    }
    jump.addEventListener('keydown', e => {
      if (e.key === 'Enter' && !e.isComposing) { e.preventDefault(); go() }
    })
    function moveMatch(direction: -1 | 1) {
      if (!hits.length) return
      const hit = direction === 1 ? hits.find(h => h.page > page) ?? hits[0]! : hits.findLast(h => h.page < page) ?? hits.at(-1)!
      show(hit.page)
    }

    function showFind(visible: boolean) {
      findPanel.hidden = !visible
      findToggle.setAttribute('aria-expanded', String(visible))
      if (visible) find.input.focus()
      else view.stage.focus({ preventScroll: true })
    }
    // The modal keeps keyboard focus in the reader and fills the viewport
    // even on phones where the native Fullscreen API isn't available.
    function leaveFullScreen() {
      if (!dialog.open) return
      if (document.fullscreenElement === surface) void document.exitFullscreen().catch(() => {})
      dialog.close()
      el.prepend(surface)
      full.textContent = 'Full screen'
      findPanel.hidden = false
      if (!signal.aborted) full.focus({ preventScroll: true })
    }
    function toggleFullScreen() {
      if (dialog.open) { leaveFullScreen(); return }
      dialog.append(surface)
      dialog.showModal()
      full.textContent = 'Exit full screen'
      findPanel.hidden = !find.input.value
      findToggle.setAttribute('aria-expanded', String(!findPanel.hidden))
      view.stage.focus({ preventScroll: true })
      if (document.fullscreenEnabled) void surface.requestFullscreen().catch(() => {})
    }
    dialog.addEventListener('cancel', e => { e.preventDefault(); leaveFullScreen() })
    document.addEventListener('fullscreenchange', () => {
      if (!document.fullscreenElement) leaveFullScreen()
    }, { signal })
    signal.addEventListener('abort', () => {
      leaveFullScreen()
      hits = []
      context.replaceChildren()
    }, { once: true })

    surface.addEventListener('keydown', e => {
      if (e.defaultPrevented || e.altKey || e.ctrlKey || e.metaKey || e.isComposing) return
      if (e.key === 'Escape' && dialog.open) { e.preventDefault(); leaveFullScreen(); return }
      if (e.target instanceof HTMLInputElement) return
      if (e.shiftKey && (e.key === 'ArrowLeft' || e.key === 'ArrowRight')) {
        e.preventDefault()
        view.stage.scrollLeft += e.key === 'ArrowRight' ? 80 : -80
        return
      }
      switch (e.key) {
        case 'ArrowRight': case 'PageDown': show(page + 1); break
        case 'ArrowLeft': case 'PageUp': show(page - 1); break
        case 'Home': show(0); break
        case 'End': show(total - 1); break
        case '+': case '=': view.zoom(1); break
        case '-': view.zoom(-1); break
        case '0': view.fitPage(); break
        case '/': showFind(true); break
        case '[': moveMatch(-1); break
        case ']': moveMatch(1); break
        case 'f': case 'F': if (!e.repeat) toggleFullScreen(); break
        default: return
      }
      e.preventDefault()
    })
    // Leave pinch gestures and horizontal panning on zoomed pages to the browser.
    let origin: Touch | undefined
    view.stage.addEventListener('touchstart', e => {
      origin = e.touches.length === 1 && view.stage.scrollWidth <= view.stage.clientWidth ? e.touches[0] : undefined
    }, { passive: true })
    view.stage.addEventListener('touchcancel', () => { origin = undefined })
    view.stage.addEventListener('touchend', e => {
      const start = origin, end = e.changedTouches[0]
      origin = undefined
      if (!start || !end || e.touches.length) return
      const dx = end.clientX - start.clientX, dy = end.clientY - start.clientY
      if (Math.abs(dx) > Math.max(50, 2 * Math.abs(dy))) show(page + (dx < 0 ? 1 : -1))
    }, { passive: true })
    show(0)
    return { el, read: () => ({ page }) }
  },
  async run({ files, ops, signal }, { page }) {
    const file = files[0]!
    const bytes = await ops.run('selectPages', [file.bytes, [page]], signal)
    return [{ name: outName(file.name, `page-${page + 1}`, 'pdf'), type: 'application/pdf', bytes }]
  },
}
export default def
