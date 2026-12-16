// This module never receives files, tool settings or results. The only
// writable selection is a subset of these IDs, sent to our worker, not a URL.
export const SW_URL = '/sw.js'
export const CACHE_PREFIX = 'pdf-esdy-offline-'
export const CHANNEL = 'pdf-esdy-offline'
export const COLLECTIONS = ['pdf', 'images', 'applications', 'text', 'files', 'qr', 'data', 'recipes'] as const
export const LANGUAGES = ['eng', 'hin', 'guj'] as const
export const FULL = [...COLLECTIONS, ...LANGUAGES] as const
export const PARTS = [...FULL, 'matte'] as const
export type Part = typeof PARTS[number]
export type Engine = 'writer' | 'qpdf' | 'renderer' | 'ocr'
export type SizeRow = { groups: Part[]; bytes: number; engine?: Engine; saved?: boolean }
export type UpdateState = 'installing' | 'waiting' | 'failed'
type Inventory = { parts: Part[]; rows: SizeRow[]; interrupted?: boolean; cleanupPending?: boolean; update?: UpdateState }
type ObserveRegistration = (reg?: ServiceWorkerRegistration) => void
type SaveIntent = 'create' | 'edit' | 'cleanup'
export type OfflineState =
  | { kind: 'unsupported' }
  | { kind: 'off'; orphaned?: boolean }
  | { kind: 'downloading'; percent: number | null }
  | ({ kind: 'ready' } & Inventory)
  | { kind: 'error' }
  | ({ kind: 'missing' } & Partial<Inventory>)

export function sameSelection(a: Part[], b: Part[]) {
  return a.length === b.length && a.every(part => b.includes(part))
}

/** The groups on a row are alternatives. Each static file is counted once,
 * even when two selected collections both need the same chunk or engine. */
export function estimate(rows: SizeRow[], parts: readonly Part[]) {
  let total = 0, download = 0, remove = 0, shared = 0
  const engines: Record<Engine, number> = { writer: 0, renderer: 0, qpdf: 0, ocr: 0 }
  for (const { groups, saved, bytes, engine } of rows) {
    const needed = !groups.length || groups.some(p => parts.includes(p))
    if (!needed) {
      if (saved) remove += bytes
      continue
    }
    total += bytes
    if (!saved) download += bytes
    if (!groups.length) shared += bytes
    if (engine) engines[engine] += bytes
  }
  return { total, download, remove, shared, engines }
}

/** Before opt-in only read a small, public table of built asset sizes. Once
 * registered the current worker gives us its own version's actual inventory. */
export async function offlineSizes(): Promise<SizeRow[]> {
  const res = await fetch('/offline-sizes.json', { mode: 'same-origin', cache: 'no-cache' })
  if (!res.ok) throw new Error('Offline sizes unavailable')
  const bytes = await res.arrayBuffer()
  const table: { probes: [string, number[]][]; rows: (SizeRow & { core?: string })[] } =
    JSON.parse(new TextDecoder().decode(bytes))
  const core = table.probes.find(([, probe]) => {
    try { return WebAssembly.validate(new Uint8Array(probe)) } catch { return false }
  })?.[0] ?? 'plain'
  // Add the size table itself to the shared shell.
  return [...table.rows.filter(row => !row.core || row.core === core), { groups: [], bytes: bytes.byteLength }]
}

export function offlineSupported(): boolean {
  // In restricted contexts even accessing these properties can throw.
  try {
    return typeof navigator !== 'undefined' && !!navigator.serviceWorker && !!globalThis.caches
      && typeof BroadcastChannel === 'function' && typeof MessageChannel === 'function'
      && (typeof isSecureContext === 'undefined' || isSecureContext)
  } catch { return false }
}

function ours(reg: ServiceWorkerRegistration) {
  const worker = reg.active ?? reg.waiting ?? reg.installing
  return reg.scope === `${location.origin}/` && worker?.scriptURL === `${location.origin}${SW_URL}`
}

async function ourCaches() {
  return (await caches.keys()).filter(k => k.startsWith(CACHE_PREFIX))
}

// Serialize clicks across tabs, including lookup, registration and error
// cleanup. The worker never takes this lock: install/save need CHANNEL while
// their initiating page waits for them, and inspect needs CHANNEL-read.
function pageAction<T>(action: () => Promise<T>): Promise<T> {
  return navigator.locks ? navigator.locks.request(`${CHANNEL}-page`, action) : action()
}

