import { h } from '../dom'
import { icon } from '../ui/icon'
import { localizeView } from './view'
import type { Language } from './translate'
import './language.css'

const languages = [
  ['en', 'English', 'EN', 'Language'],
  ['hi', 'हिन्दी', 'हि', 'भाषा'],
  ['gu', 'ગુજરાતી', 'ગુ', 'ભાષા'],
] as const

// The interface language lives only in this document. Use disclosure + buttons
// like the category picker; no WebKit native select styles under the app CSP.
export function languageMenu(app: HTMLElement) {
  const label = h('span')
  const short = h('span', { class: 'language-short', 'aria-hidden': 'true' })
  const summary = h('summary', {}, label, short, icon('down'))
  const el = h('details', { class: 'language-menu', translate: 'no' }, summary)
  const options = h('div', { role: 'group' })
  el.append(options)
  const view = localizeView(app)
  function close() { el.open = false; summary.focus() }
  const buttons = languages.map(([code, name]) => {
    const button = h('button', { type: 'button', lang: code }, name)
    button.addEventListener('click', () => { choose(code); close() })
    options.append(button)
    return button
  })
  function choose(language: Language) {
    const index = languages.findIndex(([code]) => language === code)
    const [, name, abbr, title] = languages[index]!
    label.textContent = name
    short.textContent = abbr
    options.setAttribute('aria-label', title)
    summary.title = `${title}: ${name}`
    summary.setAttribute('aria-label', summary.title)
    buttons.forEach((button, i) => button.setAttribute('aria-pressed', String(i === index)))
    document.documentElement.lang = language
    view.refresh()
  }
  choose('en')

  el.addEventListener('keydown', e => {
    if (e.isComposing || e.ctrlKey || e.metaKey || e.altKey) return
    if (e.key === 'Escape' && el.open) {
      e.preventDefault(); e.stopPropagation(); close()
    } else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault()
      el.open = true
      const i = buttons.indexOf(e.target as HTMLButtonElement)
      const next = e.key === 'ArrowDown' ? i + 1 : Math.max(0, i) - 1
      buttons[(next + buttons.length) % buttons.length]!.focus()
    }
  })
  let outside: AbortController | undefined
  el.addEventListener('toggle', () => {
    outside?.abort()
    if (!el.open) return
    const { signal } = outside = new AbortController()
    const dismiss = (e: Event) => { if (!el.contains(e.target as Node)) el.open = false }
    document.addEventListener('pointerdown', dismiss, { signal })
    document.addEventListener('focusin', dismiss, { signal })
  })
  return { el, refresh: view.refresh }
}
