import { type SheetJob, sheetPdf } from './print-sheets-pdf'

declare const self: DedicatedWorkerGlobalScope

self.onmessage = async ({ data }: MessageEvent<SheetJob>) => {
  try {
    const bytes = await sheetPdf(data)
    self.postMessage(bytes, [bytes.buffer])
  } catch {
    // Do not expose library errors or file contents across the worker boundary.
    self.postMessage(null)
  }
}
