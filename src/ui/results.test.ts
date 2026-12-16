// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest'
import type { OutputFile } from '../job/task'
import { MiB } from '../lib/file-limits'
import { clearPending, takePending } from '../lib/handoff'
import type { Item } from '../tools/catalog'
import { results } from './results'

const output = (name: string, type = 'application/pdf'): OutputFile => ({
  name, type, blob: new Blob(['abc'], { type }), size: 3, url: 'blob:result',
})
function show(source: Item['id'], ...outputs: OutputFile[]) {
  const { el } = results(outputs, { source, signal: new AbortController().signal })
  document.body.append(el)
  return {
    el,
    check: (index: number) => el.querySelectorAll<HTMLInputElement>('input[type=checkbox]')[index]!.click(),
    button: (text: string) => [...el.querySelectorAll('button')].find(b => b.textContent === text)!,
    links: (selector = '.use-in') => [...el.querySelectorAll<HTMLAnchorElement>(`${selector} a`)].map(a => a.hash.slice(2)),
  }
}

afterEach(() => {
  clearPending()
  document.body.replaceChildren()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

it('ranks a table’s next steps without duplicates and keeps other compatible tools available', () => {
  const { links } = show('tables', output('cells.csv', 'text/csv'))
  expect(links('.use-in > ul')).toEqual(['clean-csv', 'chart', 'stats'])
  expect(links('.use-in details')).toContain('csv-json')
  expect(links()).not.toContain('merge')
  expect(new Set(links()).size).toBe(links().length)
})

it('checks the complete selection and only enables actions for the checked files', () => {
  const { el, check, button, links } = show('exam-pack', output('p.jpg', 'image/jpeg'), output('s.jpg', 'image/jpeg'), output('cert.pdf'))
  expect(links()).toContain('submission')
  expect(links()).not.toContain('compare-images')
  check(2)
  expect(links()).toContain('compare-images')
  check(1)
  expect(links()).not.toContain('compare-images')
  expect(links()).toContain('form-photo')
  button('Select none').click()
  expect(links()).toEqual([])
  expect(button('Download selected (.zip)').disabled).toBe(true)
  expect(el.querySelectorAll('.download')).toHaveLength(3)
  button('Select all').click()
  expect(button('Download all (.zip)').disabled).toBe(false)
  expect(el.querySelector('.result-batch')?.textContent).toContain('3 of 3 selected · 9 B')
})

it('avoids handing off a larger selection than the next tool can take', () => {
  const images = Array.from({ length: 301 }, (_, i) => output(`${i}.png`, 'image/png'))
  const { check, links } = show('bulk-qr', ...images)
  expect(links()).not.toContain('images-to-pdf')
  expect(links()).not.toContain('workflows')
  expect(links()).toContain('zip')
  check(300)
  expect(links()).toContain('images-to-pdf')
  expect(links()).toContain('workflows')
  const large = { ...output('long.txt', 'text/plain'), size: 4 * 1024 * 1024 + 1 }
  const text = show('pdf-to-text', large)
  expect(text.links()).not.toContain('word-count')
  expect(text.links()).toContain('split-file')
})

it('only offers rejoining a split file when all its parts are selected', () => {
  const parts = ['001', '002', '003'].map(n => output(`file.part${n}`, 'application/octet-stream'))
  const { check, links } = show('split-file', ...parts)
  expect(links()[0]).toBe('join-files')
  check(1)
  expect(links()).not.toContain('join-files')
  expect(links()).toContain('zip')
  check(1)
  expect(links()[0]).toBe('join-files')
})

it('keeps non-UTF-8 conversions out of UTF-8 editors, including after renaming', () => {
  const { el, button, links } = show('encoding', output('converted-utf-16le.txt', 'application/octet-stream'))
  button('Rename').click()
  el.querySelector<HTMLInputElement>('input[type=text]')!.value = 'notes'
  button('Apply').click()
  expect(links()).not.toContain('word-count')
  expect(links()).not.toContain('clean-csv')
  expect(links()).not.toContain('chains')
  expect(links()).toContain('zip')
  expect(show('encoding', output('converted-utf-8.txt', 'text/plain')).links()).toContain('word-count')
})

it('offers chains for mixed scans and audio trimming for a single bounded recording', () => {
  const scans = show('rename', output('photo.jpg', 'image/jpeg'), output('scan.pdf'))
  expect(scans.links()).toContain('chains')
  expect(scans.links()).toContain('packet')
  const recording = output('clip.wav', 'audio/wav')
  expect(show('unzip', recording).links()).toContain('trim-audio')
  expect(show('unzip', { ...recording, size: 16 * MiB + 1 }).links()).not.toContain('trim-audio')
  expect(show('unzip', recording, recording).links()).not.toContain('trim-audio')
})

it('offers personalisation for just one template, leaving CSV selection to its own picker', () => {
  const batch = show('unzip', output('letter.pdf'), output('card.png', 'image/png'), output('list.csv', 'text/csv'))
  expect(batch.links()).not.toContain('personalise')
  batch.check(2)
  expect(batch.links()).not.toContain('personalise')
  expect(batch.links()).not.toContain('exam-pack')
  batch.check(0)
  expect(batch.links()).toContain('personalise')
  batch.check(0); batch.check(1)
  expect(batch.links()).toContain('personalise')
  batch.check(0); batch.check(2)
  expect(batch.links()).not.toContain('personalise')
  expect(show('extract', { ...output('card.pdf'), size: 16 * MiB + 1 }).links()).not.toContain('personalise')
  expect(show('unzip', { ...output('empty.png', 'image/png'), size: 0 }).links()).not.toContain('personalise')
})

it('recomputes size-limited file actions for the current subset', () => {
  const part = (name: string, size: number) => ({ ...output(name, 'application/octet-stream'), size: size * MiB })
  const { check, links } = show('split-file', part('a', 129), part('b', 128), part('c', 64))
  expect(links()).not.toContain('zip')
  expect(links()).not.toContain('checksum')
  check(0)
  expect(links()).toContain('zip')
  expect(links()).toContain('checksum')
  check(2)
  expect(links()).not.toContain('file-lock')
  check(1); check(2)
  expect(links()).toContain('file-lock')
})

it('does not pass OCR text alone or carry unchecked PDFs and text with a selected PDF', () => {
  const { el, check, links } = show('ocr', output('first.pdf'), output('first.txt', 'text/plain'), output('last.pdf'))
  check(0); check(2)
  expect(links()).toEqual([])
  check(2)
  expect(links()).not.toContain('merge')
  expect(el.querySelector('.use-in .hint')?.textContent).toContain('PDFs')
  el.querySelector<HTMLAnchorElement>('.use-in a')!.click()
  expect(takePending().map(f => f.name)).toEqual(['last.pdf'])
})

it('only enables inspection after narrowing a protected batch to one PDF', () => {
  const { check, links } = show('protect', output('one.pdf'), output('two.pdf'))
  expect(links()).toEqual(['unlock'])
  check(0)
  expect(links().sort()).toEqual(['inspect', 'unlock'])
})

it('rejects unsafe and colliding names without changing the download, then accepts Unicode or Escape', () => {
  const { el, button } = show('split', output('draft.pdf'), output('Café.pdf'))
  const rename = button('Rename')
  const link = el.querySelector<HTMLAnchorElement>('.download')!
  rename.click()
  const input = el.querySelector<HTMLInputElement>('input[type=text]')!
  for (const attempt of ['', '..', 'secret/name', 'a:b', 'NUL', 'CAFÉ', 'cafe\u0301.pdf', '文'.repeat(90)]) {
    input.value = attempt
    button('Apply').click()
    const error = el.querySelector('[role=alert]')!.textContent
    expect(error).toBeTruthy()
    if (attempt) expect(error).not.toContain(attempt)
    expect(link.download).toBe('draft.pdf')
  }
  input.value = 'મારો દસ્તાવેજ.PDF'
  button('Apply').click()
  expect(document.activeElement).toBe(rename)
  expect(link.download).toBe('મારો દસ્તાવેજ.pdf')
  expect(link.getAttribute('href')).toBe('blob:result')
  rename.click()
  const again = el.querySelector<HTMLInputElement>('input[type=text]')!
  again.value = 'discard'
  again.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
  expect(link.download).toBe('મારો દસ્તાવેજ.pdf')
  expect(document.activeElement).toBe(rename)
})

it('keeps an extensionless result extensionless and lets Cancel discard the edit', () => {
  const { el, button } = show('unzip', output('README', 'application/octet-stream'))
  button('Rename').click()
  el.querySelector<HTMLInputElement>('input[type=text]')!.value = 'new.pdf'
  button('Apply').click()
  expect(el.querySelector('[role=alert]')!.textContent).toContain('without an extension')
  button('Cancel').click()
  expect(el.querySelector<HTMLAnchorElement>('.download')!.download).toBe('README')
  expect(document.activeElement).toBe(button('Rename'))
})

it.each(['rename', 'selection change'])('abandons a ZIP read on %s and revokes the replacement on selection change', async edit => {
  const create = vi.fn(() => 'blob:prepared')
  const revoke = vi.fn()
  vi.stubGlobal('URL', { createObjectURL: create, revokeObjectURL: revoke })
  const save = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {})
  const file = output('one.pdf')
  let release!: (bytes: ArrayBuffer) => void
  const read = new Promise<ArrayBuffer>(resolve => { release = resolve })
  vi.spyOn(file.blob, 'slice').mockReturnValueOnce({ arrayBuffer: () => read } as Blob)
  const { el, check, button } = show('split', file, output('two.pdf'))
  const zip = button('Download all (.zip)')
  zip.focus()
  zip.click()
  expect(zip.getAttribute('aria-disabled')).toBe('true')
  expect(document.activeElement).toBe(zip)
  zip.click()
  button('Select all').click()
  expect(zip.textContent).toBe('Preparing zip…')
  if (edit === 'rename') {
    button('Rename').click()
    el.querySelector<HTMLInputElement>('input[type=text]')!.value = 'new'
    button('Apply').click()
  } else check(1)
  expect(zip.hasAttribute('aria-disabled')).toBe(false)
  zip.click()
  release(new ArrayBuffer(3))
  await vi.waitFor(() => expect(save).toHaveBeenCalledTimes(1))
  expect(create).toHaveBeenCalledTimes(1)
  if (edit === 'selection change') {
    el.querySelectorAll<HTMLButtonElement>('button[aria-label^="Rename "]')[1]!.click()
    el.querySelector<HTMLInputElement>('input[type=text]')!.value = 'skipped'
    button('Apply').click()
    expect(revoke).not.toHaveBeenCalled()
    zip.click()
    expect(save).toHaveBeenCalledTimes(2)
  }
  check(0)
  expect(revoke).toHaveBeenCalledWith('blob:prepared')
  expect(zip.textContent).toBe('Download selected (.zip)')
})

it('explains the classic ZIP size limit before reading any part, then allows a smaller selection', async () => {
  const first = output('first.part001', 'application/octet-stream')
  const last = output('last.part002', 'application/octet-stream')
  const read = vi.spyOn(first.blob, 'slice')
  // Payload alone fits in 32 bits; the headers and directory push it over.
  Object.defineProperty(last.blob, 'size', { value: 0xffffffff - 100 })
  last.size = last.blob.size
  const { el, check, button } = show('split-file', first, last)
  const zip = button('Download all (.zip)')
  const error = el.querySelector('.zip-error')!
  zip.click()
  await vi.waitFor(() => expect(error.textContent).toMatch(/too large.*fewer files/))
  expect(read).not.toHaveBeenCalled()
  check(1)
  expect(error.textContent).toBe('')
  expect(zip.textContent).toBe('Download selected (.zip)')
  const save = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {})
  vi.stubGlobal('URL', { createObjectURL: () => 'blob:smaller' })
  zip.click()
  await vi.waitFor(() => expect(save).toHaveBeenCalledOnce())
})
