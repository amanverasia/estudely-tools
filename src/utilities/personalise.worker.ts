import { pdfWriter, type Reply, type Request } from './personalise-pdf'

declare const self: DedicatedWorkerGlobalScope
const write = pdfWriter()
self.onmessage = async ({ data }: MessageEvent<Request>) => {
  try {
    const reply = await write(data)
    self.postMessage(reply, reply.kind === 'pdf' ? [reply.bytes.buffer] : [])
  } catch {
    self.postMessage({ kind: 'failed' } satisfies Reply)
  }
}
