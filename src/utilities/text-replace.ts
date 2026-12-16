import { CancelledError, ValidationError } from '../lib/errors'
import type { Replacement, ReplaceResult } from '../worker/text-replace'

export async function runReplacement(request: Replacement, signal: AbortSignal) {
  if (signal.aborted) throw new CancelledError()
  if (!request.find) throw new ValidationError('Enter something to find.')
  const worker = new Worker(new URL('../worker/text.worker.ts', import.meta.url), { type: 'module', name: 'text-replace' })
  let timer: number | undefined
  let abort: () => void
  try {
    const reply = await new Promise<ReplaceResult>((resolve, reject) => {
      abort = () => reject(new CancelledError())
      signal.addEventListener('abort', abort, { once: true })
      timer = window.setTimeout(() => reject(new ValidationError('The search took too long. Try a simpler pattern or shorter text.')), 2500)
      worker.onmessage = ({ data }: MessageEvent<ReplaceResult>) => resolve(data)
      worker.onerror = event => {
        event.preventDefault()
        reject(new ValidationError('The search could not start. Reload the page and try again.'))
      }
      worker.postMessage(request)
    })
    if ('error' in reply) {
      if (reply.error === 'large') throw new ValidationError('The text or result is too large. Try a shorter section.')
      throw new ValidationError('Check the search pattern. Enter a JavaScript regular expression without enclosing slashes.')
    }
    return reply
  } finally {
    window.clearTimeout(timer)
    signal.removeEventListener('abort', abort!)
    worker.terminate()
  }
}
