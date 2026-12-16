// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { localizeView } from '../i18n/view'
import { MiB } from '../lib/file-limits'
import { clearPending, takePending } from '../lib/handoff'
import { hasWorkspace, mountWorkspace } from '../ui/workspace'
import { previewFile } from '../ui/workspace-preview'
import { homeView } from './home'

const getDocument = vi.hoisted(() => vi.fn())
vi.mock('pdfjs-dist', () => ({ getDocument, GlobalWorkerOptions: {}, PasswordResponses: { INCORRECT_PASSWORD: 2 } }))

const marker = 'ESDY-LEAK-7f3a9c'
const text = (value: string, name = 'same.txt') => new File([value], name, { type: 'text/plain' })
const pdf = () => new File(['%PDF-'], 'same.pdf', { type: 'application/pdf' })
let root: HTMLElement
let dialog: HTMLDialogElement
let dispose: () => void
let unmount: () => void

beforeEach(() => {
  root = document.createElement('main')
  document.body.append(root)
  unmount = mountWorkspace()
  dispose = homeView(root)
  dialog = root.querySelector<HTMLDialogElement>('.home-preview')!
  dialog.showModal = () => { dialog.open = true }
  dialog.close = () => { dialog.open = false; dialog.dispatchEvent(new Event('close')) }
  // Exercise the same-tab slot without triggering jsdom navigation.
  dialog.addEventListener('click', e => { if ((e.target as Element).closest('a')) e.preventDefault() })
})

afterEach(() => {
  dispose()
  unmount()
  clearPending()
  document.body.replaceChildren()
  document.documentElement.lang = 'en'
  getDocument.mockReset()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

function choose(files: File[]) {
  const input = root.querySelector<HTMLInputElement>('.drop input')!
  Object.defineProperty(input, 'files', { value: files, configurable: true })
  input.dispatchEvent(new Event('change'))
}
async function expand() {
  root.querySelector('summary')!.click()
  await vi.waitFor(() => expect(root.querySelector('.drop-selection li')).not.toBeNull())
}
function start(index = 0) {
  const trigger = root.querySelectorAll<HTMLButtonElement>('[data-act="preview"]')[index]!
  trigger.focus()
  trigger.click()
  return trigger
}
const button = (name: string) => [...dialog.querySelectorAll('button')].find(b => b.textContent === name)!
const link = (id: string) => dialog.querySelector<HTMLAnchorElement>(`a[href="#/${id}"]`)!
const status = () => dialog.querySelector('[role=status]')!.textContent
const shown = (copy: string) => vi.waitFor(() => expect(dialog.textContent).toContain(copy))

it('uses only metadata until a deliberate preview, then reads a literal, code-point-safe 4 KiB excerpt of just that file', async () => {
  const prefix = `<img src="/${marker}">`.padEnd(4095, '.')
  const first = text('one'), second = new File([`${prefix}€after`], 'table.csv')
  const untouched = vi.spyOn(first, 'slice'), slice = vi.spyOn(second, 'slice'), full = vi.spyOn(second, 'arrayBuffer')
  const drop = new Event('drop', { bubbles: true, cancelable: true })
  Object.defineProperty(drop, 'dataTransfer', { value: { types: ['Files'], files: [first, second] } })
  root.dispatchEvent(drop)
  await expand()
  expect(slice).not.toHaveBeenCalled()
  const trigger = start(1)
  expect(document.activeElement).toBe(button('Close'))
  await shown('First 4 KiB only.')
  expect(dialog.textContent).toContain(`text/csv · ${second.size} bytes`)
  expect(dialog.querySelector('pre')?.textContent).toBe(prefix)
  expect(dialog.querySelector('img, object, iframe')).toBeNull()
  expect(untouched).not.toHaveBeenCalled()
  expect(full).not.toHaveBeenCalled()
  expect(slice).toHaveBeenCalledExactlyOnceWith(0, 4096)
  expect(link('csv-editor')).not.toBeNull()
  expect(hasWorkspace()).toBe(false)
  dialog.dispatchEvent(new Event('cancel', { cancelable: true }))
  expect(document.activeElement).toBe(trigger)
  expect(dialog.textContent).not.toContain(marker)
  expect(root.querySelectorAll('.drop-selection li')).toHaveLength(2)
  expect(takePending()).toEqual([])
})

it('preserves literal names and text during interface translation, including a pasted file and a pasted draft', async () => {
  const paste = new Event('paste', { bubbles: true, cancelable: true })
  Object.defineProperty(paste, 'clipboardData', { value: { files: [text('Page 123', 'Run')], getData: () => '' } })
  root.dispatchEvent(paste)
  const view = localizeView(root)
  try {
    start()
    await shown('Page 123')
    for (const lang of ['hi', 'gu', 'en']) {
      document.documentElement.lang = lang
      view.refresh()
      expect(dialog.querySelector('pre')?.textContent).toBe('Page 123')
      expect(dialog.querySelector('bdi')?.textContent).toBe('Run')
      expect(dialog.querySelector('button')?.textContent === 'Close').toBe(lang === 'en')
    }
    button('Close').click()
    const draft = root.querySelector('textarea')!
    draft.value = 'Clear'
    draft.dispatchEvent(new Event('input'))
    start()
    await vi.waitFor(() => expect(dialog.querySelector('pre')?.textContent).toBe('Clear'))
    document.documentElement.lang = 'hi'
    view.refresh()
    expect(dialog.querySelector('pre')?.textContent).toBe('Clear')
    link('word-count').click()
    expect(await takePending()[0]!.text()).toBe('Clear')
  } finally { view.dispose() }
})

it('distinguishes duplicate names and carries either the current original or the whole reordered selection exactly once', async () => {
  const a = text('first'), b = text('second')
  choose([a, b, a])
  await expand()
  root.querySelectorAll<HTMLButtonElement>('[data-act="up"]')[1]!.click()
  const trigger = start(1)
  await shown('first')
  expect(dialog.textContent).toContain('File 2 of 3')
  button('Previous file').click()
  await shown('second')
  const one = link('word-count')
  one.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, ctrlKey: true }))
  expect(takePending()).toEqual([])
  one.click()
  const single = takePending()
  expect(single).toHaveLength(1)
  expect(single[0]).toBe(b)
  button('Close').click()
  expect(document.activeElement).toBe(trigger)
  one.click()
  expect(takePending()).toEqual([])
  start(2)
  await shown('first')
  link('zip').click()
  dispose()
  const all = takePending()
  expect(all).toHaveLength(3)
  expect(all[0]).toBe(b)
  expect(all[1]).toBe(a)
  expect(all[2]).toBe(a)
  expect(takePending()).toEqual([])
})

