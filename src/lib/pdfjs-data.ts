// pdf.js fetches standard fonts, cMaps and wasm decoders on demand. By default
// the worker does that itself, out of our sight. We take over (useWorkerFetch:
// false) so that (a) every successful fetch is kept in memory and keeps working
// if the network goes away, and (b) a failed fetch is recorded, so the UI can
// say that a resource is missing instead of "Something went wrong" or, worse,
// quietly rendering with a substitute font.

type Kind = 'cMapUrl' | 'standardFontDataUrl' | 'wasmUrl'
export interface DataUrls { cMapUrl?: string | null; standardFontDataUrl?: string | null; wasmUrl?: string | null }

const cache = new Map<string, Uint8Array>()
let failures = 0

// Number of resource fetches that have failed so far. Callers compare before/after.
export const resourceFailureCount = () => failures
export function resetResourceCacheForTests() { cache.clear(); failures = 0 }

export async function fetchResource(url: string, fetchFn: typeof fetch = fetch, record = true): Promise<Uint8Array> {
  const hit = cache.get(url)
  if (hit) return hit
  try {
    const res = await fetchFn(url)
    if (!res.ok) throw new Error(`status ${res.status}`)
    const data = new Uint8Array(await res.arrayBuffer())
    cache.set(url, data)
    return data
  } catch {
    if (record) failures++
    throw new Error(`Unable to load pdf.js data at: ${url}`)
  }
}

// Passed to getDocument as `BinaryDataFactory` (with useWorkerFetch: false).
export class RecordingBinaryDataFactory {
  cMapUrl: string | null; standardFontDataUrl: string | null; wasmUrl: string | null
  constructor({ cMapUrl = null, standardFontDataUrl = null, wasmUrl = null }: DataUrls) {
    this.cMapUrl = cMapUrl; this.standardFontDataUrl = standardFontDataUrl; this.wasmUrl = wasmUrl
  }
  async fetch({ kind, filename }: { kind: Kind; filename: string }): Promise<Uint8Array> {
    const base = this[kind]
    if (!base) throw new Error(`Ensure that the \`${kind}\` API parameter is provided.`)
    return fetchResource(`${base}${filename}`)
  }
}

// Small, commonly needed files (the usual serif substitutes), fetched when the renderer warms up. Best effort.
const WARM = ['FoxitSerif.pfb', 'FoxitSerifBold.pfb']
export async function warmCommonResources(base: string): Promise<void> {
  await Promise.allSettled(WARM.map(f => fetchResource(`${base}${f}`, fetch, false)))
}
