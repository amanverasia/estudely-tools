// @vitest-environment jsdom
import { readFileSync } from 'node:fs'
import { afterEach, expect, it, vi } from 'vitest'
import { type InputFile, type OutputFile, Task } from '../job/task'
import { setDirtyProbe } from '../lib/dirty'
import { LOCKED_REPORT } from '../lib/document-report'
import { MiB } from '../lib/file-limits'
import { setPending, takePending } from '../lib/handoff'
import type { Item } from '../tools/catalog'
import { defaults } from '../utilities/chains-model'
import { runChain } from '../utilities/chains-run'
import { rename } from '../utilities/files-data'
import { extractZip } from '../utilities/files-zip'
import { jsonOutput } from '../utilities/json-workbench-handoff'
import type { Run } from '../utilities/types'
import { results } from './results'
import { hasWorkspace, mountWorkspace } from './workspace'
import { maxFiles, maxMiB, workspaceChoices, WorkspaceFiles } from './workspace-files'
import { reviewFiles } from './workspace-preview'

const marker = 'ESDY-LEAK-7f3a9c'
const binary = 'application/octet-stream'
function result(name: string, type = 'text/plain', value: BlobPart = marker): OutputFile {
  const blob = new Blob([value], { type })
  return { name, type, blob, size: blob.size, url: 'blob:tool-owned' }
}
const pdf = (name: string) => result(name, 'application/pdf', '%PDF-')
const label = (el: Element, text: string) => [...el.querySelectorAll('button')].find(b => b.textContent === text)!
function show(source: Item['id'], outputs: OutputFile[], inputs?: (File | InputFile)[], notes?: string[]) {
  const ac = new AbortController()
  const { el } = results(outputs, { source, inputs, notes, signal: ac.signal })
  document.body.append(el)
  return { el, keep: label(el, 'Keep in workspace'), discard: () => { ac.abort(); el.remove() } }
}

let dispose: (() => void) | undefined
function mount() {
  const live = new Map<string, Blob>()
  let seq = 0
  vi.stubGlobal('URL', class extends URL {
    static createObjectURL(blob: Blob) {
      const url = `blob:workspace-${++seq}`
      live.set(url, blob)
      return url
    }
    static revokeObjectURL(url: string) { live.delete(url) }
  })
  dispose = mountWorkspace()
  const dialog = document.querySelector<HTMLDialogElement>('#workspace-dialog')!
  dialog.showModal = () => { dialog.open = true }
  dialog.close = () => { dialog.open = false; dialog.dispatchEvent(new Event('close')) }
  const trigger = document.querySelector<HTMLButtonElement>('.workspace-bar button')!
  return { dialog, live, trigger, close: () => label(dialog, 'Close').click() }
}

