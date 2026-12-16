// @vitest-environment jsdom
import { Blob as LocalBlob, File as LocalFile } from 'node:buffer'
import { createCanvas, loadImage } from '@napi-rs/canvas'
import { PDFDocument } from 'pdf-lib'
import { afterEach, expect, it, vi } from 'vitest'
import { inspectDocument } from '../lib/document-tools'
import { selectPages } from '../lib/pdf-ops'
import { accepts, utilities } from '../tools/catalog'
import applications from './applications'
import packet from './packet'
import type { Run, Setup } from './types'

afterEach(() => {
  document.body.replaceChildren()
  vi.useRealTimers()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

function fixture(setup: Setup, id: 'exam-pack' | 'packet') {
  const editor = new AbortController()
  const form = document.createElement('form')
  const options = document.createElement('div')
  form.append(options)
  document.body.append(form)
  const operation = setup({ id, options, text: document.createElement('textarea'), signal: editor.signal, changed: vi.fn() })
  operation.selection!([])
  return { editor, options, form, operation }
}
function button(el: Element, label: string) {
  return [...el.querySelectorAll('button')].find(b => b.textContent === label)!
}
function field(el: Element, label: string) {
  const control = [...el.querySelectorAll('label')].find(l => l.textContent === label)!.control
  return control as HTMLInputElement
}
function edit(field: HTMLInputElement | HTMLTextAreaElement, value: string) {
  field.value = value
  field.dispatchEvent(new Event('input', { bubbles: true }))
}

it('reviews and discards a draft, validates all parts before applying, and invalidates stale suggestions', async () => {
  const { editor, options, operation } = fixture(applications, 'exam-pack')
  const input = options.querySelector('textarea')!
  const preview = button(options, 'Preview requirements')
  const example = 'Photo: 230x245 px, PNG, 5–25 KB. Signature: 140x60px, 1-15 KB. Certificate: PDF mandatory max 750 KB'
  const width = field(options, 'Photo width (px)')
  const cert = field(options, 'Certificate PDF maximum KB')
  edit(input, example)
  preview.click()
  expect(width.value).toBe('413')
  expect(cert.value).toBe('500')
  await expect(operation.run({} as Run)).rejects.toThrow(/apply the pasted requirements/)
  button(options, 'Discard requirements').click()
  expect(input.value).toBe('')
  expect(width.value).toBe('413')
  edit(input, example)
  preview.click()
  edit(input, `${example}.`)
  expect(options.querySelector('.packet-review h3')).toBeNull()
  preview.click()
  const apply = button(options, 'Apply reviewed requirements')
  const [photo, signature] = options.querySelectorAll('.packet-review .packet-slot')
  edit(field(photo!, 'Proposed width (px)'), '240')
  edit(field(signature!, 'Proposed minimum KB'), '30')
  apply.click()
  expect(width.value).toBe('413')
  expect(options.querySelector('[role=alert]')?.textContent).toMatch(/maximum/)
  field(options, 'Use signature suggestions').click()
  apply.click()
  expect(width.value).toBe('240')
  expect(field(options, 'Photo height (px)').value).toBe('245')
  expect(field(options, 'PNG').checked).toBe(true)
  expect(field(options, 'Signature width (px)').value).toBe('300')
  expect(cert.value).toBe('750')
  expect(field(options, 'Require a certificate PDF').checked).toBe(true)
  expect(input.value).toBe('')
  for (const [instruction, required] of [['Certificates: not mandatory, PDF max 500 KB.', false],
    ['Required certificates: PDF, maximum 500 KB.', true]] as const) {
    edit(input, instruction)
    preview.click()
    expect(field(options, 'Require a certificate PDF').checked).toBe(!required)
    button(options, 'Apply reviewed requirements').click()
    expect(field(options, 'Require a certificate PDF').checked).toBe(required)
  }
  editor.abort()
})

it('keeps role assignments independent of duplicate names, swaps and removal without losing input focus', () => {
  const { editor, options, operation } = fixture(packet, 'packet')
  const files = [new File(['a'], 'dup.jpg'), new File(['b'], 'dup.jpg'), new File(['c'], 'proof.pdf')]
  operation.selection!([files[2]!, files[0]!, files[1]!])
  const [photo, signature, cert] = options.querySelectorAll('.packet-slot')
  const assigned = (slot: Element) => slot.querySelector('.packet-file summary')?.textContent
  expect(assigned(photo!)).toContain('2. dup.jpg')
  expect(assigned(cert!)).toContain('1. proof.pdf')
  const radio = field(photo!, '3. dup.jpg')
  radio.focus()
  radio.click()
  expect(document.activeElement).toBe(radio)
  expect(assigned(signature!)).toContain('2. dup.jpg')
  operation.selection!(files)
  expect(assigned(photo!)).toContain('2. dup.jpg')
  expect(assigned(signature!)).toContain('1. dup.jpg')
  button(signature!, 'Move role up').click()
  expect(options.querySelector('.packet-slot')).toBe(signature)
  expect(assigned(signature!)).toContain('1. dup.jpg')
  button(cert!, 'Remove role').click()
  expect(options.querySelector('[aria-live]')?.textContent).toContain('Extra: proof.pdf')
  button(options, 'Add document role').click()
  const last = options.querySelector('.packet-slot:last-child')!
  expect(assigned(last)).toContain('3. proof.pdf')
  expect(document.activeElement).toBe(field(last, 'Document role'))
  editor.abort()
})

it('reopens a corrected item only and discards that copy on reassignment', async () => {
  vi.stubGlobal('File', LocalFile)
  const decode = vi.fn(async () => ({ width: 413, height: 531, close() {} }))
  vi.stubGlobal('createImageBitmap', decode)
  const { editor, options, form, operation } = fixture(packet, 'packet')
  const jpeg = new Uint8Array(20480)
  jpeg.set([255, 216, 255])
  const files = [new File([jpeg], 'a.png', { type: 'image/png' }), new File([jpeg], 'b.jpg', { type: 'image/jpeg' })]
  operation.selection!(files)
  let report!: HTMLElement
  const ctx = { files, note: vi.fn(), detail: (el: HTMLElement) => { report = el }, progress: vi.fn(), signal: new AbortController().signal } as unknown as Run
  const initial = await operation.run(ctx)
  expect(initial).toHaveLength(1)
  expect(report.textContent).toContain('Mislabeled')
  expect(decode).toHaveBeenCalledTimes(2)
  let result!: ReturnType<typeof operation.run>
  form.addEventListener('submit', e => { e.preventDefault(); result = operation.run(ctx) })
  button(report, 'Correct file label and recheck').click()
  const copies = await result
  expect(copies.map(c => c.name)).toEqual(['a-corrected-1.jpg', 'packet-checklist.txt'])
  expect(report.textContent).not.toContain('Mislabeled')
  expect(decode).toHaveBeenCalledTimes(3)
  expect((await operation.run(ctx))[0]!.bytes).toBe(copies[0]!.bytes)
  field(options.querySelector('.packet-slot')!, '2. b.jpg').click()
  expect(await operation.run(ctx)).toHaveLength(1)
  editor.abort()
})

it('keeps same-named corrected files distinct and in sync with the report when roles move between fixes', async () => {
  vi.stubGlobal('File', LocalFile)
  vi.stubGlobal('Blob', LocalBlob)
  vi.stubGlobal('createImageBitmap', async () => ({ width: 100, height: 200, close() {} }))
  const { editor, options, form, operation } = fixture(packet, 'packet')
  const files = [1, 2].map(id => new File([new Uint8Array([255, 216, 255, id])], 'same.png', { type: 'image/png' }))
  operation.selection!(files)
  let report!: HTMLElement
  const ctx = { files, note: vi.fn(), detail: (el: HTMLElement) => { report = el }, progress: vi.fn(), signal: new AbortController().signal } as unknown as Run
  let run!: ReturnType<typeof operation.run>
  form.addEventListener('submit', event => { event.preventDefault(); run = operation.run(ctx) })
  const relabel = (role: string) => {
    button(report.querySelector(`article[aria-label="${role}"]`)!, 'Correct file label and recheck').click()
    return run
  }
  await operation.run(ctx)
  const [photo] = await relabel('Photograph')
  button(options.querySelector('.packet-slot')!, 'Move role down').click()
  await operation.run(ctx)
  const outputs = await relabel('Signature')
  expect(outputs.map(o => o.name)).toEqual(['same-corrected-2.jpg', 'same-corrected-1.jpg', 'packet-checklist.txt'])
  expect(outputs[1]!.bytes).toBe(photo!.bytes)
  const text = await (outputs[2]!.bytes as Blob).text()
  for (const [i, role] of ['Signature', 'Photograph'].entries()) {
    const name = `${role} · ${outputs[i]!.name}`
    expect(text).toContain(name)
    expect(report.querySelectorAll('h4')[i]!.textContent).toContain(name)
    expect(await (outputs[i]!.bytes as Blob).arrayBuffer()).toEqual(await files[1 - i]!.arrayBuffer())
  }
  editor.abort()
})

it('keeps pending ranges and framing across fixes, never relabels an already corrected PDF, and commits only a completed check', async () => {
  vi.stubGlobal('File', LocalFile)
  vi.stubGlobal('Blob', LocalBlob)
  vi.stubGlobal('createImageBitmap', async () => ({ width: 100, height: 200, close() {} }))
  const pdf = await PDFDocument.create()
  pdf.addPage([100, 200]); pdf.addPage([300, 400])
  const files = [
    new File([new Uint8Array([255, 216, 255])], 'photo.png', { type: 'image/png' }),
    new File(['GIF89a'], 'sig.gif', { type: 'image/gif' }),
    new File([new Uint8Array(await pdf.save())], 'wrong.jpg', { type: 'image/jpeg' }),
  ]
  const { editor, options, form, operation } = fixture(packet, 'packet')
  operation.selection!(files)
  const cert = options.querySelectorAll('.packet-slot')[2]!
  edit(field(cert, 'Minimum KB'), '100') // keep this slot actionable after selecting a page
  edit(field(cert, 'Maximum pages'), '1')
  let report!: HTMLElement
  const article = (role: string) => report.querySelector(`article[aria-label="${role}"]`)!
  const range = () => field(article('Certificates'), 'Pages to keep')
  const ops = { run: (name: string, [data, indices]: [Uint8Array, number[]]) =>
    name === 'selectPages' ? selectPages(data, indices) : inspectDocument(data) }
  let job = new AbortController()
  let interrupt = false
  const check = () => operation.run({
    files, ops, signal: job.signal, note: vi.fn(),
    detail(el: HTMLElement) { report?.remove(); report = el; document.body.append(report) },
    progress(message: string) { if (interrupt && message.startsWith('Checking document 2')) job.abort() },
  } as unknown as Run)
  let run!: ReturnType<typeof check>
  form.addEventListener('submit', event => { event.preventDefault(); run = check() })
  await check()
  edit(range(), '2')
  field(article('Signature'), 'Centre crop').click()
  button(article('Photograph'), 'Correct file label and recheck').click()
  await run
  expect(range().value).toBe('2')
  expect(field(article('Signature'), 'Centre crop').checked).toBe(true)
  button(article('Certificates'), 'Make PDF and recheck').click()
  const trimmed = (await run).find(o => o.type === 'application/pdf')!.bytes as Blob
  const selected = await PDFDocument.load(new Uint8Array(await trimmed.arrayBuffer()))
  expect(selected.getPageCount()).toBe(1)
  expect(selected.getPage(0).getWidth()).toBe(300)
  expect(article('Certificates').textContent).not.toContain('Correct file label')
  expect(range().value).toBe('2')
  button(cert, 'Move role up').click()
  button(cert, 'Move role up').click()
  await check()
  expect(range().value).toBe('2')
  edit(range(), '1')
  interrupt = true
  button(article('Certificates'), 'Make PDF and recheck').click()
  await expect(run).rejects.toMatchObject({ name: 'AbortError' })
  interrupt = false
  job = new AbortController()
  const next = await check()
  expect(next[0]!.bytes).toBe(trimmed)
  expect(range().value).toBe('1')
  editor.abort()
})

function kitFixture() {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
  vi.stubGlobal('File', LocalFile)
  vi.stubGlobal('Blob', LocalBlob)
  const decoded: Blob[] = []
  vi.stubGlobal('createImageBitmap', async (blob: Blob) => {
    decoded.push(blob)
    const image = await loadImage(Buffer.from(await blob.arrayBuffer()))
    return Object.assign(image, { close() {} })
  })
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(function (this: HTMLCanvasElement) {
    const canvas = createCanvas(this.width, this.height)
    return canvas.getContext('2d') as unknown as CanvasRenderingContext2D
  })
  const { editor, operation, options } = fixture(applications, 'exam-pack')
  const original = createCanvas(80, 120)
  original.getContext('2d').fillRect(0, 0, 40, 80)
  const files = ['a.png', 'b.png'].map(name => new File([new Uint8Array(original.toBuffer('image/png'))], name, { type: 'image/png' }))
  operation.selection!(files)
  return { editor, operation, options, files, decoded }
}

it('counts only certificate images and refuses oversized originals and replacements before any certificate read', async () => {
  const { editor, operation, options, files } = kitFixture()
  const kit = utilities.find(tool => tool.id === 'exam-pack')!
  // Stop at the first whole-file read in the admitted case; building a
  // 300-page PDF is unnecessary to exercise this boundary.
  const read = vi.fn(async () => { throw new Error('Reached certificate read') })
  const proof = (name: string) => Object.assign(new File(['x'], name), { arrayBuffer: read })
  const images = Array.from({ length: 301 }, (_, i) => proof(`${i}.png`))
  const pdf = proof('proof.pdf')
  const allowed = [pdf, ...files, ...images.slice(1)]
  const over = [...allowed, images[0]!]
  const run = (selection: File[]) => operation.run({ files: selection, text: '', signal: editor.signal,
    note: vi.fn(), detail: vi.fn(), progress: vi.fn(), ops: {} as Run['ops'] })
  const error = /301 certificate images.*300 or fewer/
  operation.selection!(over)
  expect(accepts(kit, over)).toBe(false)
  expect(operation.validate!()).toMatch(error)
  await expect(run(over)).rejects.toThrow(error)
  expect(read).not.toHaveBeenCalled()
  operation.selection!(allowed)
  expect(accepts(kit, allowed)).toBe(true)
  expect(operation.validate!()).toBeUndefined()
  await expect(run(allowed)).rejects.toThrow('Reached certificate read')
  expect(read).toHaveBeenCalledOnce()
  read.mockClear()

  const picker = field(options, 'Replacement certificates')
  const replace = (files: File[]) => {
    Object.defineProperty(picker, 'files', { configurable: true, value: files })
    picker.dispatchEvent(new Event('change'))
  }
  replace([pdf, ...images])
  expect(operation.validate!()).toMatch(error)
  await expect(run(allowed)).rejects.toThrow(error)
  expect(read).not.toHaveBeenCalled()
  replace([pdf, ...images.slice(1)])
  expect(operation.validate!()).toBeUndefined()
  await expect(run(allowed)).rejects.toThrow('Reached certificate read')
  expect(read).toHaveBeenCalledOnce()
  editor.abort()
})

it('retains untouched kit outputs by identity but decodes their actual bytes again after an edit', async () => {
  const { editor, operation, options, files, decoded } = kitFixture()
  let report!: HTMLElement
  const ctx = { files, note: vi.fn(), detail: (el: HTMLElement) => { report = el }, progress: vi.fn(), signal: new AbortController().signal } as unknown as Run
  const first = await operation.run(ctx)
  expect(report.textContent).toContain('Actual: 413 × 531 px')
  expect(report.textContent).toContain('Actual: 300 × 100 px')
  decoded.length = 0
  edit(field(options, 'Signature width (px)'), '250')
  const second = await operation.run(ctx)
  expect(second[0]!.bytes).toBe(first[0]!.bytes)
  expect(second[1]!.bytes).not.toBe(first[1]!.bytes)
  expect(decoded).not.toContain(files[0])
  expect(decoded).toContain(files[1])
  expect(decoded.filter(b => b.type === 'image/jpeg')).toHaveLength(2)
  expect(report.textContent).toContain('Actual: 250 × 100 px')
  expect(report.textContent).toContain(`Actual: ${(second[1]!.bytes as Blob).size} bytes`)
  editor.abort()
})
