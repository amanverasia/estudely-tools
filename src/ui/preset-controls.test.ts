// @vitest-environment jsdom
import { Blob as LocalBlob, File as LocalFile } from 'node:buffer'
import { afterEach, expect, it, vi } from 'vitest'
import type { InputFile } from '../job/task'
import { presetLimit } from '../lib/presets'
import workflows from '../tools/defs/workflows'
import applications from '../utilities/applications'
import packet from '../utilities/packet'

const marker = 'ESDY-LEAK-7f3a9c'
const image: InputFile = { name: `${marker}.png`, id: 'one', type: 'image/png', bytes: new Uint8Array(), size: 0 }
const pdf: InputFile = { ...image, name: 'other.pdf', id: 'two', type: 'application/pdf', pageCount: 3 }
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals() })

function button(root: Element, label: string) {
  return [...root.querySelectorAll('button')].find(b => (b.getAttribute('aria-label') ?? b.textContent.replace(/^\+ /, '')) === label)!
}
function field(root: Element, label: string) {
  return [...root.querySelectorAll('label')].find(l => l.textContent === label)!.control as HTMLInputElement
}
function change(input: HTMLInputElement, value: string) {
  input.value = value
  input.dispatchEvent(new Event('input', { bubbles: true }))
}
const dialog = () => document.querySelector<HTMLDialogElement>('dialog.preset-review')!
function edit(index: number) {
  const details = dialog().querySelectorAll('li')[index]!.querySelector('details')!
  details.open = true
  details.dispatchEvent(new Event('toggle'))
  return details
}

function setup(id: 'exam-pack' | 'packet' | 'workflows') {
  const downloads: Blob[] = []
  const revoke = vi.fn()
  vi.stubGlobal('Blob', LocalBlob)
  vi.stubGlobal('URL', { createObjectURL: (blob: Blob) => `blob:${downloads.push(blob)}`, revokeObjectURL: revoke })
  const save = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {})
  const ac = new AbortController()
  const form = document.createElement('form')
  const options = document.createElement('div')
  form.append(options)
  document.body.append(form)
  const changed = vi.fn()
  const submit = vi.fn()
  form.addEventListener('input', changed)
  form.addEventListener('change', changed)
  form.addEventListener('submit', submit)
  const editor = { options, changed, text: document.createElement('textarea'), signal: ac.signal }
  const workflow = id === 'workflows' ? workflows.form({ files: [image, pdf], signal: ac.signal }) : undefined
  if (workflow) options.append(workflow.el)
  const operation = id === 'workflows' ? undefined : (id === 'packet' ? packet : applications)({ ...editor, id })
  const picker = form.querySelector<HTMLInputElement>('input[aria-label="Preset JSON"]')!
  function pick(file?: { size: number; arrayBuffer(): Promise<ArrayBuffer> }) {
    Object.defineProperty(picker, 'files', { configurable: true, value: file ? [file] : [] })
    picker.dispatchEvent(new Event('input', { bubbles: true }))
    picker.dispatchEvent(new Event('change', { bubbles: true }))
  }
  async function load(text: string) {
    pick(new LocalFile([text], `${marker}.json`))
    await vi.waitFor(() => expect(dialog()?.open).toBe(true))
  }
  async function download() {
    button(options, 'Export preset').click()
    expect(save).toHaveBeenCalledTimes(downloads.length)
    const content = await downloads.at(-1)!.text()
    expect(content).not.toContain(marker)
    expect(options.querySelector('.preset-controls')!.textContent).not.toContain(marker)
    return content
  }
  return { ac, options, changed, submit, workflow, operation, download, load, pick, revoke }
}

