import { h } from '../dom'
import { CancelledError, ValidationError } from '../lib/errors'
import { MiB } from '../lib/file-limits'
import type { OutSpec } from '../tools/types'
import { read } from './files-data'
import { type Batch, type Check, included, maxOutput, outputLimit, printAdvice, type RecordRow, rowName } from './personalise-model'
import type { Reply, Request, Stamp } from './personalise-pdf'
import { stampPng } from './personalise-render'
import type { Size } from './pixels'
import type { Run } from './types'

const writerError = 'The local PDF writer stopped. Try fewer rows or reload the page.'
const combinedError = 'The combined PDF could not be completed. Try a smaller range or individual PDFs.'
const type = 'application/pdf'
function output(name: string, bytes: Uint8Array): OutSpec {
  return { name, type, bytes: new Blob([bytes as BlobPart], { type }) }
}

// Wait for acknowledgement of each row before preparing another. The worker
// receives pixels and geometry only, never the list, headers or file names.
function send(worker: Worker, request: Request, signal: AbortSignal) {
  signal.throwIfAborted()
  let stop: () => void
  return new Promise<Reply>((resolve, reject) => {
    stop = () => reject(new CancelledError())
    signal.addEventListener('abort', stop, { once: true })
    worker.onmessage = ({ data }: MessageEvent<Reply>) => resolve(data)
    const fail = (e: Event) => {
      e.preventDefault()
      reject(new ValidationError(writerError))
    }
    worker.onerror = worker.onmessageerror = fail
    const transfers = request.kind === 'start' ? [request.jpeg] : request.kind === 'row' ? request.stamps.map(s => s.png) : []
    worker.postMessage(request, transfers)
  }).finally(() => {
    signal.removeEventListener('abort', stop)
    worker.onmessage = worker.onerror = worker.onmessageerror = null
  })
}

async function prepareRow(checks: Check[], signal: AbortSignal) {
  const stamps: Stamp[] = []
  let total = 0
  for (const check of checks) {
    signal.throwIfAborted()
    if (check.issue || !check.line) return
    const stamp = await stampPng(check.line, signal)
    total += stamp.png.byteLength
    if (total > 4 * MiB) return
    stamps.push(stamp)
  }
  return stamps
}

export async function exportRows(ctx: Run, jpeg: Blob, size: Size, rows: RecordRow[], checks: Check[][], batch: Batch) {
  const { signal } = ctx
  const { combined } = batch
  const total = rows.filter((r, i) => included(batch, r, i + 1)).length
  const results: OutSpec[] = []
  const report = h('ol', { class: 'personalise-report', tabindex: 0, 'aria-label': 'Row report' })
  let done = 0, success = 0, bytes = 0, limit = false
  ctx.progress('Preparing template…', 0, total)
  const background = await read(jpeg, signal)
  signal.throwIfAborted()
  const worker = new Worker(new URL('./personalise.worker.ts', import.meta.url), { type: 'module', name: 'personalise' })
  const terminate = () => worker.terminate()
  signal.addEventListener('abort', terminate, { once: true })
  try {
    const start = await send(worker, { kind: 'start', size, jpeg: background, combined }, signal)
    if (start.kind !== 'ready') throw new ValidationError(writerError)
    for (const [i, row] of rows.entries()) {
      signal.throwIfAborted()
      const item = h('li', { 'data-i18n': true })
      report.append(item)
      if (!included(batch, row, i + 1)) {
        item.textContent = row.skip ? 'Skipped' : 'Outside range'
        continue
      }
      if (limit) { item.textContent = 'Skipped · size limit'; continue }
      ctx.progress(`Preparing row ${i + 1}…`, done++, total)
      item.textContent = 'Failed'
      let stamps: Stamp[] | undefined
      try { stamps = await prepareRow(checks[i]!, signal) }
      catch { signal.throwIfAborted() }
      if (!stamps) continue
      const result = await send(worker, { kind: 'row', stamps }, signal)
      if (result.kind === 'limit' || (result.kind === 'pdf' && bytes + result.bytes.length > maxOutput)) {
        if (combined) throw new ValidationError(outputLimit)
        limit = true
        continue
      }
      if (combined) {
        // A writer error can leave a partial page. Never publish or continue
        // that document. A canvas failure above didn't touch the writer.
        if (result.kind !== 'ready') throw new ValidationError(combinedError)
        item.textContent = `Page ${success + 1}`
      } else {
        if (result.kind !== 'pdf') continue
        const name = rowName(i + 1, batch.named ? checks[i]![0]!.line!.value : '')
        bytes += result.bytes.length
        results.push(output(name, result.bytes))
        item.replaceChildren(h('bdi', { translate: 'no' }, name))
      }
      success++
    }
    if (!success) throw new ValidationError(limit ? outputLimit : 'All selected rows failed. Try a smaller font or fewer fields.')
    if (combined) {
      ctx.progress('Building PDF…', total, total)
      const result = await send(worker, { kind: 'finish' }, signal)
      if (result.kind === 'limit') throw new ValidationError(outputLimit)
      if (result.kind !== 'pdf') throw new ValidationError(combinedError)
      results.push(output('personalised.pdf', result.bytes))
    }
    signal.throwIfAborted()
    ctx.note(`${success} succeeded · ${done - success} failed · ${rows.length - done} skipped. ${printAdvice}`)
    if (limit) ctx.note(outputLimit)
    else if (success < total) ctx.note('Some rows could not be drawn. Check the row report and retry those rows separately.')
    ctx.detail(h('details', { class: 'personalise-results', open: success < total }, h('summary', {}, 'Row report'), report))
    return results
  } finally {
    signal.removeEventListener('abort', terminate)
    if (!signal.aborted) terminate()
  }
}
