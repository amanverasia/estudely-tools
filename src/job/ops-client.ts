import type { Note, OpArgs, OpName, OpResult, Progress, Req, Res } from '../worker/protocol'
import { CancelledError } from '../lib/errors'

const defaultSpawn = () => new Worker(new URL('../worker/ops.worker.ts', import.meta.url), { type: 'module', name: 'pdf-ops' })

// OpsClient owns one worker. Cancelling terminates it (the only reliable way
// to stop pdf-lib mid-save) and the next call spawns a fresh one.
export class OpsClient {
  private w: Worker | null = null
  private next = 1
  private pending = new Map<number, { resolve: (v: unknown) => void; reject: (e: unknown) => void }>()
  private warmed = new Set<'pdf' | 'qpdf'>()
  private onProgress = new Map<number, (done: number, total: number) => void>()
  private alive = false // the current worker has answered at least once, so it did start
  private qpdfWasm: ArrayBuffer | null = null // kept here because Cancel terminates the worker that fetched it
  constructor(private spawn: () => Worker = defaultSpawn) {}

  private worker(): Worker {
    if (this.w) return this.w
    const w = this.spawn()
    this.alive = false
    w.onmessage = (e: MessageEvent<Res | Note | Progress>) => {
      if (w !== this.w) return
      this.alive = true
      if ('note' in e.data) { this.qpdfWasm = e.data.bytes; return }
      if ('progress' in e.data) { this.onProgress.get(e.data.id)?.(e.data.progress.done, e.data.progress.total); return }
      const p = this.pending.get(e.data.id)
      if (!p) return
      this.pending.delete(e.data.id)
      this.onProgress.delete(e.data.id)
      if (e.data.ok) p.resolve(e.data.result)
      else p.reject(Object.assign(new Error(e.data.error.message), { name: e.data.error.name }))
    }
    // A worker that never answered did not start (its script did not load); one that did and then died ran out of memory, in practice.
    w.onerror = () => this.kill(Object.assign(new Error('worker crashed'), { name: this.alive ? 'WorkerCrashedError' : 'WorkerStartError' }))
    this.w = w
    if (this.warmed.size) this.post({ id: this.next++, kind: 'warm', parts: [...this.warmed], ...(this.qpdfWasm ? { qpdfWasm: this.qpdfWasm } : {}) }).catch(() => {})
    return w
  }

  private post(req: Req, transfer: Transferable[] = []): Promise<unknown> {
    return new Promise((resolve, reject) => {
      this.pending.set(req.id, { resolve, reject })
      this.worker().postMessage(req, transfer)
    })
  }

  private kill(reason: unknown) {
    this.w?.terminate()
    this.w = null
    for (const p of this.pending.values()) p.reject(reason)
    this.pending.clear()
    this.onProgress.clear()
  }

  async warm(parts: ('pdf' | 'qpdf')[]): Promise<void> {
    this.worker() // spawn first so the respawn re-warm doesn't duplicate this request
    parts.forEach(p => this.warmed.add(p))
    await this.post({ id: this.next++, kind: 'warm', parts })
  }

  /**
   * Inputs are copied (not transferred) so the Task keeps its bytes for a re-run, unless `lend` is set:
   * the first argument's buffer is then moved to the worker without a copy, and the op must hand the
   * same bytes back in its result (readPdf does). Nobody else may read that buffer during the call.
   * `transfer` is for disposable working buffers only, e.g. a scan's decoded pixels.
   */
  run<K extends OpName>(op: K, args: OpArgs[K], signal?: AbortSignal, opts: { onProgress?(done: number, total: number): void; lend?: boolean; transfer?: Transferable[] } = {}): Promise<OpResult[K]> {
    if (signal?.aborted) return Promise.reject(new CancelledError('cancelled'))
    this.worker()
    const id = this.next++
    if (opts.onProgress) this.onProgress.set(id, opts.onProgress)
    const first = (args as unknown[])[0]
    const lend = opts.lend && first instanceof Uint8Array && first.byteOffset === 0 && first.byteLength === first.buffer.byteLength ? [first.buffer] : []
    const p = this.post({ id, kind: 'op', op, args: args as unknown[] }, opts.transfer ?? lend) as Promise<OpResult[K]>
    if (signal) {
      const onAbort = () => this.kill(new CancelledError('cancelled'))
      signal.addEventListener('abort', onAbort, { once: true })
      const done = () => signal.removeEventListener('abort', onAbort)
      p.then(done, done)
    }
    return p
  }

  dispose() { this.kill(new CancelledError('disposed')); this.warmed.clear(); this.qpdfWasm = null }
}
