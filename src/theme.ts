export type Mode = 'system' | 'light' | 'dark'

function stored(): Mode {
  try {
    const t = localStorage.getItem('theme')
    return t === 'light' || t === 'dark' ? t : 'system'
  } catch { return 'system' }
}

// The browser's address bar colour. Two tags follow the system setting; a chosen theme sets both to its --bg.
const BG = { light: '#f4f1ea', dark: '#12151c' } as const
function applyThemeColor(mode: Mode) {
  for (const m of document.querySelectorAll<HTMLMetaElement>('meta[name="theme-color"]')) {
    m.content = mode !== 'system' ? BG[mode] : /dark/.test(m.getAttribute('media') ?? '') ? BG.dark : BG.light
  }
}

function apply(mode: Mode) {
  if (mode === 'system') delete document.documentElement.dataset.theme
  else document.documentElement.dataset.theme = mode
  applyThemeColor(mode)
  window.dispatchEvent(new Event('themechange'))
}

// mode is the theme in force. Storage only seeds it and is written
// best-effort, so the toggle works where storage is blocked.
let mode: Mode = 'system'

export function themeMode(): Mode { return mode }

export function initTheme() {
  mode = stored()
  apply(mode)
  matchMedia('(prefers-color-scheme: dark)').addEventListener('change', () => window.dispatchEvent(new Event('themechange')))
}

// cycleTheme goes system → light → dark → system and returns the new mode.
export function cycleTheme(): Mode {
  const next: Mode = ({ system: 'light', light: 'dark', dark: 'system' } as const)[mode]
  mode = next
  try { if (next === 'system') localStorage.removeItem('theme'); else localStorage.setItem('theme', next) } catch { /* ignore */ }
  apply(next)
  return next
}

export function cssVar(name: string): string {
  return getComputedStyle(document.documentElement).getPropertyValue(name).trim()
}
