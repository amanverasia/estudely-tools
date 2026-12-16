/// <reference lib="webworker" />
import type { Note, OpArgs, Req, Res } from './protocol'
import type { Progress } from './protocol'
import { instantiateQpdf } from '../lib/qpdf-types'
import type { QpdfFactory, QpdfModule } from '../lib/qpdf-types'
import { serveFromMemory } from '../lib/memory-fetch'
import qpdfWasmUrl from '@neslinesli93/qpdf-wasm/dist/qpdf.wasm?url'

declare const self: DedicatedWorkerGlobalScope

let pdf: Promise<typeof import('../lib/pdf-ops') & typeof import('../lib/pdf-stamp') & typeof import('../lib/pdf-images') & typeof import('../lib/pdf-ocr') & typeof import('./extensions')> | null = null
let qpdf: Promise<{ ops: typeof import('../lib/qpdf-ops'); factory: QpdfFactory }> | null = null

// pdf-ocr (the OCR text layer) is small and rides along, so the OCR tool's
// warm-up covers it and a run works offline after the tool has loaded.
const loadPdf = () => (pdf ??= Promise.all([import('../lib/pdf-ops'), import('../lib/pdf-stamp'), import('../lib/pdf-images'), import('../lib/pdf-ocr'), import('./extensions')]).then(([a, b, c, d, extensions]) => ({ ...a, ...b, ...c, ...d, ...extensions })))
const loadQpdf = (given?: ArrayBuffer) => (qpdf ??= (async () => {
  // Fetch the wasm bytes once and keep them in memory: every job creates a new
  // qpdf instance, and each would otherwise fetch the wasm again (which fails
  // offline). See memory-fetch.ts.
  const [ops, mod, wasm] = await Promise.all([
    import('../lib/qpdf-ops'),
    import('@neslinesli93/qpdf-wasm'),
    given ? Promise.resolve(given) : fetch(qpdfWasmUrl).then(r => { if (!r.ok) throw new Error('asset'); return r.arrayBuffer() }),
  ])
  if (!given) self.postMessage({ note: 'qpdf-wasm', bytes: wasm } satisfies Note) // copied, not moved: this worker keeps using it
  serveFromMemory(self, qpdfWasmUrl, wasm, 'application/wasm')
  // CJS/UMD bundle: the factory may sit on default, default.default, or the namespace.
  const m = mod as unknown as { default?: unknown & { default?: unknown } }
  const cand = [m.default && (m.default as { default?: unknown }).default, m.default, mod]
  const create = cand.find(c => typeof c === 'function') as ((o: object) => Promise<QpdfModule>) | undefined
  if (!create) throw new Error('qpdf-wasm factory not found')
  // The package honours locateFile (not wasmBinary/print/printErr), see qpdf-types.ts.
  const factory: QpdfFactory = ({ printErr }) => instantiateQpdf(create, { locateFile: () => qpdfWasmUrl }, printErr)
  return { ops, factory }
})())

function transferables(v: unknown): Transferable[] {
  if (v instanceof Uint8Array || v instanceof Uint8ClampedArray) return [v.buffer]
  if (Array.isArray(v)) return v.flatMap(transferables)
  if (v && typeof v === 'object') {
    if ('bytes' in v) return transferables(v.bytes)
    if ('data' in v) return transferables(v.data)
    if ('files' in v) return transferables(v.files)
  }
  return []
}

// One job at a time. qpdf swaps the console around its factory call and pdf-lib shares one
// cached load, so overlapping requests (a warm-up and an early page count, say) wait their turn.
// Every result is still posted with its own id; terminate() drops whatever is queued.
let queue: Promise<void> = Promise.resolve()
self.onmessage = (e: MessageEvent<Req>) => { queue = queue.then(() => handle(e.data)) }

async function handle(req: Req): Promise<void> {
  try {
    if (req.kind === 'warm') {
      await Promise.all(req.parts.map(p => (p === 'pdf' ? loadPdf() : loadQpdf(req.qpdfWasm))))
      self.postMessage({ id: req.id, ok: true, result: null } satisfies Res)
      return
    }
    let result: unknown
    const report = (done: number, total: number) => self.postMessage({ id: req.id, progress: { done, total } } satisfies Progress)
    if (req.op === 'compressImages') {
      // pdf-lib plus the browser's own JPEG codec (OffscreenCanvas, in this worker).
      const [{ compressImages }, { canvasCodec }] = await Promise.all([import('../lib/pdf-compress'), import('../lib/canvas-codec')])
      const [input, opts] = req.args as OpArgs['compressImages']
      const { bytes, stats } = await compressImages(input, opts, canvasCodec(), report)
      result = { bytes, stats }
    } else if (req.op === 'encryptPdf' || req.op === 'decryptPdf' || req.op === 'optimizePdf' || req.op === 'repairPdf') {
      const { ops, factory } = await loadQpdf()
      result = await (ops[req.op] as (f: QpdfFactory, ...a: unknown[]) => Promise<unknown>)(factory, ...req.args)
    } else {
      const m = await loadPdf()
      const extra = req.op === 'merge' || req.op === 'splitPdf' || req.op === 'splitBySize' ? [report] : []
      result = await (m[req.op] as (...a: unknown[]) => Promise<unknown>)(...req.args, ...extra)
    }
    self.postMessage({ id: req.id, ok: true, result } satisfies Res, [...new Set(transferables(result))])
  } catch (err) {
    const { name = 'Error' } = (err ?? {}) as Error
    // Library exceptions can quote text from the file. Only our own validation
    // messages are written for display; all other errors are mapped by name.
    const message = name === 'ValidationError' || name === 'UnsupportedTextError' ? (err as Error).message : ''
    self.postMessage({ id: req.id, ok: false, error: { name, message } } satisfies Res)
  }
}
