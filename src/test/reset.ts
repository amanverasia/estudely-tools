import { afterEach, beforeEach, vi } from 'vitest'

// Shared jsdom workers must re-import UI modules per test file. Otherwise a
// page selector can retain the previous file's mock grid or renderer.
if (typeof document !== 'undefined') vi.resetModules()

// Reset the handoff slot, the theme attribute, the DOM, and every
// window listener a test left behind (a page that was never disposed would otherwise keep taking
// the next test's drops).
const added: [string, EventListenerOrEventListenerObject, boolean | AddEventListenerOptions | undefined][] = []
const realAdd = typeof window !== 'undefined' ? window.addEventListener.bind(window) : null

beforeEach(async () => {
  if (realAdd) {
    window.addEventListener = ((type: string, fn: EventListenerOrEventListenerObject, opts?: boolean | AddEventListenerOptions) => {
      added.push([type, fn, opts])
      realAdd(type, fn, opts)
    }) as typeof window.addEventListener
  }
  const { clearPending } = await import('../lib/handoff')
  clearPending()
  if (typeof document !== 'undefined') {
    document.body.replaceChildren()
    document.head.replaceChildren()
    delete document.documentElement.dataset.theme
  }
})

afterEach(() => {
  if (!realAdd) return
  for (const [type, fn, opts] of added.splice(0)) window.removeEventListener(type, fn, opts)
  window.addEventListener = realAdd as typeof window.addEventListener
})
