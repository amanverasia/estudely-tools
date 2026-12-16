// @vitest-environment jsdom
import { webcrypto } from 'node:crypto'
import { afterEach, expect, it, vi } from 'vitest'
import { ValidationError } from '../lib/errors'
import setup from './files'
import type { Run } from './types'

afterEach(() => vi.unstubAllGlobals())

it('keeps a password after a failed run, clears it on success and forgets pending input on exit', async () => {
  vi.stubGlobal('crypto', webcrypto)
  const editor = new AbortController()
  const options = document.createElement('div')
  document.body.append(options)
  const op = setup({ id: 'file-lock', options, text: document.createElement('textarea'), signal: editor.signal, changed: vi.fn() })
  const ctx: Run = { files: [new File(['abc'], 'input.dat')], text: '', signal: new AbortController().signal,
    ops: {} as Run['ops'], note: vi.fn(), detail: vi.fn(), progress: vi.fn() }
  const fields = options.querySelectorAll<HTMLInputElement>('input[type=password]')
  const password = fields[0]!, confirm = fields[1]!
  password.value = 'synthetic value'
  await expect(op.run(ctx)).rejects.toThrow(ValidationError)
  expect(password.value).toBe('synthetic value')
  confirm.value = password.value
  const [encrypted] = await op.run(ctx)
  expect(password.value).toBe('')
  expect(confirm.value).toBe('')
  options.querySelector<HTMLInputElement>('input[value=decrypt]')!.click()
  expect(confirm.closest<HTMLElement>('.field')!.hidden).toBe(true)
  ctx.files = [new File([encrypted!.bytes as Blob], 'renamed.esdy')]
  password.value = 'wrong'
  await expect(op.run(ctx)).rejects.toThrow(ValidationError)
  expect(password.value).toBe('wrong')
  editor.abort()
  expect(password.value).toBe('')
})
