import { ValidationError } from '../lib/errors'
import { type JsonRequest, processJson } from '../utilities/json-workbench-core'

declare const self: DedicatedWorkerGlobalScope

self.onmessage = ({ data }: MessageEvent<JsonRequest>) => {
  try {
    self.postMessage(processJson(data))
  } catch (err) {
    self.postMessage({ error: err instanceof ValidationError ? err.message : 'Could not process this JSON. Try a smaller document.' })
  }
}
