import { CancelledError, ValidationError } from '../lib/errors'
import type { MatteInput, MatteMessage, MatteModel, MatteResult } from './background-matte'
import type { Run } from './types'

export async function loadMatteModel(signal: AbortSignal): Promise<MatteModel> {
  try {
    signal.throwIfAborted()
    // Firefox rejects no-store while offline even when the service worker
    // holds this file. Revalidate online like the other unversioned assets.
    const response = await fetch('/models/matte.json', {
      mode: 'same-origin', credentials: 'omit', redirect: 'error', cache: 'no-cache', signal,
    })
    if (response.ok) {
      const model: MatteModel = await response.json()
      signal.throwIfAborted()
      if (model.version === 1 && Array.isArray(model.alpha) && model.alpha.length === 17 &&
        model.alpha.every(row => Array.isArray(row) && row.length === 33 &&
          row.every(v => Number.isInteger(v) && v >= 0 && v <= 255))) return model
    }
  } catch {
    if (signal.aborted) throw new CancelledError()
  }
  throw new ValidationError('The colour model couldn’t load. Reconnect and try again. To use it offline, save the model separately in Offline copy.')
}

const workerError = 'The local image worker couldn’t start or stopped. Check your connection, try a smaller image or use a browser with module workers.'
const problems = {
  sample: 'No opaque background here. Try a different corner or a picture with a solid border.',
  empty: 'No subject stood out. Lower the tolerance or try a picture with more contrast.',
  failed: 'The image could not be processed here. Try a smaller image.',
}

// Reuse the script for refinements even if connectivity is lost. Each job
// transfers its buffer both ways; the idle worker has no image state.
export function matteEngine(editor: AbortSignal) {
  let worker: Worker | undefined
  function stop() {
    worker?.terminate()
    worker = undefined
  }
  editor.addEventListener('abort', stop, { once: true })
  return async (input: MatteInput, { signal, progress }: Pick<Run, 'signal' | 'progress'>) => {
    if (editor.aborted || signal.aborted) throw new CancelledError()
    try {
      worker ??= new Worker(new URL('../worker/background.worker.ts', import.meta.url), {
        type: 'module', name: 'background-matte',
      })
    } catch { throw new ValidationError(workerError) }
    const active = worker
    let abort!: () => void
    try {
      const result = await new Promise<MatteResult>((resolve, reject) => {
        abort = () => { stop(); reject(new CancelledError()) }
        signal.addEventListener('abort', abort, { once: true })
        editor.addEventListener('abort', abort, { once: true })
        active.onmessage = ({ data }: MessageEvent<MatteMessage>) => {
          if (signal.aborted || editor.aborted) return
          if ('progress' in data) {
            const label = data.progress < 40 ? 'Measuring colour…' : data.progress < 60 ? 'Estimating opacity…'
              : data.progress < 80 ? 'Tracing the edges…' : 'Cleaning edge colours…'
            progress(label, data.progress, 100)
          } else resolve(data)
        }
        const failed = (event?: Event) => {
          event?.preventDefault()
          if (worker === active) stop()
          reject(new ValidationError(workerError))
        }
        active.onerror = failed
        active.onmessageerror = failed
        try { active.postMessage(input, [input.pixels.buffer]) }
        catch { failed() }
      })
      if ('error' in result) throw new ValidationError(problems[result.error])
      return result
    } finally {
      signal.removeEventListener('abort', abort)
      editor.removeEventListener('abort', abort)
      active.onmessage = active.onerror = active.onmessageerror = null
    }
  }
}