it('exports PDF choices without reading a password, range, custom outline or watermark; requests all four afresh', async () => {
  const { ac, options, changed, submit, workflow, download, load, revoke } = setup('workflows')
  const applied = vi.fn()
  options.addEventListener('workflow-preset-applied', applied)
  field(options, 'Scan photos').click()
  field(options, 'Whole photo').click()
  button(options, 'Study notes').click()
  for (const step of ['Rotate pages', 'Deskew scans', 'Resize pages', 'Watermark', 'Compress', 'Add password']) button(options, step).click()
  field(options, 'A5').click()
  field(options, 'Landscape').click()
  field(options, 'Custom').click()
  change(field(options, 'Custom target (KB)'), '327')
  field(options, 'High').click()
  field(options, '72 dpi').click()
  field(options, 'Gujarati').click()
  field(options, 'Custom bookmarks').click()
  change(field(options, 'Bookmark list'), `1 ${marker}`)
  change(field(options, 'Watermark text'), marker)
  change(field(options, 'Pages to rotate'), '2, 4')
  const original = field(options, 'Password')
  change(original, marker)
  button(options, 'Show').click()
  const text = await download()
  expect(text).not.toContain('2, 4')
  expect(JSON.parse(text).entries.at(-1)).toEqual({ kind: 'protect', options: {} })
  expect(original.value).toBe(marker)
  changed.mockClear()
  await load(text)
  expect(dialog().textContent).toContain('Enter a new password')
  expect(dialog().textContent).toContain('Enter a new page range')
  expect(dialog().textContent).not.toContain(marker)
  const resize = [...dialog().querySelectorAll('li')].findIndex(li => li.textContent.includes('Resize pages'))
  field(edit(resize), 'US Letter').click()
  dialog().dispatchEvent(new Event('cancel', { cancelable: true }))
  expect(changed).not.toHaveBeenCalled()
  expect(applied).not.toHaveBeenCalled()
  expect(original.value).toBe(marker)
  expect(field(options, 'A5').checked).toBe(true)
  expect(document.activeElement).toBe(button(options, 'Import preset'))

  await load(text)
  button(dialog(), 'Apply preset').click()
  expect(applied).toHaveBeenCalledOnce()
  expect(submit).not.toHaveBeenCalled()
  expect(original.value).toBe('')
  for (const label of ['Password', 'Watermark text', 'Bookmark list', 'Pages to rotate']) {
    expect(field(options, label).value).toBe('')
    expect(field(options, label).closest('[hidden]')).toBeNull()
  }
  expect(() => workflow!.read()).toThrow(/Pages to rotate/)
  change(field(options, 'Pages to rotate'), '1, 3')
  change(field(options, 'Bookmark list'), '1 New')
  change(field(options, 'Watermark text'), 'SAMPLE')
  expect(() => workflow!.read()).toThrow(/Enter a password/)
  change(field(options, 'Password'), 'fresh')
  change(field(options, 'Confirm password'), 'fresh')
  const plan = workflow!.read()
  expect(plan.sources.scan?.perspective).toBe('full')
  expect(plan.steps.map(s => s.kind)).toEqual(['rotate', 'deskew', 'ocr', 'resize', 'bookmarks', 'numbers', 'watermark', 'compress', 'protect'])
  expect(plan.steps[0]!.options).toMatchObject({ indices: [0, 2] })
  expect(plan.steps[2]!.options).toMatchObject({ language: 'guj' })
  expect(plan.steps[3]!.options).toMatchObject({ width: 595.276, height: 419.528 })
  expect(plan.steps[7]!.options).toMatchObject({ target: 327 * 1024, quality: 0.85, maxDpi: 72 })
  ac.abort()
  expect(revoke).toHaveBeenCalledWith('blob:1')
})

it('treats the whole exam draft as one transaction, preserving edits and approval until Apply', async () => {
  const { options, ac, download, load, pick, changed, submit } = setup('exam-pack')
  const [photo, signature] = options.querySelectorAll('.application-step')
  const width = field(options, 'Photo width (px)')
  const paste = field(options, 'Paste requirements (optional)')
  const signed = field(options, 'If a certificate is signed, continue even though its signature will no longer be valid.')
  change(width, '210')
  field(photo!, 'Fit both KB limits').click()
  field(photo!, 'Under (<)').click()
  field(signature!, 'Exact bytes').click()
  change(field(signature!, 'Maximum bytes'), '18234')
  field(options, 'Require a certificate PDF').click()
  signed.checked = true
  change(paste, `Photo: 210x230 pixels ${marker}`)
  button(options, 'Preview requirements').click()
  const text = await download()
  expect(text).not.toMatch(/signed|approval|consent|requirements|crop/i)
  change(width, '318')
  button(options, 'Preview requirements').click()
  changed.mockClear()
  pick()
  pick(new LocalFile([`{${marker}`], `${marker}.json`))
  await vi.waitFor(() => expect(options.querySelector('.preset-controls [role=status]')!.textContent).toContain('Choose a JSON preset'))
  expect(dialog()).toBeNull()
  await load(text)
  expect(dialog().textContent).toContain('20480–49999 bytes')
  expect(dialog().textContent).toContain('18234 bytes')
  const first = edit(0)
  change(field(first, 'Image width (px)'), '251')
  const cert = edit(2)
  change(field(cert, 'Minimum size'), '501')
  expect(cert.closest('li')!.querySelector('.notice')!.textContent).toMatch(/maximum/)
  button(dialog(), 'Apply preset').click()
  expect(dialog().querySelector('[role=alert]')!.textContent).toMatch(/maximum/)
  expect(width.value).toBe('318')
  expect(changed).not.toHaveBeenCalled()
  expect(signed.checked).toBe(true)
  expect(paste.value).toContain(marker)
  expect(options.querySelector('.packet-review h3')).not.toBeNull()
  change(field(cert, 'Minimum size'), '0')
  button(dialog(), 'Apply preset').click()
  expect(dialog()).toBeNull()
  expect(width.value).toBe('251')
  expect(signed.checked).toBe(false)
  expect(paste.value).toBe('')
  expect(options.querySelector('.packet-review h3')).toBeNull()
  expect(changed).toHaveBeenCalledTimes(3)
  expect(submit).not.toHaveBeenCalled()
  ac.abort()
})

