import { withBatchRenderer } from './batch-render'
import { openPdf } from './render'

// The bounded picker drains on the same queue. Release the PDF.js copy as
// soon as its pages have been read, before any review or writer work.
export function withBatchPdf<T>(bytes: Uint8Array, signal: AbortSignal, read: (doc: Awaited<ReturnType<typeof openPdf>>) => Promise<T>) {
  return withBatchRenderer(signal, async () => {
    const doc = await openPdf(bytes, undefined, signal)
    try { return await read(doc) }
    finally { await doc.loadingTask.destroy() }
  })
}
