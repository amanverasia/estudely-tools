import { CancelledError, userMessage, ValidationError } from '../lib/errors'
import type { OutSpec, ToolCtx, ToolForm, WorkerFormTool } from '../tools/types'

// Keyed by Task input ID, never by a name (even the same file may be picked
// twice). A retry works on a shallow copy: completed items are immutable and
// an aborted attempt can be discarded without losing the previous downloads.
type BatchItem =
  | { state: 'done'; outputs: OutSpec[]; notes: string[]; details: HTMLElement[] }
  | { state: 'failed'; message: string }
  | { state: 'skipped' | 'cancelled' }
export type BatchItems = Map<string, BatchItem>

// Metadata removal is part of producing a file. A failure must never offer
// the unstripped version, or repeat the operation on an earlier success.
export async function runTool(def: WorkerFormTool, ctx: ToolCtx, opts: unknown, stripInfo: boolean) {
  const out = await def.run(ctx, opts)
  if (ctx.signal.aborted) throw new CancelledError()
  if (stripInfo) {
    ctx.progress(0, 0, 'Removing document information…')
    for (const o of out) {
      if (o.type !== 'application/pdf') continue
      const bytes = o.bytes instanceof Blob ? new Uint8Array(await o.bytes.arrayBuffer()) : o.bytes
      o.bytes = await ctx.ops.run('stripInfo', [bytes], ctx.signal)
    }
  }
  return out
}

function failureMessage(err: unknown) {
  // Some validation messages quote the typed range. Keep the useful numeric
  // page-bound diagnostic, but don't copy arbitrary text into the batch.
  const name = (err as Error)?.name
  if (name === 'ValidationError' || name === 'UnsupportedTextError') {
    const message = (err as Error).message
    if (/^Page \d+ doesn't exist: this PDF only has \d+ pages?\.$/.test(message)) return message
    return 'Check the settings for this file and try again.'
  }
  return userMessage(err)
}

// Empty items means a new run. A populated map retries only its failures,
// reading the current form against each original page count. Never save opts.
export async function runBatch(def: WorkerFormTool, form: ToolForm<unknown>, ctx: ToolCtx, items: BatchItems = new Map(), stripInfo = false): Promise<OutSpec[]> {
  const { files, signal, finish } = ctx
  const retry = items.size > 0
  if (retry && (items.size !== files.length || [...items.keys()].some((id, i) => id !== files[i]!.id))) {
    throw new ValidationError('The files changed. Run the whole batch again.')
  }
  const pending = [...files.entries()].filter(([, file]) => !retry || items.get(file.id)?.state === 'failed')
  for (const [, file] of pending) items.set(file.id, { state: 'skipped' })
  let clearPasswords: (() => void) | undefined
  try {
    for (const [step, [i, file]] of pending.entries()) {
      if (signal.aborted) throw new CancelledError()
      if (finish?.aborted) break
      const label = `${retry ? `Retry ${step + 1} of ${pending.length} · ` : ''}File ${i + 1} of ${files.length}…`
      ctx.progress(step, pending.length, label)
      const notes: string[] = [], details: HTMLElement[] = []
      try {
        let opts = form.read(file.pageCount)
        // Let every file in this attempt use the password. Clear on completion
        // or immediately on abort, never in a late reply from a cancelled run.
        if (opts && typeof opts === 'object' && 'clear' in opts && typeof opts.clear === 'function') {
          if (!clearPasswords) {
            clearPasswords = opts.clear as () => void
            signal.addEventListener('abort', clearPasswords, { once: true })
          }
          opts = { ...opts, clear() {} }
        }
        const outputs = await runTool(def, {
          ...ctx, files: [file],
          progress: (done, total) => {
            const fraction = total > 0 ? Math.min(1, Math.max(0, done / total)) : 0
            if (!signal.aborted) ctx.progress(step + fraction, pending.length, label)
          },
          warn: message => notes.push(`File ${i + 1}: ${message}`),
          detail: el => details.push(el),
        }, opts, stripInfo)
        if (signal.aborted) throw new CancelledError()
        // Release per-file byte arrays before moving to the next input.
        for (const o of outputs) {
          if (!(o.bytes instanceof Blob)) o.bytes = new Blob([o.bytes as BlobPart], { type: o.type })
        }
        items.set(file.id, { state: 'done', outputs, notes, details })
      } catch (err) {
        if (signal.aborted || (err as Error)?.name === 'CancelledError') {
          items.set(file.id, { state: 'cancelled' })
          throw new CancelledError()
        }
        items.set(file.id, { state: 'failed', message: failureMessage(err) })
      }
    }
  } finally {
    if (clearPasswords) {
      signal.removeEventListener('abort', clearPasswords)
      if (!signal.aborted) clearPasswords()
    }
  }

  // Rebuild the report from current outcomes, including earlier successful
  // files and their optional OCR text exports, in the original input order.
  const outputs: OutSpec[] = []
  const failed: string[] = []
  let remaining = 0
  for (const [i, file] of files.entries()) {
    const item = items.get(file.id)!
    if (item.state === 'done') {
      outputs.push(...item.outputs)
      for (const note of item.notes) ctx.warn(note)
      for (const detail of item.details) ctx.detail?.(detail)
    } else if (item.state === 'failed') failed.push(`File ${i + 1}: ${item.message}`)
    else if (item.state === 'skipped') remaining++
  }
  if (!outputs.length) throw new ValidationError(failed[0] ?? 'Nothing was processed.')
  if (failed.length) ctx.warn(`${failed.length === 1 ? '1 file was' : `${failed.length} files were`} not processed. ${failed.join(' ')}`)
  if (remaining) ctx.warn(`Stopped early: ${remaining} of ${files.length} files ${remaining === 1 ? 'was' : 'were'} not started.`)
  return outputs
}
