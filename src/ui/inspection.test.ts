// @vitest-environment jsdom
import { webcrypto } from 'node:crypto'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { setPending, takePending } from '../lib/handoff'
import { gpsJpeg } from '../lib/inspection.fixture'
import { homeView } from '../views/home'

let root: HTMLElement
let dispose: () => void
const panel = () => root.querySelector<HTMLElement>('.inspection')
const action = () => panel()!.querySelector('button')!
const message = () => panel()!.querySelector<HTMLElement>('[role=status]')!
const link = (id: string) => panel()?.querySelector<HTMLAnchorElement>(`a[href="#/${id}"]`)
const clear = () => root.querySelector<HTMLButtonElement>('.clear-btn')!.click()
const done = () => vi.waitFor(() => expect(message().dataset.state).toBe('done'))

function drop(...files: File[]) {
  const event = new Event('drop', { bubbles: true, cancelable: true })
  Object.defineProperty(event, 'dataTransfer', { value: { types: ['Files'], files } })
  root.dispatchEvent(event)
  expect(event.defaultPrevented).toBe(true)
}

beforeEach(() => {
  vi.stubGlobal('crypto', webcrypto)
  root = document.createElement('main')
  document.body.append(root)
  dispose = homeView(root)
})
afterEach(() => { dispose(); root.remove(); vi.unstubAllGlobals() })

describe('inspection in Prompt', () => {
  it('offers inspection only for selected files and never reads on drop or automatically after replacement', async () => {
    expect(panel()).toBeNull()
    const paste = root.querySelector('textarea')!
    paste.value = 'test'
    paste.dispatchEvent(new Event('input'))
    expect(panel()).toBeNull()
    const file = new File(['PK\x03\x04bytes'], 'wrong.pdf')
    const read = vi.spyOn(file, 'slice')
    const full = vi.spyOn(file, 'arrayBuffer')
    drop(file)
    expect(action().textContent).toBe('Inspect my files')
    expect(read).not.toHaveBeenCalled()
    expect(full).not.toHaveBeenCalled()
    action().focus()
    action().click()
    await done()
    expect(read).toHaveBeenCalled()
    expect(panel()?.textContent).toContain('ZIP header · PDF extension')
    expect(panel()?.textContent).toContain('Medium confidence')
    expect(document.activeElement).toBe(action())
    const old = link('file-type')!
    drop(new File(['plain'], 'plain.txt'))
    expect(panel()?.textContent).not.toContain('wrong.pdf')
    expect(message().dataset.state).toBe('idle')
    old.click()
    expect(takePending()).toEqual([])
    action().click()
    await done()
    expect(message().textContent).toMatch(/no suggestions/i)
    clear()
    expect(panel()).toBeNull()
    expect(document.activeElement).toBe(root.querySelector('.drop input'))
  })

  it('carries only relevant originals, in edited order, for a plain same-tab click', async () => {
    const a = new File(['same'], 'first.txt')
    const b = new File(['else'], 'second.txt')
    const c = new File(['same'], 'first.txt')
    drop(a, c, b, a)
    action().click()
    await done()
    expect(link('duplicate-files')).toBeTruthy()
    root.querySelector<HTMLElement>('.drop-selection summary')!.click()
    await vi.waitFor(() => expect(root.querySelectorAll('.drop-selection li')).toHaveLength(4))
    root.querySelectorAll<HTMLButtonElement>('[data-act="up"]')[1]!.click()
    expect(link('duplicate-files')).toBeNull()
    action().click()
    await done()
    const duplicates = link('duplicate-files')!
    expect(panel()?.textContent).toMatch(/High confidence.*SHA-256/)
    expect(panel()?.querySelectorAll('bdi')).toHaveLength(3)
    duplicates.dispatchEvent(new MouseEvent('click', { ctrlKey: true, bubbles: true, cancelable: true }))
    expect(takePending()).toEqual([])
    duplicates.click()
    dispose()
    const pending = takePending()
    expect(pending).toHaveLength(3)
    expect(pending[0]).toBe(c)
    expect(pending[1]).toBe(a)
    expect(pending[2]).toBe(a)
  })

  it('offers a size-reducing metadata handoff for large GPS photos and keeps mismatches separate', async () => {
    // Minimal JPEG header: one component, 5,000 × 1, with GPS EXIF added.
    const header = Buffer.from('ffd8ffc0000b080001138801011100ffd9', 'hex')
    const large = new File([gpsJpeg(header)], 'photo.jpg')
    const mismatch = new File(['PK\x03\x04'], 'photo.jpg')
    drop(mismatch, large)
    action().click()
    await done()
    expect(link('strip-exif')).toBeNull()
    expect(link('resize-image')).toBeTruthy()
    for (const id of ['bulk-images', 'image-info', 'resize-image', 'file-type']) {
      link(id)!.click()
      const files = takePending()
      expect(files).toHaveLength(1)
      expect(files[0]).toBe(id === 'file-type' ? mismatch : large)
    }
  })

  it.each(['cancel', 'clear', 'replace', 'dispose'])('discards in-flight work on %s and ignores late replies', async change => {
    let release!: (value: ArrayBuffer) => void
    const stalled = new Promise<ArrayBuffer>(resolve => { release = resolve })
    const first = new File(['PK\x03\x04'], 'old.pdf')
    const read = vi.spyOn(first, 'slice').mockReturnValue(Object.assign(new Blob(), { arrayBuffer: () => stalled }))
    const second = new File(['test'], 'other.txt')
    const next = vi.spyOn(second, 'slice')
    drop(first, second)
    action().click()
    await vi.waitFor(() => expect(read).toHaveBeenCalled())
    expect(message().textContent).toMatch(/file 1 of 2/)
    expect(panel()?.querySelector('progress')?.hidden).toBe(false)
    expect(action().textContent).toBe('Cancel inspection')
    if (change === 'cancel') {
      action().click()
      expect(message().textContent).toMatch(/cancelled/)
      expect(action().textContent).toBe('Inspect my files')
      expect(root.querySelector('.drop-selection')?.textContent).toContain('old.pdf')
    } else if (change === 'clear') clear()
    else if (change === 'replace') drop(new File(['fresh'], 'fresh.txt'))
    else dispose()
    release(await first.arrayBuffer())
    await new Promise(resolve => setTimeout(resolve, 0))
    expect(next).not.toHaveBeenCalled()
    expect(root.querySelector('.inspection-finding')).toBeNull()
    if (panel()) expect(message().dataset.state).toBe('idle')
    expect(takePending()).toEqual([])
  })
})

