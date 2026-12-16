// Task.setOutputs keeps the original Blob. A rename must neither hide a
// convertible result nor turn arbitrary JSON into a table candidate.
const records = new WeakSet<Blob>()

export function jsonOutput(text: string, csvReady: boolean) {
  const type = 'application/json'
  const bytes = new Blob([text], { type })
  if (csvReady) records.add(bytes)
  return { type, bytes, name: csvReady ? 'records.json' : 'document.json' }
}

export function isCsvReady(blob: Blob) { return records.has(blob) }