afterEach(() => {
  dispose?.()
  dispose = undefined
  setDirtyProbe(null)
  history.replaceState(null, '', '/')
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

it('requires mounting and a live, explicit opt-in; omits password-bearing code tools', () => {
  const file = result('note.txt')
  expect(show('case', [file]).keep).toBeUndefined()
  const { live } = mount()
  expect(show('wifi-qr', [result('wifi.png', 'image/png')]).keep).toBeUndefined()
  expect(show('read-qr', [result('value.txt')]).keep).toBeUndefined()
  const { discard, keep } = show('case', [file])
  discard()
  keep.click()
  expect(hasWorkspace()).toBe(false)
  expect(live.size).toBe(0)
})

function handoff(el: HTMLElement, id: string) {
  // Exercise the one-use slot without scheduling navigation in the next test.
  el.addEventListener('click', e => e.preventDefault(), { once: true })
  el.querySelector<HTMLAnchorElement>(`.use-in a[href="#/${id}"]`)!.click()
  return takePending()
}

function renameFiles(inputs: File[]) {
  const outputs = new Task().setOutputs(rename(inputs, 'file-', '', 1, 3))
  return show('rename', outputs, inputs)
}

it('excludes code payloads from the workspace after metadata inspection and image-to-PDF conversion', async () => {
  mount()
  const code = show('wifi-qr', [result('wifi.png', 'image/png')])
  const inputs = handoff(code.el, 'file-info')
  expect(show('file-info', [result('report.txt')], inputs).keep).toBeUndefined()
  const converted = show('images-to-pdf', [pdf('wifi.pdf')], await new Task().addFiles(handoff(code.el, 'images-to-pdf')))
  expect(converted.keep).toBeUndefined()
  expect(show('rename', [result('new.pdf', binary)], handoff(converted.el, 'rename')).keep).toBeUndefined()
  expect(hasWorkspace()).toBe(false)
})

it('preserves encoding restrictions on both sides of a rename and a workspace branch', () => {
  const { dialog } = mount()
  const converted = show('encoding', [result('notes.txt', binary)])
  const renamed = renameFiles(handoff(converted.el, 'rename'))
  expect(renamed.el.querySelector('a[href="#/word-count"]')).toBeNull()
  renamed.keep.click()
  for (const check of [false, true]) {
    if (check) for (const input of dialog.querySelectorAll('input')) input.click()
    expect(dialog.querySelector('a[href="#/word-count"], a[href="#/chains"]')).toBeNull()
    expect(dialog.querySelector('a[href="#/zip"]')).not.toBeNull()
  }
})

it('offers CSV conversion only for verified flat records after renaming directly or through a recipe', async () => {
  mount()
  for (const flat of [true, false]) {
    const output = jsonOutput(flat ? '[{"a":1}]' : '{"a":[]}', flat)
    const json = show('json-workbench', [{ ...output, blob: output.bytes, size: output.bytes.size, url: 'blob:json' }])
    const files = handoff(json.el, 'chains')
    const ctx = { files, signal: new AbortController().signal, text: '', ops: {} as Run['ops'],
      progress: vi.fn(), note: vi.fn(), detail: vi.fn() }
    const out = await runChain(ctx, [defaults('rename')])
    for (const renamed of [renameFiles(handoff(json.el, 'rename')), show('chains', new Task().setOutputs(out), files)]) {
      expect(!!renamed.el.querySelector('a[href="#/csv-json"]')).toBe(flat)
      expect(renamed.el.querySelector('a[href="#/json-workbench"]')).not.toBeNull()
    }
    const archive = await runChain(ctx, [defaults('rename'), defaults('zip')])
    const zipped = show('chains', new Task().setOutputs(archive), files)
    const inputs = handoff(zipped.el, 'unzip')
    const extracted = await extractZip({ ...ctx, files: inputs })
    const unpacked = show('unzip', new Task().setOutputs(extracted), inputs)
    expect(unpacked.el.querySelector('a[href="#/csv-json"]')).toBeNull()
    expect(unpacked.el.querySelector('a[href="#/json-workbench"]')).not.toBeNull()
  }
})

it('requires a complete ordered split even after batch rename', () => {
  mount()
  const parts = [1, 2, 3].map(n => result(`archive.part00${n}`, binary))
  const split = show('split-file', parts)
  const inputs = handoff(split.el, 'rename')
  for (const ordered of [inputs, inputs.slice(0, 2), [...inputs].reverse()]) {
    const renamed = renameFiles(ordered)
    expect(!!renamed.el.querySelector('a[href="#/join-files"]')).toBe(ordered === inputs)
  }
})

it('keeps the current subset and originals independently of the tool, without reusing its links', async () => {
  const { dialog, trigger, live, close } = mount()
  const input = { id: 'i', name: 'before.pdf', size: 3, bytes: new Uint8Array([1, 2, 3]), type: 'application/pdf' }
  const run = show('split', [pdf('one.pdf'), pdf('two.pdf')], [input])
  label(run.el, 'Select none').click()
  expect(run.keep.disabled).toBe(true)
  run.el.querySelectorAll<HTMLInputElement>('.result-files input')[1]!.click()
  label(run.el, 'Rename').click()
  run.el.querySelector<HTMLInputElement>('input[type=text]')!.value = 'not-kept'
  label(run.el, 'Apply').click()
  run.keep.click()
  input.bytes.fill(0)
  run.discard()
  expect(hasWorkspace()).toBe(true)
  expect(dialog.textContent).not.toContain('not-kept')
  expect([...dialog.querySelectorAll('bdi')].map(n => n.textContent)).toEqual(['before.pdf', 'two.pdf'])
  expect([...live.values()].map(blob => blob.type)).toEqual([binary, binary])
  expect(new Uint8Array(await [...live.values()][0]!.arrayBuffer())).toEqual(new Uint8Array([1, 2, 3]))
  close()
  expect(live.size).toBe(0)
  expect(dialog.querySelector('a')).toBeNull()
  trigger.click()
  expect(live.size).toBe(2)
  label(dialog, 'Remove').click()
  expect(live.size).toBe(1)
  expect(dialog.textContent).not.toContain('before.pdf')
  expect(document.activeElement).toBe(label(dialog, 'Remove'))
  label(dialog, 'Remove').click()
  expect(live.size).toBe(0)
  expect(hasWorkspace()).toBe(false)
})

it('distinguishes same-named runs, keeps an original only once and compares literal text safely', async () => {
  const { dialog, close } = mount()
  const input = new File(['old'], 'note.txt', { type: 'text/plain' })
  const payload = `<img src="/${marker}">`
  const run = show('case', [result('case.txt', 'text/plain', payload)], [input])
  run.keep.click()
  close()
  run.keep.click()
  expect(dialog.querySelectorAll('li input')).toHaveLength(2)
  close()
  run.discard()
  show('case', [result('case.txt', 'text/plain', 'NEW')], [input]).keep.click()
  expect(dialog.querySelectorAll('li input')).toHaveLength(3)
  dialog.querySelectorAll('input')[1]!.click()
  label(dialog, 'Compare').click()
  await vi.waitFor(() => expect(dialog.textContent).toContain('First difference: byte 1'))
  expect([...dialog.querySelectorAll('pre')].map(el => el.textContent)).toEqual([payload, 'NEW'])
  expect(dialog.querySelector('img')).toBeNull()
  dialog.querySelectorAll('input')[1]!.click()
  expect(dialog.textContent).not.toContain(marker)
})

it('rejects an entire over-budget addition without dropping earlier versions or reading large originals', () => {
  const { dialog, trigger, close } = mount()
  show('case', [result('kept.txt')]).keep.click()
  close()
  const large = new File(['x'], `${marker}.txt`)
  Object.defineProperty(large, 'size', { value: maxMiB * MiB })
  const slice = vi.spyOn(large, 'slice')
  const run = show('case', [result('other.txt')], [large])
  run.keep.click()
  expect(slice).not.toHaveBeenCalled()
  const message = run.el.querySelector('.workspace-keep [role=status]')!
  expect(message.textContent).toContain('64 MiB')
  expect(message.textContent).not.toContain(marker)
  expect(dialog.open).toBe(false)
  const many = show('split', Array.from({ length: maxFiles }, (_, i) => pdf(`${i}.pdf`)))
  many.keep.click()
  expect(many.el.querySelector('.workspace-keep [role=status]')?.textContent).toContain(`${maxFiles} files`)
  trigger.click()
  expect(dialog.querySelectorAll('bdi')).toHaveLength(1)
  expect(dialog.textContent).toContain('kept.txt')
  close()
  run.el.querySelector<HTMLInputElement>('.workspace-keep input')!.click()
  run.keep.click()
  expect(dialog.querySelectorAll('bdi')).toHaveLength(2)
})

it('checks before replacing live work, then hands off only chosen files even on a same-tool branch', async () => {
  const { dialog, live } = mount()
  history.replaceState(null, '', '#/case')
  const input = new File([marker], 'original.txt', { type: 'text/plain' })
  show('case', [result('case.txt')], [input]).keep.click()
  for (const check of dialog.querySelectorAll('input')) check.click()
  const branch = dialog.querySelector<HTMLAnchorElement>('a[href="#/case"]')!
  const changed = vi.fn(), handedOff = vi.fn()
  window.addEventListener('hashchange', changed)
  window.addEventListener('tools-workspace-handoff', handedOff)
  setDirtyProbe(() => true)
  const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false)
  branch.click()
  expect(takePending()).toEqual([])
  expect(dialog.open).toBe(true)
  expect(handedOff).not.toHaveBeenCalled()
  confirm.mockReturnValue(true)
  branch.click()
  expect(changed).toHaveBeenCalledOnce()
  expect(handedOff).toHaveBeenCalledOnce()
  const picked = takePending()
  expect(picked.map(f => f.name)).toEqual(['original.txt'])
  expect(await picked[0]!.text()).toBe(marker)
  expect(location.href).not.toContain(marker)
  expect(dialog.open).toBe(false)
  expect(live.size).toBe(0)
  expect(hasWorkspace()).toBe(true)
})

function targets(files: WorkspaceFiles) {
  const el = workspaceChoices(files.items)
  return [...el?.querySelectorAll('a') ?? []].map(a => a.hash.slice(2))
}

it('allows reassembly only in part order for one complete split, including after removal and re-keeping', () => {
  const files = new WorkspaceFiles()
  const parts = ['001', '002', '003'].map(n => result(`f.part${n}`, binary))
  files.keep('split-file', [], parts, parts.slice(1), false)
  expect(targets(files)).not.toContain('join-files')
  files.keep('split-file', [], parts, parts.slice(0, 1), false)
  expect(files.items.map(f => f.name)).toEqual(parts.map(f => f.name))
  expect(targets(files)[0]).toBe('join-files')
  files.remove(files.items[0]!.id)
  expect(targets(files)).not.toContain('join-files')
  const other = parts.map(f => result(f.name, binary))
  files.keep('split-file', [], other, other.slice(0, 1), false)
  expect(targets(files)).not.toContain('join-files')
})

it('retains protection flags including protected workflows, and makes keeping unprotected originals explicit', () => {
  const { dialog, close } = mount()
  const original = new File(['x'], 'unprotected.pdf', { type: 'application/pdf' })
  for (const source of ['protect', 'workflows'] as const) {
    show(source, [{ ...pdf('protected.pdf'), protected: source === 'workflows' }], [original]).keep.click()
    expect(dialog.textContent).not.toContain('unprotected.pdf')
    expect([...dialog.querySelectorAll('.use-in a')].map(a => a.getAttribute('href')).sort()).toEqual(['#/inspect', '#/unlock'])
    close()
  }
})

it.each(['unlock', 'inspect'] as const)('keeps a protected %s original separate from the readable result', async source => {
  const { dialog } = mount()
  const input = new File(['%PDF-'], 'locked.pdf', { type: 'application/pdf' })
  const output = source === 'unlock' ? pdf('readable.pdf') : result('report.txt')
  show(source, [output], [input], source === 'inspect' ? [LOCKED_REPORT] : []).keep.click()
  const [original, readable] = dialog.querySelectorAll('input')
  original!.click()
  expect(dialog.querySelector('.use-in')).toBeNull()
  readable!.click()
  expect([...dialog.querySelectorAll('.use-in a')].map(a => a.getAttribute('href')).sort()).toEqual(['#/inspect', '#/unlock'])
  label(dialog, 'Preview').click()
  await vi.waitFor(() => expect(dialog.textContent).toContain('Protected PDF'))
  expect(dialog.querySelector('canvas')).toBeNull()
})

it('keeps OCR sidecars out of handoffs and non-UTF-8 files out of UTF-8 editors', () => {
  const files = new WorkspaceFiles()
  const outputs = [pdf('scan.pdf'), result('scan.txt')]
  files.keep('ocr', [], outputs, outputs, false)
  expect(targets(files)).toContain('rotate')
  expect(targets(files)).not.toContain('word-count')
  files.remove(files.items[0]!.id)
  expect(targets(files)).toEqual([])
  const converted = [result('notes.txt', binary)]
  files.keep('encoding', [], converted, converted, false)
  expect(targets(files)).not.toContain('word-count')
  expect(targets(files)).not.toContain('chains')
  expect(targets(files)).toContain('zip')
  files.clear()
  const original = new File([new Uint8Array([0xff, 0xfe])], 'old.txt', { type: 'text/plain' })
  const utf8 = [result('converted.txt')]
  files.keep('encoding', [original], utf8, utf8, false)
  files.remove(files.items[1]!.id)
  expect(targets(files)).not.toContain('word-count')
  expect(targets(files)).not.toContain('chains')
})

it('rejects disguised markup and oversized images before decoding; does not interpret active formats', async () => {
  const mock = vi.fn()
  vi.stubGlobal('createImageBitmap', mock)
  const files = new WorkspaceFiles()
  const bad = new Uint8Array(40)
  bad.set([137, 80, 78, 71, 13, 10, 26, 10, 0, 0, 0, 13, 73, 72, 68, 82])
  const view = new DataView(bad.buffer)
  view.setUint32(16, 5000); view.setUint32(20, 5000)
  const markup = `<svg><image href="/${marker}"/></svg>`
  const outputs = [result('a.png', 'image/png', markup), result('b.png', 'image/png', bad),
    result('a.svg', 'image/svg+xml', markup), result('a.html', 'text/html', markup), result('a.pdf', 'application/pdf', markup)]
  files.keep('unzip', [], outputs, outputs, false)
  const root = document.createElement('div')
  for (const file of files.items) {
    await reviewFiles([file], root, new AbortController().signal, mock)
    expect(root.textContent).toContain('No preview')
    expect(root.textContent).not.toContain(marker)
  }
  expect(mock).not.toHaveBeenCalled()
})

it('releases a bitmap that arrives after the preview is discarded', async () => {
  const files = new WorkspaceFiles()
  const bytes = new Uint8Array(readFileSync('tests/fixtures/landscape.png'))
  const outputs = [result('sample.png', 'image/png', bytes)]
  files.keep('crop-image', [], outputs, outputs, false)
  let finish!: (image: { close: () => void }) => void
  const decode = vi.fn(() => new Promise(resolve => { finish = resolve }))
  vi.stubGlobal('createImageBitmap', decode)
  const root = document.createElement('div')
  const ac = new AbortController()
  const request = reviewFiles(files.items, root, ac.signal, vi.fn())
  await vi.waitFor(() => expect(decode).toHaveBeenCalledOnce())
  ac.abort()
  const close = vi.fn()
  finish({ close })
  await request
  await vi.waitFor(() => expect(close).toHaveBeenCalledOnce())
  expect(root.querySelector('canvas')).toBeNull()
})

it('destroys a workspace PDF document and cancels the pending page on discard', async () => {
  const files = new WorkspaceFiles()
  const outputs = [pdf('file.pdf')]
  files.keep('rotate', [], outputs, outputs, false)
  const ac = new AbortController()
  const getPage = vi.fn(() => new Promise(() => {})), destroy = vi.fn(async () => {})
  const openPdf = vi.fn(async () => ({ getPage, loadingTask: { destroy } }))
  const renderer = async () => ({ openPdf }) as unknown as typeof import('../lib/render')
  const root = document.createElement('div')
  const request = reviewFiles(files.items, root, ac.signal, renderer)
  await vi.waitFor(() => expect(getPage).toHaveBeenCalledOnce())
  expect(openPdf).toHaveBeenCalledWith(expect.any(Uint8Array), undefined, ac.signal)
  ac.abort()
  await request
  expect(destroy).toHaveBeenCalledOnce()
  expect(root.querySelector('figure')).toBeNull()
})

it.each(['clear', 'pagehide'])('disposes a late preview, links and pending files on %s; only explicit Clear all stops the tool', async action => {
  const { dialog, live } = mount()
  let resolve!: (bytes: ArrayBuffer) => void
  const pending = new Promise<ArrayBuffer>(done => { resolve = done })
  const record = result(`${marker}.txt`)
  const { keep, discard } = show('case', [record])
  keep.click()
  discard()
  const read = vi.spyOn(record.blob, 'slice').mockReturnValue({ arrayBuffer: () => pending } as Blob)
  setPending([new File(['x'], 'pending.txt')])
  const stop = vi.fn()
  window.addEventListener('tools-clear-workspace', stop)
  label(dialog, 'Preview').click()
  await vi.waitFor(() => expect(read).toHaveBeenCalled())
  if (action === 'clear') {
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false)
    label(dialog, 'Clear all').click()
    expect(stop).not.toHaveBeenCalled()
    expect(hasWorkspace()).toBe(true)
    confirm.mockReturnValue(true)
    label(dialog, 'Clear all').click()
  } else window.dispatchEvent(new Event('pagehide'))
  resolve(new TextEncoder().encode(marker).buffer)
  await pending
  expect(stop).toHaveBeenCalledTimes(action === 'clear' ? 1 : 0)
  expect(hasWorkspace()).toBe(false)
  expect(dialog.open).toBe(false)
  expect(live.size).toBe(0)
  expect(takePending()).toEqual([])
  expect(document.body.textContent).not.toContain(marker)
})
