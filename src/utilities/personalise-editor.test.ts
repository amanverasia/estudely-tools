// @vitest-environment jsdom
import { Blob as LocalBlob, File as LocalFile } from 'node:buffer'
import { Canvas, loadImage } from '@napi-rs/canvas'
import { afterEach, expect, it, vi } from 'vitest'
import { CancelledError } from '../lib/errors'
import { useCanvasFonts } from '../test/canvas-fonts'
import setup from './personalise'
import type { Reply, Request } from './personalise-pdf'
import type { Run } from './types'

afterEach(() => {
  document.body.replaceChildren()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

function fixture() {
  useCanvasFonts('Regular')
  vi.stubGlobal('Blob', LocalBlob)
  const close = vi.fn()
  const decode = vi.fn(async (blob: Blob) => Object.assign(await loadImage(Buffer.from(await blob.arrayBuffer())), { close }))
  vi.stubGlobal('createImageBitmap', decode)
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(function (this: HTMLCanvasElement) {
    return new Canvas(this.width, this.height).getContext('2d') as unknown as CanvasRenderingContext2D
  })
  const options = document.createElement('div')
  document.body.append(options)
  const editor = new AbortController()
  const op = setup({ id: 'personalise', options, text: document.createElement('textarea'), signal: editor.signal, changed: vi.fn() })
  const button = (text: string) => [...options.querySelectorAll('button')].find(b => b.textContent === text)!
  const control = (text: string) => [...options.querySelectorAll('label')].find(l => l.textContent === text)!.control as HTMLInputElement
  const select = (text: string, replacement?: Promise<ArrayBuffer>) => {
    const list = new LocalFile([text], 'list.csv')
    if (replacement) Object.defineProperty(list, 'arrayBuffer', { value: () => replacement })
    const picker = control('Select CSV')
    Object.defineProperty(picker, 'files', { configurable: true, value: [list] })
    picker.dispatchEvent(new Event('change'))
  }
  const file = new LocalFile([new Uint8Array(new Canvas(80, 60).toBuffer('image/png'))], 'design.png') as unknown as File
  const run = (controller = new AbortController()) => {
    const detail = vi.fn(), note = vi.fn(), progress = vi.fn()
    const result = op.run({ signal: controller.signal, text: '', files: [file], ops: {} as Run['ops'], progress, note, detail })
    return { result, detail, note, progress }
  }
  return { options, op, button, control, select, file, editor, decode, close, run }
}
function change(el: HTMLInputElement | HTMLTextAreaElement, value: string) {
  el.value = value
  el.dispatchEvent(new Event('input', { bubbles: true }))
}

it('loads a separate CSV, ignores stale reads and escapes data; edits and skips only the selected row', async () => {
  const { op, editor, file, select, options, control, button, close } = fixture()
  let finish!: (value: ArrayBuffer) => void
  select('old', new Promise(resolve => { finish = resolve }))
  select('Run,<img>\nA,0001\n,0002\n\u0378,0003')
  op.selection!([file])
  await vi.waitFor(() => expect(op.validate!()).toMatch(/Correct or skip/))
  finish(new TextEncoder().encode('Old\nESDY-LEAK-7f3a9c').buffer)
  await Promise.resolve()
  expect(options.textContent).not.toContain('ESDY-LEAK-7f3a9c')
  expect(options.querySelector('img')).toBeNull()
  expect(close).toHaveBeenCalledTimes(2)
  expect(options.querySelector('.personalise-summary')!.textContent).toContain('Rows: 2, 3')
  const cells = () => [...options.querySelectorAll('textarea')]
  button('Add field').click()
  expect(cells().map(c => c.value)).toEqual(['A', '0001'])
  button('Next flagged row').click()
  expect(cells().map(c => c.value)).toEqual(['', '0002'])
  change(cells()[0]!, 'B')
  button('Next row').click()
  expect(options.querySelector('.personalise-issues')!.textContent).toMatch(/glyph/)
  control('Skip this row').click()
  await vi.waitFor(() => expect(op.validate!()).toBeUndefined())
  button('Previous row').click()
  expect(cells().map(c => c.value)).toEqual(['B', '0002'])
  expect(control('Skip this row').checked).toBe(false)
  button('Previous row').click()
  expect(cells().map(c => c.value)).toEqual(['A', '0001'])
  change(control('Image print width (mm)'), '100')
  expect(options.textContent).toContain('100.00 × 75.00 mm')
  const left = control('Left (mm)')
  expect(left.value).toBe('10')
  options.querySelector('.personalise-handle')!.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', shiftKey: true }))
  expect(left.value).toBe('15')
  button('Remove list').click()
  expect(op.validate!()).toMatch(/CSV/)
  expect(cells()).toHaveLength(0)
  expect(options.textContent).not.toContain('<img>')
  const paper = options.querySelector('canvas')!
  editor.abort()
  expect(paper.width).toBe(0)
})

it('rejects a replacement that cannot be decoded as UTF-8 and clears the previous mapping', async () => {
  const { op, editor, file, select, options } = fixture()
  op.selection!([file])
  select('Name\nA')
  await vi.waitFor(() => expect(op.validate!()).toBeUndefined())
  select('bad', Promise.resolve(new Uint8Array([0xff]).buffer))
  await vi.waitFor(() => expect(options.textContent).toContain('Save the list as a UTF-8 CSV'))
  expect(op.validate!()).toMatch(/CSV/)
  expect(options.querySelector('textarea')).toBeNull()
  editor.abort()
})

it('scales each field from its placement, including a field added at a different print width', async () => {
  const { op, editor, file, select, control, button } = fixture()
  op.selection!([file])
  select('ID,Code\n1,2')
  await vi.waitFor(() => expect(op.validate!()).toBeUndefined())
  const print = control('Image print width (mm)')
  const geometry = [control('Left (mm)'), control('Baseline from top (mm)'), control('Field width (mm)')]
  const values = () => geometry.map(input => input.valueAsNumber)
  const place = (numbers: number[]) => geometry.forEach((input, i) => { change(input, String(numbers[i])) })
  const first = [11.3, 51.7, 3.5], second = [25.1, 85.5, 7.7]
  expect(print.value).toBe('280')
  place(first)
  change(control('Font size (pt)'), '7')
  control('Right').click()
  change(print, '300')
  const direct = values()
  button('Add field').click()
  place(second)
  for (const value of ['2', '28', '280']) change(print, value)
  button('1 · ID').click()
  expect(values()).toEqual(first)
  expect(control('Right').checked).toBe(true)
  for (const value of ['3', '30', '300']) change(print, value)
  expect(values()).toEqual(direct)
  expect(control('Font size (pt)').value).toBe('7')
  button('2 · Code').click()
  expect(values()).toEqual(second)
  editor.abort()
})

it('bounds template intake and releases a late decode before starting a replacement', async () => {
  const { op, editor, options, decode, close, file, select } = fixture()
  const header = new Uint8Array(await file.slice(0, 33).arrayBuffer())
  new DataView(header.buffer).setUint32(16, 100_000)
  op.selection!([new LocalFile([header], 'huge.png') as unknown as File])
  await vi.waitFor(() => expect(options.textContent).toContain('Try Resize image first'))
  expect(decode).not.toHaveBeenCalled()
  let release!: () => void
  const wait = new Promise<void>(resolve => { release = resolve })
  const discarded = vi.fn()
  decode.mockImplementationOnce(async () => {
    await wait
    return Object.assign(await loadImage(Buffer.from(await file.arrayBuffer())), { close: discarded })
  })
  op.selection!([file])
  await vi.waitFor(() => expect(decode).toHaveBeenCalledOnce())
  op.selection!([new LocalFile([new Uint8Array(await file.arrayBuffer())], 'new.png') as unknown as File])
  select('Name\nB')
  expect(decode).toHaveBeenCalledOnce()
  release()
  await vi.waitFor(() => expect(op.validate!()).toBeUndefined())
  expect(discarded).toHaveBeenCalledOnce()
  expect(close).toHaveBeenCalledTimes(2)
  editor.abort()
})

it('stops a pending writer, reuses the template on a second run and accounts for every row after a failure', async () => {
  const { op, editor, file, select, run, button, control, decode } = fixture()
  op.selection!([file])
  select('Name\nA\nB\nC\nD')
  await vi.waitFor(() => expect(op.validate!()).toBeUndefined())
  button('Next row').click()
  control('Skip this row').click()
  const terminate = vi.fn()
  let posted = 0, count = 0
  vi.stubGlobal('Worker', class {
    terminate = terminate
    onmessage!: (event: { data: Reply }) => void
    postMessage(request: Request) {
      if (++posted === 1) return
      if (request.kind === 'start') this.onmessage({ data: { kind: 'ready' } })
      if (request.kind === 'row') {
        expect(request.stamps).toHaveLength(1)
        expect(Object.keys(request.stamps[0]!).sort()).toEqual(['height', 'png', 'width', 'x', 'y'])
        this.onmessage({ data: ++count === 2 ? { kind: 'failed' } : { kind: 'pdf', bytes: new Uint8Array([count]) } })
      }
    }
  })
  const controller = new AbortController()
  const cancelled = run(controller)
  await vi.waitFor(() => expect(posted).toBe(1))
  controller.abort()
  await expect(cancelled.result).rejects.toThrow(CancelledError)
  expect(terminate).toHaveBeenCalledOnce()
  expect(cancelled.detail).not.toHaveBeenCalled()
  const { result, detail, note } = run()
  expect((await result).map(file => file.name)).toEqual(['001-A.pdf', '004-D.pdf'])
  expect(terminate).toHaveBeenCalledTimes(2)
  expect(decode).toHaveBeenCalledTimes(2)
  expect(note).toHaveBeenCalledWith(expect.stringMatching(/2 succeeded · 1 failed · 1 skipped/))
  const report = detail.mock.calls[0]![0] as HTMLElement
  expect([...report.querySelectorAll('li')].map(li => li.textContent)).toEqual(['001-A.pdf', 'Skipped', 'Failed', '004-D.pdf'])
  editor.abort()
})
