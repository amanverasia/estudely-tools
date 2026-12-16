// Cancel unlocks the UI immediately, but a native decode or canvas encode
// already in flight may still own its pixels. Drain that work before starting
// the next preview or export, even across Clear and a new form. The tail keeps
// neither a result nor a failure, and an aborted waiter never starts work.
let idle = Promise.resolve()

export function withBatchRenderer<T>(signal: AbortSignal, work: () => Promise<T>): Promise<T> {
  const result = idle.then(() => {
    signal.throwIfAborted()
    return work()
  })
  idle = result.then(() => {}, () => {})
  return result
}
