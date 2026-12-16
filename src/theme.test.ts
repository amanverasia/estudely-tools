// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

beforeEach(() => {
  vi.resetModules()
  vi.stubGlobal('matchMedia', () => ({ matches: false, addEventListener() {}, removeEventListener() {} }))
  delete document.documentElement.dataset.theme
})
afterEach(() => { vi.unstubAllGlobals(); try { localStorage.clear() } catch { /* ignore */ } })

describe('theme-color', () => {
  it('follows the system setting with two tags, and a chosen theme sets both', async () => {
    document.head.innerHTML = '<meta name="theme-color" content="x" media="(prefers-color-scheme: light)"><meta name="theme-color" content="x" media="(prefers-color-scheme: dark)">'
    const { initTheme, cycleTheme } = await import('./theme')
    initTheme()
    const colors = () => [...document.querySelectorAll<HTMLMetaElement>('meta[name="theme-color"]')].map(m => m.content)
    expect(colors()).toEqual(['#f4f1ea', '#12151c'])
    cycleTheme() // light
    expect(colors()).toEqual(['#f4f1ea', '#f4f1ea'])
    cycleTheme() // dark
    expect(colors()).toEqual(['#12151c', '#12151c'])
    cycleTheme() // system again
    expect(colors()).toEqual(['#f4f1ea', '#12151c'])
    document.head.innerHTML = ''
  })
})

describe('theme', () => {
  it('cycles system → light → dark → system when storage throws', async () => {
    const boom = () => { throw new Error('blocked') }
    vi.stubGlobal('localStorage', { getItem: boom, setItem: boom, removeItem: boom, clear: boom })
    const { initTheme, cycleTheme } = await import('./theme')
    initTheme()
    expect(cycleTheme()).toBe('light')
    expect(document.documentElement.dataset.theme).toBe('light')
    expect(cycleTheme()).toBe('dark')
    expect(document.documentElement.dataset.theme).toBe('dark')
    expect(cycleTheme()).toBe('system')
    expect(document.documentElement.dataset.theme).toBeUndefined()
  })
  it('starts from and saves to storage when it works', async () => {
    localStorage.setItem('theme', 'dark')
    const { initTheme, cycleTheme } = await import('./theme')
    initTheme()
    expect(document.documentElement.dataset.theme).toBe('dark')
    expect(cycleTheme()).toBe('system')
    expect(localStorage.getItem('theme')).toBeNull()
    expect(cycleTheme()).toBe('light')
    expect(localStorage.getItem('theme')).toBe('light')
  })
})