// A dedicated port ties success or failure to this tab's own request. A
// stopped worker, broken update or lost reply must not leave a busy UI forever.
function request<T>(worker: ServiceWorker, message: { type: 'inspect' } | { type: 'save'; parts: Part[]; cleanupOnly: boolean },
  progress?: (percent: number) => void) {
  return new Promise<T>((resolve, reject) => {
    const { port1, port2 } = new MessageChannel()
    let timer: ReturnType<typeof setTimeout>
    const stop = () => { clearTimeout(timer); port1.close() }
    const fail = () => { stop(); reject(new Error('Offline request failed')) }
    const reset = () => { clearTimeout(timer); timer = setTimeout(fail, progress ? 120_000 : 10_000) }
    port1.onmessage = ({ data }) => {
      if (data?.type === 'confirm' && message.type === 'save') {
        // Even after unregister(), an old worker can still control this tab.
        // Check the live registration, not the controller or a cached handle.
        void Promise.resolve().then(() => navigator.serviceWorker.getRegistration('/')).then(
          reg => port1.postMessage({ type: reg?.active === worker && ours(reg) ? 'confirmed' : 'stale' }),
          () => port1.postMessage({ type: 'stale' }),
        )
        return
      }
      if (data?.type === 'progress') { reset(); progress?.(data.percent); return }
      if (data?.type === 'error') { fail(); return }
      stop()
      resolve(data)
    }
    port1.onmessageerror = fail
    reset()
    try { worker.postMessage(message, [port2]) } catch { fail() }
  })
}

/** Check the active worker's commit and all selected cache keys, not just
 * cache names: an interrupted or evicted copy can leave the name behind. */
export async function offlineState(observe?: ObserveRegistration): Promise<OfflineState> {
  if (!offlineSupported()) return { kind: 'unsupported' }
  try {
    const found = await navigator.serviceWorker.getRegistration('/')
    const reg = found && ours(found) ? found : undefined
    observe?.(reg)
    // A tab may have closed between unregistering and deleting its caches.
    if (!reg) return (await ourCaches()).length ? { kind: 'off', orphaned: true } : { kind: 'off' }
    if (!reg.active) return { kind: 'downloading', percent: null }
    const state = await request<OfflineState>(reg.active, { type: 'inspect' }).catch(() => ({ kind: 'missing' } as const))
    if (state.kind !== 'ready' && state.kind !== 'missing') return state
    const staged = !reg.waiting && !reg.installing && (await ourCaches()).length > 1
    const update = reg.waiting ? 'waiting' : reg.installing ? 'installing' : staged ? 'failed' : undefined
    return { ...state, update }
  } catch { return { kind: 'unsupported' } }
}

function activated(reg: ServiceWorkerRegistration): Promise<ServiceWorker> {
  return new Promise((resolve, reject) => {
    const sw = reg.active ?? reg.installing ?? reg.waiting
    if (!sw) { reject(new Error('No worker')); return }
    const finish = () => { sw.removeEventListener('statechange', check); clearTimeout(timeout) }
    const fail = () => { finish(); reject(new Error('Installation failed')) }
    const check = () => {
      if (sw.state === 'activated') { finish(); resolve(sw) }
      else if (sw.state === 'redundant') fail()
    }
    const timeout = setTimeout(fail, 60_000)
    sw.addEventListener('statechange', check)
    check()
  })
}

/** Only called by a save button. The first registration starts empty;
 * additions, repairs and removals reuse the same active worker. */
export async function enableOffline(report: (s: OfflineState) => void, selection: readonly Part[] = FULL,
  intent: SaveIntent = 'create', observe?: ObserveRegistration): Promise<OfflineState> {
  const finish = (state: OfflineState) => { report(state); return state }
  if (!offlineSupported()) return finish({ kind: 'unsupported' })
  const parts = PARTS.filter(p => selection.includes(p))
  if (!COLLECTIONS.some(p => parts.includes(p)) || (parts.includes('matte') && !parts.includes('images'))) {
    return finish({ kind: 'error' })
  }
  report({ kind: 'downloading', percent: 0 })
  try { return finish(await pageAction(() => saveCopy(parts, intent, report, observe))) }
  catch { return finish({ kind: 'error' }) }
}