describe('Prompt integrations', () => {
  it('clears the inspection and draft with the workspace, preserving a workspace handoff across dispose', async () => {
    drop(new File(['PK\x03\x04bytes'], 'wrong.pdf'))
    action().click()
    await done()
    window.dispatchEvent(new Event('tools-clear-workspace'))
    expect(panel()).toBeNull()
    expect(root.querySelector('.prompt-drop')!.hasAttribute('data-ready')).toBe(false)
    const paste = root.querySelector('textarea')!
    paste.value = 'a draft'
    paste.dispatchEvent(new Event('input'))
    window.dispatchEvent(new Event('tools-clear-workspace'))
    expect(paste.value).toBe('')
    expect(paste.hidden).toBe(true)
    expect(root.querySelector('.suggest a')).toBeNull()
    const saved = new File(['saved'], 'saved.txt')
    setPending([saved])
    window.dispatchEvent(new Event('tools-workspace-handoff'))
    dispose()
    window.dispatchEvent(new Event('tools-clear-workspace'))
    expect(takePending()[0]).toBe(saved)
  })

  it('ranks JSON, record arrays and CSV by name or pasted prefix without reading files or moving packet ahead of PDF tools', () => {
    const first = () => [...root.querySelectorAll('.suggest a')].slice(0, 2).map(a => a.getAttribute('href'))
    const paste = root.querySelector('textarea')!
    const type = (text: string) => { paste.value = text; paste.dispatchEvent(new Event('input')) }
    const data = new File(['[{}]'], 'data.JSON')
    const read = vi.spyOn(data, 'slice')
    drop(data)
    expect(first()).toEqual(['#/json-workbench', '#/csv-json'])
    expect(read).not.toHaveBeenCalled()
    for (const value of ['  {"a":"b",\n"x":2}', '[true, false]', '[-3,2]', '[ "hello" ]', '[null]', '[]']) {
      type(value)
      expect(first()[0]).toBe('#/json-workbench')
    }
    type(' [\n\t{"a":1}, {"a":2}]')
    expect(first()).toEqual(['#/csv-json', '#/json-workbench'])
    type('a,b\n1,2')
    expect(first()).toEqual(['#/clean-csv', '#/csv-editor'])
    drop(new File(['csv'], 'data.csv'))
    expect(first()).toEqual(['#/clean-csv', '#/csv-editor'])
    drop(new File(['pdf'], 'one.pdf'))
    expect(first()).toEqual(['#/split', '#/compress'])
    expect(root.querySelector('.suggest a[href="#/personalise"]')).toBeTruthy()
    expect(root.querySelector('.suggest .more-tools a[href="#/packet"]')).toBeTruthy()
  })
})
