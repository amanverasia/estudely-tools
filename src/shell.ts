import { h } from './dom'
import { languageMenu } from './i18n/language'
import { creditLine } from './ui/credit'
import { icon } from './ui/icon'
import { toolPalette } from './ui/tool-palette'
import { cycleTheme, themeMode, type Mode } from './theme'

const NEXT_THEME: Record<Mode, Mode> = { system: 'light', light: 'dark', dark: 'system' }

export function mountShell(app: HTMLElement) {
  const themeBtn = h('button', { type: 'button', class: 'theme-btn' }, icon('theme'))
  const labelTheme = (m: Mode) => {
    themeBtn.dataset.mode = m
    themeBtn.title = `Colour theme: ${m} (click for ${NEXT_THEME[m]})`
    themeBtn.setAttribute('aria-label', themeBtn.title)
  }
  labelTheme(themeMode())
  themeBtn.addEventListener('click', () => labelTheme(cycleTheme()))

  const main = h('main', { id: 'main', tabindex: '-1' })
  const language = languageMenu(app)
  const palette = toolPalette()
  const nav = h('nav', { 'aria-label': 'Primary', class: 'nav' }, palette.button,
    h('a', { href: '#/about', class: 'nav-about' }, 'About'),
    h('a', { href: '#/offline', class: 'nav-offline' }, icon('offline'), h('span', {}, 'Offline copy')))
  app.replaceChildren(
    h('header', { class: 'topbar' },
      h('a', { class: 'brand', href: '#/' }, icon('terminal'), 'Estudely Tools'), nav, language.el, themeBtn),
    palette.dialog,
    main,
    h('footer', { class: 'footer' },
      h('div', { class: 'privacy-row' }, 'Processing stays in this tab.', h('span', {}, 'Free to use · No sign-in')),
      creditLine(),
      h('p', {}, h('a', { href: '#/about' }, 'about & privacy'), ' · ', h('a', { href: '#/offline' }, 'offline tools'), ' · ', h('a', { href: '/third-party-notices.txt', target: '_blank', rel: 'noopener noreferrer' }, 'third-party notices'))),
  )
  // One keyboard launcher: the slash key in the directory, Tools elsewhere.
  function placeLauncher() {
    const finder = main.querySelector('.finder')
    if (finder) finder.append(palette.button)
    else nav.prepend(palette.button)
    language.refresh()
  }
  return { main, placeLauncher }
}
