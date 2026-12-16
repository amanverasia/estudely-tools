import { h } from '../dom'

export type StatusState = 'idle' | 'loading' | 'busy' | 'done' | 'error'

// One polite live region for all progress and result messages. The progress
// bar sits outside the live region so it is not announced on every tick.
export function statusRegion() {
  const text = h('p', { class: 'status', role: 'status', 'aria-live': 'polite', 'data-state': 'idle' })
  const bar = h('progress', { 'aria-label': 'Progress', hidden: true })
  const el = h('div', { class: 'status-wrap' }, text, bar)
  const set = (state: StatusState, msg: string, showBar = false) => {
    text.dataset.state = state
    if (text.textContent !== msg) text.textContent = msg
    bar.hidden = !showBar
  }
  return {
    el, text,
    state: () => text.dataset.state as StatusState,
    idle: (msg = '') => set('idle', msg),
    loading: (msg: string) => set('loading', msg, true),
    busy(label: string, done?: number, total?: number) {
      set('busy', label, true)
      if (done !== undefined && total) { bar.max = total; bar.value = done } else bar.removeAttribute('value')
    },
    done: (msg: string) => set('done', msg),
    error: (msg: string) => { set('error', msg); text.scrollIntoView?.({ block: 'nearest' }) }, // a message above the fold is no use on a phone
  }
}
export type StatusRegion = ReturnType<typeof statusRegion>