it('offers the compatible subset in selection order, without reading non-previewed files or exceeding destination limits', async () => {
  const a = pdf(), b = pdf(), other = text('not a PDF')
  Object.defineProperty(a, 'size', { value: 300 * MiB })
  const slice = vi.spyOn(a, 'slice'), read = vi.spyOn(b, 'arrayBuffer')
  choose([a, other, b])
  await expand()
  start()
  await shown('16 MiB')
  expect(slice).not.toHaveBeenCalled()
  expect(read).not.toHaveBeenCalled()
  expect(dialog.textContent).toContain('Matching PDFs (2)')
  expect(link('zip')).toBeNull()
  link('merge').click()
  const pair = takePending()
  expect(pair).toHaveLength(2)
  expect(pair[0]).toBe(a)
  expect(pair[1]).toBe(b)
})

it.each(['password', 'permissions'])('recognises %s protection, omits editing actions and never solicits a password', async kind => {
  const destroy = vi.fn(async () => {})
  const getPage = vi.fn()
  getDocument.mockImplementationOnce(() => ({
    promise: kind === 'password' ? Promise.reject({ name: 'PasswordException', code: 1, message: marker })
      : Promise.resolve({ getPermissions: async () => [], getPage, loadingTask: { destroy } }),
    destroy,
  }))
  const file = pdf()
  choose([file])
  start()
  await shown('Protected PDF')
  expect(dialog.textContent).not.toContain(marker)
  expect(dialog.querySelector('input, canvas')).toBeNull()
  expect(getPage).not.toHaveBeenCalled()
  expect(destroy).toHaveBeenCalledOnce()
  expect(getDocument.mock.calls[0]![0]).toMatchObject({
    password: undefined, verbosity: 0, maxImageSize: 16_777_216, stopAtErrors: true,
    canvasMaxAreaInBytes: 4 * MiB, useWorkerFetch: false,
  })
  expect([...dialog.querySelectorAll('a')].map(a => a.hash)).toEqual(['#/unlock', '#/inspect'])
  link('unlock').click()
  expect(takePending()[0]).toBe(file)
})

it('leaves a known locked namesake out of a later Merge and forgets that position when the selection changes', async () => {
  const first = pdf(), locked = pdf(), last = pdf()
  getDocument.mockImplementationOnce(() => ({
    promise: Promise.reject({ name: 'PasswordException', code: 1 }), destroy: async () => {},
  }))
  Object.defineProperty(first, 'size', { value: 17 * MiB })
  choose([first, locked, last])
  await expand()
  start(1)
  await shown('Protected PDF')
  button('Close').click()
  start()
  await shown('Matching PDFs (2)')
  link('merge').click()
  const matching = takePending()
  expect(matching[0]).toBe(first)
  expect(matching[1]).toBe(last)
  choose([first, last])
  start()
  await shown('All selected files (2)')
  expect(link('merge')).not.toBeNull()
  expect(getDocument).toHaveBeenCalledOnce()
})