async function saveCopy(parts: Part[], intent: SaveIntent, report: (s: OfflineState) => void,
  observe?: ObserveRegistration): Promise<OfflineState> {
  let fresh: ServiceWorkerRegistration | undefined
  try {
    let reg = await navigator.serviceWorker.getRegistration('/')
    if (!reg) {
      // A change/repair queued behind removal is not a new opt-in.
      if (intent !== 'create') return offlineState(observe)
      fresh = await navigator.serviceWorker.register(SW_URL, { scope: '/', updateViaCache: 'none' })
      reg = fresh
    }
    if (!ours(reg)) throw new Error('Worker unavailable')
    if (reg.active && (reg.installing || reg.waiting)) return offlineState(observe)
    const worker = await activated(reg)
    const result = await request<{ type: 'saved'; cleanupPending?: boolean }>(worker,
      { type: 'save', parts, cleanupOnly: intent === 'cleanup' }, percent => report({ kind: 'downloading', percent }))
    const state = await offlineState(observe)
    if (state.kind !== 'ready') throw new Error('Incomplete copy')
    return result.cleanupPending ? { ...state, cleanupPending: true } : state
  } catch {
    // A failed change must never unregister an existing worker or remove
    // another tab's working copy. A rejected first save has no committed files.
    const state = await offlineState(observe)
    if (state.kind === 'unsupported') return state
    if (state.kind === 'ready' || state.kind === 'missing') {
      if (state.update === 'waiting' || state.update === 'installing') return state
    }
    if (state.kind === 'ready') {
      // A lost reply can also follow a successful commit.
      if (intent === 'cleanup' || sameSelection(parts, state.parts)) return state
      return { ...state, interrupted: true }
    }
    if (state.kind === 'off' && intent !== 'create') return state
    if (fresh && (!fresh.active || (state.kind === 'missing' && state.parts?.length === 0))) {
      await fresh.unregister().catch(() => {})
      observe?.()
      return { kind: 'error' }
    }
    return state.kind === 'missing' ? { ...state, interrupted: true } : { kind: 'error' }
  }
}

/** Follow the registration found by each status read, including after first
 * save, removal and re-registration. Avoid a separate, racing lookup. */
export function watchUpdates(changed: () => void) {
  if (!offlineSupported()) return
  let stopped = false
  let container: ServiceWorkerContainer | undefined
  let channel: BroadcastChannel | undefined
  let registration: ServiceWorkerRegistration | undefined
  let worker: ServiceWorker | null | undefined
  const fire = () => { if (!stopped) changed() }
  // Attach immediately, even if the page is finishing its own save and
  // would defer a status refresh until the operation completes.
  const found = () => { observe(registration); fire() }
  const observe: ObserveRegistration = reg => {
    if (stopped) return
    if (registration !== reg) {
      registration?.removeEventListener('updatefound', found)
      registration = reg
      registration?.addEventListener('updatefound', found)
    }
    const next = reg?.installing ?? reg?.waiting
    if (worker !== next) {
      worker?.removeEventListener('statechange', fire)
      worker = next
      worker?.addEventListener('statechange', fire)
    }
  }
  const dispose = () => {
    if (stopped) return
    stopped = true
    worker?.removeEventListener?.('statechange', fire)
    registration?.removeEventListener?.('updatefound', found)
    container?.removeEventListener?.('controllerchange', fire)
    channel?.close()
  }
  try {
    container = navigator.serviceWorker
    container.addEventListener('controllerchange', fire)
    channel = new BroadcastChannel(CHANNEL)
    channel.onmessage = ev => {
      if (['saving', 'saved', 'save-failed', 'update-failed', 'removed'].includes(ev.data?.type)) fire()
    }
    return { observe, dispose }
  } catch { dispose() }
}

/** Unregister only this app's worker, and delete all its versions, including
 * interrupted upgrades. Notify other tabs after removal has finished. */
export async function removeOffline(): Promise<void> {
  if (!offlineSupported()) throw new Error('Offline storage unavailable')
  const clear = async () => {
    for (const name of await ourCaches()) await caches.delete(name)
  }
  await pageAction(async () => {
    // An unregister job may itself be queued behind an install. Wait for it
    // before taking the worker locks, then drain writers and readers in order.
    for (const reg of await navigator.serviceWorker.getRegistrations()) if (ours(reg)) await reg.unregister()
    if (navigator.locks) await navigator.locks.request(CHANNEL, () => navigator.locks.request(`${CHANNEL}-read`, clear))
    else await clear()
    try {
      const channel = new BroadcastChannel(CHANNEL)
      try { channel.postMessage({ type: 'removed' }) } finally { channel.close() }
    } catch { /* Removal has already completed. */ }
  })
}
