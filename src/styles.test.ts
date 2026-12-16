import { describe, expect, it } from 'vitest'
import css from './styles.css?raw'

const LIGHT = ['--bg: #f4f1ea', '--paper: #faf8f3', '--ink: #1c1b19', '--muted: #6b665c', '--hair: #d8d2c4', '--blue: #2b4c7e', '--rust: #c2410c']
const DARK = ['--bg: #12151c', '--paper: #181c25', '--ink: #e9e2d0', '--muted: #96938a', '--hair: #2c3240', '--blue: #7fa4d8', '--rust: #e8692f']

describe('styles', () => {
  it('uses the dht.esdy.cc light palette on :root', () => { for (const t of LIGHT) expect(css).toContain(t) })
  it('defines dark for system preference and for the forced toggle', () => {
    expect(css).toMatch(/@media \(prefers-color-scheme: dark\)\s*{\s*:root:not\(\[data-theme="light"\]\)/)
    expect(css).toContain(':root[data-theme="dark"]')
    for (const t of DARK) expect(css.split(t).length - 1).toBeGreaterThanOrEqual(2)
  })
  it('has a visible focus ring and 44px touch targets on small screens', () => {
    expect(css).toMatch(/:focus-visible[^{]*{[^}]*outline: 2px solid var\(--blue\)/)
    expect(css).toMatch(/@media \(max-width: 1024px\)[\s\S]*min-height: 44px/)
  })
  it('uses only palette tokens for colours outside the :root blocks', () => {
    const rest = css.replace(/:root[^{]*{[^}]*}/g, '')
    // #fff behind rendered page thumbnails is the one deliberate literal (a white page).
    const raw = (rest.match(/#[0-9a-fA-F]{3,8}\b|rgba?\([^)]*\)/g) ?? []).filter(c => c !== '#fff')
    expect(raw).toEqual([])
  })
  it('keeps the reduced-motion rule that also stops the blinking cursor', () => {
    expect(css).toMatch(/prefers-reduced-motion: reduce\)\s*{\s*\*\s*{\s*animation: none !important/)
    expect(css).toMatch(/\.cursor[^{]*{[^}]*animation: blink/)
  })
})