it('does not load the PDF body when the viewer module is unavailable offline', async () => {
  const blob = pdf()
  const body = vi.spyOn(blob, 'arrayBuffer')
  const result = await previewFile({ blob, type: blob.type, name: blob.name }, new AbortController().signal,
    async () => { throw new Error(marker) })
  expect(result).toMatchObject({ kind: 'renderer', message: expect.stringContaining('offline') })
  expect(result).not.toHaveProperty('content')
  expect(body).not.toHaveBeenCalled()
})

it('explains unsupported, oversized and unreadable files without interpreting markup, decoding a large image or surfacing errors', async () => {
  const decode = vi.fn()
  vi.stubGlobal('createImageBitmap', decode)
  const png = new Uint8Array(33)
  png.set([137, 80, 78, 71, 13, 10, 26, 10, 0, 0, 0, 13, 73, 72, 68, 82])
  const view = new DataView(png.buffer)
  view.setUint32(16, 5000); view.setUint32(20, 5000)
  const unreadable = text('bad')
  vi.spyOn(unreadable, 'slice').mockImplementation(() => { throw new Error(marker) })
  const cases: [File, string][] = [
    [new File([`<svg>${marker}</svg>`], 'bad.svg', { type: 'image/svg+xml' }), 'file type'],
    [new File([png], 'huge.png'), '16,384 pixels'],
    [new File([new Uint8Array([255])], 'bad.json'), 'UTF-8'],
    [new File([`<svg>${marker}</svg>`], 'bad.jpg'), 'expected format'],
    [unreadable, 'expected format'],
    [text(''), 'empty'],
  ]
  for (const [file, reason] of cases) {
    choose([file])
    start()
    await vi.waitFor(() => expect(status()).toContain(reason))
    expect(dialog.textContent).not.toContain(marker)
    expect(dialog.querySelector('svg, img, pre, canvas')).toBeNull()
    link('file-info').click()
    expect(takePending()[0]).toBe(file)
    button('Close').click()
  }
  expect(decode).not.toHaveBeenCalled()
  expect(getDocument).not.toHaveBeenCalled()
})

it('cancels a slow PDF render on switch, keeps only the new preview, and releases completed canvases on close', async () => {
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({} as CanvasRenderingContext2D)
  let finish!: () => void
  const pending = new Promise<void>(done => { finish = done })
  const cancel = vi.fn(), destroy = vi.fn(async () => {})
  const render = vi.fn(({ canvas }: { canvas: HTMLCanvasElement }) => ({ promise: pending, cancel, canvas }))
  const page = { getViewport: () => ({ width: 500, height: 750 }), render, cleanup: vi.fn() }
  getDocument.mockReturnValue({ promise: Promise.resolve({
    getPermissions: async () => null, getPage: async () => page, numPages: 3, loadingTask: { destroy },
  }), destroy })
  choose([pdf(), text('safe')])
  await expand()
  const trigger = start()
  await vi.waitFor(() => expect(render).toHaveBeenCalledOnce())
  const first = render.mock.calls[0]![0].canvas
  button('Next file').click()
  await shown('safe')
  expect(cancel).toHaveBeenCalledOnce()
  expect(destroy).toHaveBeenCalledOnce()
  expect([first.width, first.height]).toEqual([0, 0])
  finish()
  await pending
  expect(dialog.querySelector('canvas')).toBeNull()
  expect(dialog.querySelector('pre')?.textContent).toBe('safe')
  button('Previous file').click()
  await shown('Page 1 of 3')
  expect(dialog.textContent).toContain('500 × 750 pt')
  expect(destroy).toHaveBeenCalledTimes(2)
  const canvas = dialog.querySelector('canvas')!
  expect(canvas.height).toBe(640)
  button('Close').click()
  expect([canvas.width, canvas.height]).toEqual([0, 0])
  expect(document.activeElement).toBe(trigger)
})

it.each(['replace', 'clear', 'pagehide', 'dispose'])('discards an unfinished read on %s', async action => {
  const file = text(marker)
  let finish!: (value: ArrayBuffer) => void
  const pending = new Promise<ArrayBuffer>(resolve => { finish = resolve })
  const read = vi.spyOn(file, 'slice').mockReturnValue({ arrayBuffer: () => pending } as Blob)
  choose([file])
  start()
  await vi.waitFor(() => expect(read).toHaveBeenCalledOnce())
  if (action === 'replace') choose([text('fresh')])
  else if (action === 'clear') root.querySelector<HTMLButtonElement>('.clear-btn')!.click()
  else if (action === 'pagehide') window.dispatchEvent(new Event('pagehide'))
  else dispose()
  expect(dialog.open).toBe(false)
  finish(new TextEncoder().encode(marker).buffer)
  await pending
  if (action === 'replace') { start(); await shown('fresh') }
  else expect(dialog.querySelector('a, pre, canvas')).toBeNull()
  expect(dialog.textContent).not.toContain(marker)
  expect(takePending()).toEqual([])
})
