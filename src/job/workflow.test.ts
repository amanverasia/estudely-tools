// @vitest-environment jsdom
import { expect, it, vi } from 'vitest'
import { CancelledError, ValidationError } from '../lib/errors'
import type { ToolCtx, ToolForm, WorkerFormTool } from '../tools/types'
import type { OpsClient } from './ops-client'
import { type BatchItems, runBatch } from './workflow'

const marker = 'ESDY-LEAK-7f3a9c'
const output = (n: number) => ({ name: 'same.pdf', type: 'application/pdf', bytes: new Uint8Array([n]) })

function setup() {
  const cancel = new AbortController(), finish = new AbortController()
  const items: BatchItems = new Map()
  const progress = vi.fn(), warn = vi.fn(), detail = vi.fn()
  const strip = vi.fn(async (_op: string, [bytes]: Uint8Array[]) => bytes!)
  const ctx: ToolCtx = {
    files: ['a', 'b', 'c'].map((id, i) => ({ id, name: `${marker}.pdf`, type: 'application/pdf', size: 1, bytes: new Uint8Array([i]), pageCount: i + 1 })),
    signal: cancel.signal, finish: finish.signal, progress, warn, detail, ops: { run: strip } as unknown as OpsClient,
  }
  const form: ToolForm<unknown> = { el: document.createElement('div'), read: vi.fn(count => count) }
  const def: WorkerFormTool = { form: () => form, run: async () => [] }
  return { cancel, finish, items, ctx, form, def, progress, warn, detail, strip }
}

it('retries only outstanding IDs, keeping parts, warnings and details in source order', async () => {
  const { items, ctx, form, def, progress, warn, detail } = setup()
  const attempts: string[] = []
  def.run = async (c, count) => {
    const id = c.files[0]!.id
    attempts.push(id)
    c.progress(1, 2, marker)
    c.warn(`Note ${count}`)
    const el = document.createElement('div')
    el.textContent = `Detail ${count}`
    c.detail?.(el)
    if (id === 'b' && attempts.length < 5) throw new ValidationError(marker)
    return [output(Number(count)), output(Number(count) + 10)]
  }
  const first = await runBatch(def, form, ctx, items)
  expect(first).toHaveLength(4)
  expect(warn.mock.calls.flat().join(' ')).not.toContain(marker)
  expect(warn.mock.calls.flat().join(' ')).not.toContain('Note 2')
  expect(detail).toHaveBeenCalledTimes(2)
  expect(await runBatch(def, form, ctx, items)).toEqual(first)
  expect(items.get('b')?.state).toBe('failed')
  detail.mockClear(); warn.mockClear()
  const last = await runBatch(def, form, ctx, items)
  expect(attempts).toEqual(['a', 'b', 'c', 'b', 'b'])
  expect(last[0]).toBe(first[0])
  expect(last[5]).toBe(first[3])
  expect(await Promise.all(last.map(async o => new Uint8Array(await (o.bytes as Blob).arrayBuffer())[0]))).toEqual([1, 11, 2, 12, 3, 13])
  expect(detail.mock.calls.map(([el]) => el.textContent)).toEqual(['Detail 1', 'Detail 2', 'Detail 3'])
  expect(warn.mock.calls.flat()).toEqual(['File 1: Note 1', 'File 2: Note 2', 'File 3: Note 3'])
  expect(progress.mock.calls.flat().join(' ')).not.toContain(marker)
  expect(progress.mock.calls.at(-1)).toEqual([0.5, 1, expect.stringContaining('File 2')])
})

it('keeps stopped files separate from failures and rejects a replacement with the same name', async () => {
  const { items, ctx, finish, form, def } = setup()
  def.run = async ({ files }) => {
    if (files[0]!.id === 'a') throw new Error(marker)
    finish.abort()
    return [output(2)]
  }
  await runBatch(def, form, ctx, items)
  expect([...items.values()].map(item => item.state)).toEqual(['failed', 'done', 'skipped'])
  def.run = vi.fn(async () => [output(1)])
  const files = ctx.files.map(file => ({ ...file }))
  files[0]!.id = 'different'
  await expect(runBatch(def, form, { ...ctx, files }, items)).rejects.toThrow(/files changed/i)
  await expect(runBatch(def, form, { ...ctx, finish: undefined }, items)).resolves.toHaveLength(2)
  expect(def.run).toHaveBeenCalledOnce()
  expect(items.get('c')?.state).toBe('skipped')
})

it('counts a failed metadata rewrite as failed without offering an unstripped file or rewriting prior successes', async () => {
  const { items, ctx, strip, form, def } = setup()
  def.run = vi.fn(async () => [output(1)])
  strip.mockRejectedValueOnce(new Error(marker))
  await expect(runBatch(def, form, ctx, items, true)).resolves.toHaveLength(2)
  expect(items.get('a')?.state).toBe('failed')
  await expect(runBatch(def, form, ctx, items, true)).resolves.toHaveLength(3)
  expect(strip).toHaveBeenCalledTimes(4)
  expect(def.run).toHaveBeenCalledTimes(4)
})

it('distinguishes cancellation from skipped work, clears secrets immediately and ignores a late resolution', async () => {
  const { items, ctx, cancel, form, def } = setup()
  let password = marker
  form.read = () => ({ password, clear: () => { password = '' } })
  let resume!: () => void
  const gate = new Promise<void>(resolve => { resume = resolve })
  def.run = async () => { await gate; return [output(0)] }
  const pending = runBatch(def, form, ctx, items)
  cancel.abort()
  expect(password).toBe('')
  password = 'next attempt'
  resume()
  await expect(pending).rejects.toBeInstanceOf(CancelledError)
  expect(password).toBe('next attempt')
  expect([...items.values()].map(item => item.state)).toEqual(['cancelled', 'skipped', 'skipped'])
  expect(JSON.stringify([...items])).not.toContain(marker)
})
