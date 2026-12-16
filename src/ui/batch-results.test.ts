// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest'
import { unzipSync } from 'fflate'
import { MiB } from '../lib/file-limits'
import { results } from './results'

afterEach(() => {
  document.body.replaceChildren()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

it('cancels a selected ZIP without changing edits, checked files or downloads, then saves exactly that subset', async () => {
  const create = vi.fn((_blob: Blob) => 'blob:archive')
  const revoke = vi.fn()
  vi.stubGlobal('URL', { createObjectURL: create, revokeObjectURL: revoke })
  const save = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {})
  const outputs = ['a.pdf', 'b.pdf', 'c.pdf'].map((name, i) => ({
    name, blob: new Blob([String(i)]), url: `blob:${i}`, type: 'application/pdf', size: 1, protected: true,
  }))
  const lifetime = new AbortController()
  const { el } = results(outputs, { source: 'protect', signal: lifetime.signal })
  document.body.append(el)
  const button = (label: string) => [...el.querySelectorAll('button')].find(b => b.textContent === label)!
  el.querySelectorAll<HTMLInputElement>('.result-file input')[1]!.click()
  button('Rename').click()
  el.querySelector<HTMLInputElement>('.result-rename input')!.value = 'મારો'
  button('Apply').click()
  const zip = button('Download selected (.zip)')
  let release!: (value: ArrayBuffer) => void
  const read = new Promise<ArrayBuffer>(resolve => { release = resolve })
  vi.spyOn(outputs[2]!.blob, 'slice').mockReturnValueOnce({ arrayBuffer: () => read } as Blob)
  zip.click()
  const bar = el.querySelector('progress')!
  await vi.waitFor(() => expect(bar.value / bar.max).toBe(0.5))
  const cancel = button('Cancel ZIP')
  cancel.focus()
  cancel.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
  expect(document.activeElement).toBe(zip)
  expect(zip.hasAttribute('aria-disabled')).toBe(false)
  expect(el.textContent).toContain('ZIP cancelled')
  expect(el.querySelector('.result-batch')?.textContent).toContain('2 of 3 selected')
  expect([...el.querySelectorAll<HTMLAnchorElement>('.download')].map(a => a.href)).toEqual(['blob:0', 'blob:1', 'blob:2'])
  expect(el.querySelector('.use-in a')?.getAttribute('href')).toBe('#/unlock')
  zip.click()
  release(new ArrayBuffer(1))
  await vi.waitFor(() => expect(save).toHaveBeenCalledOnce())
  expect(create).toHaveBeenCalledOnce()
  const entries = unzipSync(new Uint8Array(await create.mock.calls[0]![0].arrayBuffer()))
  expect(Object.keys(entries)).toEqual(['મારો.pdf', 'c.pdf'])
  expect(new TextDecoder().decode(entries['c.pdf'])).toBe('2')
  zip.click()
  expect(save).toHaveBeenCalledTimes(2)
  lifetime.abort()
  expect(revoke).toHaveBeenCalledExactlyOnceWith('blob:archive')
})

it('offers smaller ZIPs before reading large results and cancels outstanding reads on disposal', async () => {
  const create = vi.fn()
  vi.stubGlobal('URL', { createObjectURL: create })
  const outputs = [0, 1].map(i => ({
    name: `${i}.jpg`, blob: new Blob(['a']), url: `blob:${i}`, type: 'image/jpeg', size: 32 * MiB,
  }))
  const slice = vi.spyOn(outputs[0]!.blob, 'slice')
  const lifetime = new AbortController()
  const { el } = results(outputs, { source: 'bulk-images', signal: lifetime.signal })
  expect(el.querySelector<HTMLElement>('.hint')?.hidden).toBe(false)
  expect(el.textContent).toContain('Select fewer files for each ZIP')
  expect(slice).not.toHaveBeenCalled()
  el.querySelector<HTMLButtonElement>('.result-batch button[aria-live]')!.click()
  lifetime.abort()
  await new Promise(resolve => setTimeout(resolve, 0))
  expect(create).not.toHaveBeenCalled()
})
