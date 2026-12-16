import { matte, type MatteInput } from '../utilities/background-matte'

declare const self: DedicatedWorkerGlobalScope

self.onmessage = ({ data }: MessageEvent<MatteInput>) => {
  try {
    const result = matte(data, progress => self.postMessage({ progress }))
    self.postMessage(result, 'pixels' in result ? [result.pixels.buffer] : [])
  } catch {
    // Never propagate raw exceptions or inputs out of the worker.
    self.postMessage({ error: 'failed' })
  }
}
