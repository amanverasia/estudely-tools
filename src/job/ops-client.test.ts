import { describe, expect, it, vi } from 'vitest'
import { OpsClient } from './ops-client'
import { CancelledError } from '../lib/errors'

class FakeWorker {
  onmessage: ((e: MessageEvent) => void) | null = null
  terminated = false
  sent: unknown[] = []
  postMessage(m: { id: number; kind: string }) { this.sent.push(m) }
  terminate() { this.terminated = true }
  reply(id: number, body: object) { this.onmessage?.({ data: { id, ...body } } as MessageEvent) }
}

describe('OpsClient', () => {
  it('resolves op results by id and rejects errors with their name', async () => {
    const w = new FakeWorker()
    const c = new OpsClient(() => w as unknown as Worker)
    const p1 = c.run('pageCount', [new Uint8Array([1])])
    const p2 = c.run('pageCount', [new Uint8Array([2])])
    w.reply(2, { ok: false, error: { name: 'EncryptedPdfError', message: 'x' } })
    w.reply(1, { ok: true, result: 7 })
    expect(await p1).toBe(7)
    await expect(p2).rejects.toMatchObject({ name: 'EncryptedPdfError' })
  })

  it('abort terminates the worker, rejects with CancelledError, and the next run uses a fresh worker (Review Focus #5)', async () => {
    const workers: FakeWorker[] = []
    const c = new OpsClient(() => { const w = new FakeWorker(); workers.push(w); return w as unknown as Worker })
    const ac = new AbortController()
    const p = c.run('pageCount', [new Uint8Array()], ac.signal)
    ac.abort()
    await expect(p).rejects.toBeInstanceOf(CancelledError)
    expect(workers[0]!.terminated).toBe(true)
    workers[0]!.reply(1, { ok: true, result: 99 }) // late reply from the dead worker is ignored
    const p2 = c.run('pageCount', [new Uint8Array()])
    expect(workers).toHaveLength(2)
    workers[1]!.reply(2, { ok: true, result: 3 })
    expect(await p2).toBe(3)
  })

  it('re-warms the new worker with the parts warmed before', async () => {
    const workers: FakeWorker[] = []
    const c = new OpsClient(() => { const w = new FakeWorker(); workers.push(w); return w as unknown as Worker })
    const warm = c.warm(['pdf']); workers[0]!.reply(1, { ok: true, result: null }); await warm
    const ac = new AbortController(); const p = c.run('pageCount', [new Uint8Array()], ac.signal); ac.abort(); await p.catch(() => {})
    c.run('pageCount', [new Uint8Array()]).catch(() => {})
    expect(workers[1]!.sent[0]).toMatchObject({ kind: 'warm', parts: ['pdf'] })
  })

  it('hands the qpdf wasm the first worker fetched to the worker that replaces it after Cancel', async () => {
    const workers: FakeWorker[] = []
    const c = new OpsClient(() => { const w = new FakeWorker(); workers.push(w); return w as unknown as Worker })
    const warm = c.warm(['qpdf'])
    const wasm = new ArrayBuffer(8)
    workers[0]!.onmessage?.({ data: { note: 'qpdf-wasm', bytes: wasm } } as MessageEvent)
    workers[0]!.reply(1, { ok: true, result: null }); await warm
    const ac = new AbortController(); const p = c.run('encryptPdf', [new Uint8Array(), { userPassword: 'a', ownerPassword: '' }], ac.signal); ac.abort(); await p.catch(() => {})
    c.run('pageCount', [new Uint8Array()]).catch(() => {})
    expect(workers[1]!.sent[0]).toMatchObject({ kind: 'warm', parts: ['qpdf'], qpdfWasm: wasm })
  })

  it('passes progress messages to the caller without settling the request', async () => {
    const w = new FakeWorker()
    const c = new OpsClient(() => w as unknown as Worker)
    const seen: number[][] = []
    const p = c.run('merge', [[new Uint8Array()]], undefined, { onProgress: (d, t) => seen.push([d, t]) })
    w.onmessage?.({ data: { id: 1, progress: { done: 1, total: 3 } } } as MessageEvent)
    w.onmessage?.({ data: { id: 1, progress: { done: 2, total: 3 } } } as MessageEvent)
    let settled = false
    void p.then(() => { settled = true }, () => { settled = true })
    await Promise.resolve()
    expect(seen).toEqual([[1, 3], [2, 3]])
    expect(settled).toBe(false)
    w.reply(1, { ok: true, result: new Uint8Array() })
    await p
  })

  it('lends the first buffer (moves it, no copy) only when asked and only when the view is the whole buffer', async () => {
    const w = new FakeWorker()
    const sent: Transferable[][] = []
    w.postMessage = ((_m: unknown, t: Transferable[] = []) => { sent.push(t) }) as never
    const c = new OpsClient(() => w as unknown as Worker)
    const whole = new Uint8Array(8)
    void c.run('readPdf', [whole], undefined, { lend: true }).catch(() => {})
    void c.run('readPdf', [whole], undefined).catch(() => {})
    void c.run('readPdf', [new Uint8Array(new ArrayBuffer(8), 2, 4)], undefined, { lend: true }).catch(() => {})
    expect(sent.map(t => t.length)).toEqual([1, 0, 0])
  })

  it('dispose terminates and rejects pending work', async () => {
    const w = new FakeWorker()
    const c = new OpsClient(() => w as unknown as Worker)
    const p = c.run('pageCount', [new Uint8Array()])
    c.dispose()
    await expect(p).rejects.toBeInstanceOf(CancelledError)
    expect(w.terminated).toBe(true)
  })
  vi.restoreAllMocks()
})