it('keeps packet files and rule order, never custom names or assignments, and leaves the roles intact on Cancel', async () => {
  const { options, ac, operation, download, load, changed } = setup('packet')
  operation!.selection!([new File([], `${marker}.jpg`, { type: 'image/jpeg' }), new File([], 'cert.pdf', { type: 'application/pdf' })])
  const slots = () => options.querySelectorAll('.packet-slot')
  change(field(slots()[0]!, 'Document role'), marker)
  change(field(slots()[2]!, 'Page width (mm)'), '210.5')
  change(field(slots()[2]!, 'Maximum pages'), '3')
  field(slots()[2]!, 'KB (1,000 bytes)').click()
  button(slots()[2]!, 'Move role up').click()
  const text = await download()
  expect(text).not.toContain('cert.pdf')
  expect(JSON.parse(text).entries[0].options.role).toBe('Document')
  button(slots()[1]!, 'Remove role').click()
  changed.mockClear()
  await load(text)
  expect(dialog().textContent).toContain('210.5 × any mm')
  expect(dialog().textContent).toContain('1–3 pages')
  button(dialog(), 'Cancel import').click()
  expect(changed).not.toHaveBeenCalled()
  expect(slots()).toHaveLength(2)
  expect(field(slots()[0]!, 'Document role').value).toBe(marker)
  await load(text)
  button(dialog(), 'Apply preset').click()
  expect(changed).toHaveBeenCalledOnce()
  expect(slots()).toHaveLength(3)
  expect(field(slots()[0]!, 'Document role').value).toBe('Document 1')
  expect(slots()[0]!.querySelector('.packet-file summary')!.textContent).toContain(`${marker}.jpg`)
  expect(slots()[1]!.querySelector('.packet-file summary')!.textContent).toContain('cert.pdf')
  expect(field(slots()[1]!, 'Page width (mm)').value).toBe('210.5')
  expect(field(slots()[1]!, 'Maximum pages').value).toBe('3')
  expect(field(slots()[1]!, 'KB (1,000 bytes)').checked).toBe(true)
  ac.abort()
})

it('bounds reads before opening files, ignores late replies on cancel or teardown and releases each URL', async () => {
  const { options, ac, download, pick, changed, revoke } = setup('workflows')
  const text = await download()
  await download()
  expect(revoke).toHaveBeenCalledWith('blob:1')
  const bytes = new TextEncoder().encode(text).buffer
  const read = vi.fn(async () => bytes)
  pick({ size: presetLimit + 1, arrayBuffer: read })
  expect(read).not.toHaveBeenCalled()
  expect(options.textContent).toContain('16 KiB or less')
  pick(new LocalFile([Uint8Array.of(0xff, 0xfe)], `${marker}.json`))
  await vi.waitFor(() => expect(options.querySelector('.preset-controls [role=status]')!.textContent).toContain('Could not read'))
  expect(options.textContent).not.toContain(marker)
  for (const stop of [() => button(options, 'Cancel import').click(), () => button(options, 'Import preset').click(), () => ac.abort()]) {
    let complete!: (value: ArrayBuffer) => void
    const pending = new Promise<ArrayBuffer>(resolve => { complete = resolve })
    pick({ size: bytes.byteLength, arrayBuffer: () => pending })
    stop()
    complete(bytes)
    await pending
    expect(dialog()).toBeNull()
    expect(changed).not.toHaveBeenCalled()
  }
  expect(revoke).toHaveBeenCalledWith('blob:2')
})
