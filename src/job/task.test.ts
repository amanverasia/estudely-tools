// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest'
import { Task } from './task'

afterEach(() => vi.restoreAllMocks())
const file = (name: string, bytes = [1, 2, 3]) => new File([new Uint8Array(bytes)], name, { type: 'application/pdf' })

describe('Task', () => {
  it('reads files into memory with stable ids and supports move/remove', async () => {
    const t = new Task()
    const [a, b] = await t.addFiles([file('a.pdf'), file('b.pdf')])
    expect(t.inputs.map(f => f.name)).toEqual(['a.pdf', 'b.pdf'])
    t.move(b!.id, 0)
    expect(t.inputs.map(f => f.name)).toEqual(['b.pdf', 'a.pdf'])
    t.remove(a!.id)
    expect(t.inputs).toHaveLength(1)
  })
  it('setOutputs creates object URLs; clearOutputs and clear revoke them (spec §7)', async () => {
    let n = 0
    const create = vi.fn(() => `blob:x/${++n}`)
    const revoke = vi.fn()
    Object.assign(URL, { createObjectURL: create, revokeObjectURL: revoke })
    const t = new Task()
    await t.addFiles([file('a.pdf')])
    t.setOutputs([{ name: 'o.pdf', type: 'application/pdf', bytes: new Uint8Array([9]) }])
    t.setOutputs([{ name: 'p.pdf', type: 'application/pdf', bytes: new Uint8Array([9]) }])
    expect(revoke).toHaveBeenCalledWith('blob:x/1')
    t.clear()
    expect(revoke).toHaveBeenCalledWith('blob:x/2')
    expect(t.inputs).toHaveLength(0)
    expect(t.outputs).toHaveLength(0)
  })
  it('addFiles discards its result when clear() ran while it was reading (B1)', async () => {
    const t = new Task()
    const p = t.addFiles([file('a.pdf')])
    t.clear()
    expect(await p).toEqual([])
    expect(t.inputs).toHaveLength(0)
    expect(await t.addFiles([file('b.pdf')])).toHaveLength(1)
  })
  it('makes canonically equivalent names unique in downloads without changing the inputs', async () => {
    Object.assign(URL, { createObjectURL: () => 'blob:output', revokeObjectURL: () => {} })
    const task = new Task()
    const names = ['Café.pdf', 'cafe\u0301.PDF', 'Café-2.pdf']
    const inputs = await task.addFiles(names.map(name => file(name)))
    const outputs = task.setOutputs(inputs)
    expect(outputs.map(o => o.name)).toEqual(['Café.pdf', 'cafe\u0301-2.PDF', 'Café-2-2.pdf'])
    outputs[0]!.name = 'draft.pdf'
    expect(task.inputs.map(f => f.name)).toEqual(names)
  })
  it('setOutputs keeps a Blob and size but not the heavy bytes (B4b)', () => {
    Object.assign(URL, { createObjectURL: () => 'blob:y', revokeObjectURL: () => {} })
    const t = new Task()
    const [o] = t.setOutputs([{ name: 'o.pdf', type: 'application/pdf', bytes: new Uint8Array([1, 2, 3]) }, ])
    expect(o!.size).toBe(3)
    expect(o!.blob).toBeInstanceOf(Blob)
    expect('bytes' in o!).toBe(false)
    const [q] = t.setOutputs([{ name: 'p.png', type: 'image/png', bytes: new Blob([new Uint8Array(5)]) }])
    expect(q!.size).toBe(5)
  })
})
