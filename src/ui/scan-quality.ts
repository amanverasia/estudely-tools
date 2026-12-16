import { h } from '../dom'
import { abortable } from '../lib/abortable'
import { EncryptedPdfError, ValidationError } from '../lib/errors'
import type { QualitySource } from './scan-quality-review'
import './scan-quality.css'

// Even a long packet keeps just one open comparison. Switching rows has the
// same lifetime as closing the previous review, including pending PDF work.
let closeActive: (() => void) | undefined

function qualityControl(source: QualitySource, parent: AbortSignal) {
  const photo = 'before' in source
  const start = 'Check scan quality'
  const action = h('button', { type: 'button', disabled: photo || parent.aborted }, start)
  const dismiss = h('button', { type: 'button', hidden: true }, 'Close scan check')
  const status = h('div', { role: 'status', 'aria-live': 'polite' })
  const location = h('strong', { 'data-i18n': true })
  const nav = h('div', { class: 'scan-quality-actions' })
  const content = h('div')
  const el = h('div', { class: 'scan-quality', role: 'group', 'aria-label': 'Scan quality advice' },
    h('div', { class: 'scan-quality-actions' }, action, dismiss, location), nav, status, content)
  let session: AbortController | undefined
  let page = 1, total = 0, busy = false, checked = false
  let photoLabel = ''
  let timer: number | undefined

  function release() {
    window.clearTimeout(timer)
    session?.abort()
    session = undefined
    busy = false
    content.replaceChildren()
  }
  function close() {
    release()
    if (closeActive === close) closeActive = undefined
    page = 1
    total = 0
    checked = false
    nav.replaceChildren()
    dismiss.hidden = true
    location.textContent = status.textContent = ''
    action.textContent = start
  }
  function pages(count: number) {
    location.textContent = `Page ${page} of ${count}`
    const sample = [...new Set([1, Math.ceil(count / 2), count])]
    if (total !== count) {
      total = count
      nav.replaceChildren()
      if (count === 1) return
      for (const number of sample) {
        nav.append(h('button', { type: 'button', 'data-page': number }, `Page ${number}`))
      }
      nav.append(h('span', { 'data-i18n': true }, count > sample.length
        ? 'Choose a sample. Only the displayed page is checked at a time. Pages outside this sample are skipped.'
        : 'Choose a page. Only the displayed page is checked at a time.'))
    }
    nav.querySelectorAll('button').forEach(button => {
      button.setAttribute('aria-pressed', String(Number(button.dataset.page) === page))
    })
  }
  async function check(number: number) {
    if (parent.aborted) return
    if (closeActive !== close) closeActive?.()
    release()
    closeActive = close
    const run = session = new AbortController()
    const { signal } = run
    busy = true
    page = number
    if (total) pages(total)
    else location.textContent = photoLabel
    action.textContent = 'Cancel scan check'
    dismiss.hidden = true
    status.textContent = 'Checking this preview…'
    timer = window.setTimeout(() => {
      if (session === run) {
        run.abort()
        status.textContent = 'Skipped. The preview took too long. Try a smaller copy.'
      }
    }, 15_000)
    try {
      const { reviewScan } = await abortable(import('./scan-quality-review'), signal)
      const view = await abortable(reviewScan(source, page, signal, count => {
        if (!signal.aborted) pages(count)
      }), signal)
      if (signal.aborted) return
      checked = true
      content.replaceChildren(view)
      status.textContent = 'Scan check complete.'
    } catch (error) {
      if (signal.aborted) return
      run.abort()
      status.textContent = error instanceof EncryptedPdfError ? 'Skipped. Use an unlocked PDF for this check.'
        : error instanceof ValidationError && error.message.startsWith('Skipped.') ? error.message
          : 'Skipped. The preview or local check could not load. Try a smaller file or reload when online.'
    } finally {
      if (session === run) {
        window.clearTimeout(timer)
        busy = false
        dismiss.hidden = false
        action.textContent = checked ? photo ? 'Recheck corrected preview' : 'Recheck scan quality' : start
      }
    }
  }
  action.addEventListener('click', () => {
    if (busy) {
      close()
      status.textContent = 'Scan check cancelled.'
    } else void check(page)
  }, { signal: parent })
  nav.addEventListener('click', event => {
    if (event.target instanceof HTMLButtonElement) void check(Number(event.target.dataset.page))
  }, { signal: parent })
  dismiss.addEventListener('click', () => { close(); action.focus() }, { signal: parent })
  parent.addEventListener('abort', close, { once: true })

  return {
    el,
    // Invalidate immediately on a drag or edit, before the debounced render.
    // Never read an old "After" canvas while the new one is in flight.
    invalidate(label?: string) {
      if (label === undefined && action.disabled) return
      const recheck = label === undefined && (checked || busy)
      close()
      if (label !== undefined) photoLabel = label
      action.disabled = true
      if (recheck) {
        checked = true
        action.textContent = 'Recheck corrected preview'
        status.textContent = 'Preview changed. Recheck after adjusting.'
      }
    },
    unavailable() {
      checked = false
      action.textContent = start
      status.textContent = 'Skipped. There is no corrected preview to check.'
    },
    ready() {
      if (!checked) status.textContent = ''
      if (!parent.aborted) action.disabled = false
    },
  }
}

export function scanQualityControl(file: File, signal: AbortSignal, original?: File): HTMLElement {
  return qualityControl({ file, original }, signal).el
}

export function photoQualityControl(before: HTMLCanvasElement, after: HTMLCanvasElement, signal: AbortSignal, edit: () => void) {
  return qualityControl({ before, after, edit }, signal)
}
