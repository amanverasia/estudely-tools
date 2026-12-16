// @vitest-environment jsdom
import { expect, it, vi } from 'vitest'
import { catalog } from '../tools/catalog'

const ids = (root: Element) => Array.from(root.querySelectorAll('a'), a => a.dataset.tool)
const recent = 'ul[aria-labelledby="palette-recent"]'

async function openPalette(...visits: string[]) {
  vi.resetModules()
  const { toolPalette, rememberTool } = await import('./tool-palette')
  const { button, dialog } = toolPalette()
  dialog.showModal = () => { dialog.open = true } // jsdom has no native modal dialogs
  document.body.replaceChildren(button, dialog)
  visits.forEach(rememberTool)
  button.click()
  const search = dialog.querySelector('input')!
  const count = dialog.querySelector('[aria-live]')!
  function query(value: string) {
    search.value = value
    search.dispatchEvent(new Event('input'))
  }
  return { dialog, search, count, query }
}

it('promotes revisits, limits history to five valid tools and lists every tool exactly once', async () => {
  const { dialog, count } = await openPalette('split', 'zip', 'rotate', 'case', 'merge', 'zip', 'chart', 'chart',
    'about', 'pdf', 'unknown', 'rotate?query')
  expect(ids(dialog.querySelector(recent)!)).toEqual(['chart', 'zip', 'merge', 'case', 'rotate'])
  expect(ids(dialog).sort()).toEqual(catalog.map(t => t.id).sort())
  expect(count.textContent).toBe(`${catalog.length} tools`)
})

it('searches the entire catalog in normal order, then restores recents when the query is empty', async () => {
  const { dialog, query, count } = await openPalette('rotate', 'rotate-image')
  query('rotate')
  expect(dialog.querySelector(recent)).toBeNull()
  expect(ids(dialog)[0]).toBe('rotate')
  expect(ids(dialog)).toContain('rotate-image')
  expect(count.textContent).toBe(`${ids(dialog).length} tools`)
  query('word-count')
  expect(ids(dialog)).toEqual(['word-count'])
  expect(count.textContent).toBe('1 tool')
  query('ESDY-LEAK-7f3a9c')
  expect(ids(dialog)).toEqual([])
  expect(count.textContent).toBe('No matches')
  query('  ')
  expect(ids(dialog.querySelector(recent)!)).toEqual(['rotate-image', 'rotate'])
})

it('clearing history restores the original list and focus without closing the dialog', async () => {
  const { dialog, search, query } = await openPalette('zip')
  const clear = [...dialog.querySelectorAll('button')].find(b => b.textContent === 'Clear history')!
  clear.focus()
  clear.click()
  expect(dialog.open).toBe(true)
  expect(document.activeElement).toBe(search)
  expect(clear.isConnected).toBe(false)
  query('zip')
  query('')
  expect(dialog.querySelector(recent)).toBeNull()
  expect(ids(dialog)).toEqual(catalog.map(t => t.id))
})
