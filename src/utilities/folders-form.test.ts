// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest'
import setup from './folders'
import type { Run } from './types'

const original = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'webkitdirectory')
afterEach(() => {
  if (original) Object.defineProperty(HTMLInputElement.prototype, 'webkitdirectory', original)
  else Reflect.deleteProperty(HTMLInputElement.prototype, 'webkitdirectory')
})

function editor(available: boolean) {
  Object.defineProperty(HTMLInputElement.prototype, 'webkitdirectory', {
    configurable: true, value: available ? true : undefined,
  })
  const options = document.createElement('div'), controller = new AbortController()
  const op = setup({ id: 'compare-folders', options, signal: controller.signal, text: document.createElement('textarea'), changed: vi.fn() })
  const details = document.createElement('div')
  document.body.append(options, details)
  const ctx: Run = { files: [], text: '', signal: controller.signal, progress: vi.fn(), ops: {} as Run['ops'],
    note: vi.fn(), detail: el => details.append(el) }
  const inputs = options.querySelectorAll<HTMLInputElement>('input[webkitdirectory]')
  function select(index: number, files: File[]) {
    Object.defineProperty(inputs[index]!, 'files', { configurable: true, value: files })
    inputs[index]!.dispatchEvent(new Event('change'))
  }
  return { options, details, controller, op, ctx, select }
}

it('explains missing folder picker support without falling back to ordinary file inputs', async () => {
  const { options, op, ctx } = editor(false)
  expect(options.querySelector('input')).toBeNull()
  expect(op.validate!()).toContain('Folder selection is unavailable')
  await expect(op.run(ctx)).rejects.toThrow('Folder selection is unavailable')
})

it('paginates and filters side-by-side details; invalid replacements and disposal forget the old handles', async () => {
  const { options, details, controller, op, ctx, select } = editor(true)
  const files = Array.from({ length: 26 }, (_, i) => {
    const file = new File([], `item-${i}.txt`)
    Object.defineProperty(file, 'webkitRelativePath', { value: `ESDY-LEAK-7f3a9c/sub/${file.name}` })
    return file
  })
  select(0, files)
  expect(op.validate!()).toBeTruthy()
  select(1, files.slice(1))
  expect(op.validate!()).toBeUndefined()
  await op.run(ctx)
  expect(details.querySelectorAll('li')).toHaveLength(25)
  const next = [...details.querySelectorAll('button')].find(b => b.textContent === 'Next')!
  next.click()
  expect(details.querySelectorAll('li')).toHaveLength(1)
  details.querySelector<HTMLInputElement>('input[value=removed]')!.click()
  expect(details.querySelector('li')!.textContent).toContain('sub/item-0.txt')
  expect(details.querySelectorAll('dd')[1]!.textContent).toBe('Not present')
  const search = details.querySelector<HTMLInputElement>('input[type=text]')!
  search.value = 'item-9'
  search.dispatchEvent(new Event('input'))
  expect(details.textContent).toContain('No matching paths')
  select(1, [new File([], 'missing-relative-path')])
  expect(options.textContent).toContain('did not provide folder paths')
  expect(op.validate!()).toBeTruthy()
  controller.abort()
  expect(options.textContent).not.toContain('ESDY-LEAK')
})
