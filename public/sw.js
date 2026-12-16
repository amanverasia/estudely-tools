// Registered only by the offline button. The build owns every URL, key and
// byte count. Messages can select fixed groups, never supply URLs or bodies.
// The completion record is the commit point for changes within a version.
// A new deployment has its own cache and waits for all old tabs to close.
// Emergency switch-off: docs/RELEASE.md, "Offline copy kill switch".
'use strict'

const PRECACHE = /*__PRECACHE__*/null/*__END__*/
const PREFIX = 'pdf-esdy-offline-'
const CHANNEL = 'pdf-esdy-offline'
const CACHE = PRECACHE ? PREFIX + PRECACHE.version : null
const META = '/sw-precache.json'
const COLLECTIONS = ['pdf', 'images', 'applications', 'text', 'files', 'qr', 'data', 'recipes']
const FULL = [...COLLECTIONS, 'eng', 'hin', 'guj']
const PARTS = [...FULL, 'matte']
const URLS = new Set(PRECACHE?.entries.map(e => e.url))
const core = PRECACHE?.probes.find(([, bytes]) => {
  try { return WebAssembly.validate(new Uint8Array(bytes)) } catch { return false }
})?.[0] ?? 'plain'
const entries = PRECACHE?.entries.filter(e => !e.core || e.core === core) ?? []
const selected = (e, parts) => e.url.startsWith('/models/')
  ? e.url === '/models/matte.json' && parts.includes('matte')
  : !e.groups.length || e.groups.some(group => parts.includes(group))
const urls = list => new Set(list.map(e => e.url))
const lock = fn => self.navigator.locks ? self.navigator.locks.request(CHANNEL, fn) : fn()
let approved
let progress = null

function selection(value) {
  if (!Array.isArray(value) || value.length > PARTS.length) return null
  const parts = PARTS.filter(p => value.includes(p))
  if (parts.length !== value.length || !parts.some(p => COLLECTIONS.includes(p))) return null
  if (parts.includes('matte') && (!parts.includes('images') || !URLS.has('/models/matte.json'))) return null
  return parts
}

async function record(name) {
  const hit = await caches.match(META, { cacheName: name })
  if (!hit) return null
  // Treat a damaged record like an evicted one. A visitor can still repair
  // the cache, but an upgrade must not guess which groups to fetch.
  let meta
  try { meta = await hit.json() } catch { return null }
  if (!meta || PREFIX + meta.version !== name || !Array.isArray(meta.entries)
    || !meta.entries.every(e => typeof e?.url === 'string') || !meta.entries.some(e => e.url === '/')) return null
  // A pre-selection copy always contained all collections and OCR languages.
  // Never carry a new optional model into such a copy.
  const parts = selection(meta.parts === undefined ? FULL : meta.parts)
  if (!parts) return null
  return { parts, entries: meta.entries, policy: meta.policy }
}

function committedUrls(meta) {
  if (!meta) return new Set()
  const listed = urls(meta.entries)
  return urls(entries.filter(e => listed.has(e.url) && selected(e, meta.parts)))
}

function announce(type) {
  // Cross-tab status is advisory. Its failure cannot change a save's outcome.
  try {
    const channel = new BroadcastChannel(CHANNEL)
    try { channel.postMessage({ type }) } finally { channel.close() }
  } catch { /* The browser may restrict channels. */ }
}

async function inspect() {
  if (progress !== null) return { kind: 'downloading', percent: progress }
  const meta = await record(CACHE)
  const parts = meta?.parts ?? []
  // Enumerate once instead of loading hundreds of responses. Never create a
  // cache as a side effect of an ordinary visit or after removal.
  const keys = meta && await caches.has(CACHE) ? (await (await caches.open(CACHE)).keys()) : []
  const stored = new Set(keys.map(key => new URL(key.url).pathname))
  const committed = committedUrls(meta)
  let complete = !!meta
  const rows = entries.map(e => {
    const needed = !!meta && selected(e, parts)
    const saved = needed && committed.has(e.url) && stored.has(e.url)
    if (needed && !saved) complete = false
    return { groups: e.groups, engine: e.engine, bytes: e.bytes, saved }
  })
  // Extra files may be from an interrupted addition OR a committed removal.
  // Only META tells us what the visitor can use, not which operation failed.
  const cleanupPending = keys.some(key => {
    const path = new URL(key.url).pathname
    return path !== META && !committed.has(path)
  })
  return { kind: complete ? 'ready' : 'missing', parts, rows, cleanupPending }
}

// The host can add a measurement script to HTML. Check the actual mount and
// entry tags, not paths in comments or script bodies. Only the shared shell
// is guaranteed to be in every selection.
function validShell(html) {
  const shell = urls(entries.filter(e => !e.groups.length))
  const main = [...shell].find(path => /^\/assets\/index-.*\.js$/.test(path))
  const styles = new Set([...shell].filter(path => /^\/assets\/index-.*\.css$/.test(path)))
  if (!main) return false
  const attr = (tag, name) => {
    const m = tag.match(new RegExp(`\\s${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s>]+))`, 'i'))
    return m?.[1] ?? m?.[2] ?? m?.[3] ?? ''
  }
  let mount = false, entry = false, theme = !shell.has('/theme-init.js')
  const tags = html.replace(/<!--[\s\S]*?-->/g, '').matchAll(/(<script\b[^>]*>)[\s\S]*?<\/script\s*>|(<(?:div|link)\b[^>]*>)/gi)
  for (const [, script, tag] of tags) {
    if (script) {
      const src = attr(script, 'src')
      const module = attr(script, 'type').toLowerCase() === 'module'
      if ((module || src.startsWith('/assets/')) && !shell.has(src)) return false
      if (module && src === main) entry = true
      if (src === '/theme-init.js') theme = true
    } else if (/^<div\b/i.test(tag)) {
      if (attr(tag, 'id') === 'app') mount = true
    } else {
      const rel = attr(tag, 'rel').toLowerCase().split(/\s+/)
      const href = attr(tag, 'href')
      if ((rel.includes('stylesheet') || rel.includes('modulepreload') || href.startsWith('/assets/')) && !shell.has(href)) return false
      if (rel.includes('stylesheet')) styles.delete(href)
    }
  }
  return mount && entry && theme && !styles.size
}

async function validAsset(entry, res) {
  if (entry.url === '/') return validShell(await res.clone().text())
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', await res.clone().arrayBuffer()))
  const sha = Array.from(digest.slice(0, 8), b => b.toString(16).padStart(2, '0')).join('')
  // Fetch may have already removed the host's gzip content encoding.
  return sha === entry.sha || (entry.url.endsWith('.traineddata.gz') && sha === entry.decodedSha)
}

async function fetchOne(entry, policyChanged) {
  for (const delay of [0, 1000, 4000]) {
    if (delay) await new Promise(resolve => setTimeout(resolve, delay))
    try {
      const res = await fetch(entry.url, {
        mode: 'same-origin', cache: policyChanged ? 'reload' : 'no-cache', credentials: 'same-origin',
        signal: AbortSignal.timeout(30_000),
      })
      if (res.status !== 200 || res.type !== 'basic' || new URL(res.url).origin !== self.location.origin) continue
      if (!await validAsset(entry, res)) continue
      // A redirected response cannot answer a navigation.
      return res.redirected ? new Response(await res.blob(), { headers: res.headers }) : res
    } catch { /* Retry the same built app asset. */ }
  }
  throw new Error('Offline asset unavailable')
}

async function prune(cache, keep) {
  for (const req of await cache.keys()) {
    const path = new URL(req.url).pathname
    if (path !== META && !keep.has(path)) await cache.delete(req)
  }
}

// Keep the active and waiting copies intact until their replacement commits.
async function discardOtherStages() {
  for (const name of await caches.keys()) {
    if (name !== CACHE && name.startsWith(PREFIX) && !await caches.match(META, { cacheName: name })) {
      await caches.delete(name)
    }
  }
}

async function retireVersions(active) {
  for (const name of await caches.keys()) {
    if (name.startsWith(PREFIX) && name !== CACHE && name !== active) await caches.delete(name)
  }
}

// A message may outlive its page's lock (for example, if the tab closed).
// Unregistering does not necessarily clear self.registration.active until
// all controlled tabs close. Confirm over this save's port *inside* the
// writer lock, so a delayed message cannot recreate a removed cache.
function confirmSave(port) {
  return new Promise((resolve, reject) => {
    const finish = ok => {
      clearTimeout(timer)
      port.onmessage = port.onmessageerror = null
      if (ok) resolve()
      else reject(new Error('Offline request expired'))
    }
    const timer = setTimeout(() => finish(false), 10_000)
    port.onmessage = event => finish(event.data?.type === 'confirmed')
    port.onmessageerror = () => finish(false)
    port.postMessage({ type: 'confirm' })
  })
}

// Additions are staged alongside existing files. Until META commits, fetch
// serves only the previous set. Shrinking a copy needs no network or second
// copy of the shared files. The lock also orders upgrades and tab removals.
async function save(parts, previous, port, cleanupOnly = false) {
  const changing = () => port && (!self.registration.active || self.registration.installing || self.registration.waiting)
  if (changing()) throw new Error('Update in progress')
  const current = await record(CACHE)
  const old = committedUrls(current)
  if (cleanupOnly && !current) throw new Error('Missing offline copy')
  if (port) {
    await confirmSave(port)
    if (changing()) throw new Error('Worker unavailable')
  }
  const cache = await caches.open(CACHE)
  // A rejected deletion must not be reported as a rollback, or fail a
  // complete replacement install. Retry against the latest commit, even if
  // a different tab changed the selection. No downloads or quota for a put.
  async function cleanup(keep) {
    try {
      await prune(cache, keep)
      if (port && !changing()) await discardOtherStages()
      if (previous) await retireVersions(previous.name)
    } catch { return { type: 'saved', cleanupPending: true } }
    return { type: 'saved' }
  }
  if (cleanupOnly) return cleanup(old)

  // A cached Response carries its old headers as well as its body. Bypass
  // both Cache Storage and conditional HTTP reuse when that policy changes.
  const policyChanged = previous && previous.policy !== PRECACHE.policy
  const reuse = new Map(policyChanged ? [] : previous?.entries.map(e => [e.url, e.sha]))
  const list = entries.filter(e => selected(e, parts))
  const total = list.reduce((n, e) => n + e.bytes, 0)
  // The selection may have shrunk since this same build last failed to
  // install. Drop stale extras even if the retry itself will fail again.
  if (previous && !current) await prune(cache, urls(list))
  let next = 0, done = 0, failed = false
  async function work() {
    while (!failed && next < list.length) {
      const entry = list[next++]
      try {
        // Same-version files, including interrupted update attempts, have
        // already passed the checks in fetchOne.
        if (!await cache.match(entry.url)) {
          const hit = entry.sha === reuse.get(entry.url)
            ? await caches.match(entry.url, { cacheName: previous.name }) : null
          await cache.put(entry.url, hit ?? await fetchOne(entry, policyChanged))
        }
        done += entry.bytes
        if (port) {
          progress = Math.floor(100 * done / total)
          port.postMessage({ type: 'progress', percent: progress })
        }
      } catch { failed = true }
    }
  }
  try {
    // Wait for all writers before rollback, including those already fetching.
    await Promise.all(Array.from({ length: 4 }, work))
    if (failed || changing()) throw new Error('Offline save interrupted')
    const meta = { version: PRECACHE.version, policy: PRECACHE.policy, parts, entries: list }
    await cache.put(META, new Response(JSON.stringify(meta), { headers: { 'Content-Type': 'application/json' } }))
    approved = Promise.resolve(urls(list))
  } catch (err) {
    if (current) await prune(cache, old)
    else if (port) await caches.delete(CACHE)
    // A separate, failed version is never served. Its checked assets can
    // be reused by the browser's next automatic update attempt.
    throw err
  }
  return cleanup(await approved)
}

async function install() {
  if (!PRECACHE) throw new Error('Not a built site')
  // First registration is deliberately empty: only the initiating page
  // knows the selection. Do not download the full app while awaiting it.
  if (!self.registration.active) return
  await discardOtherStages()
  // CacheStorage.keys() is in creation order. Activation leaves only the
  // active cache; any later completed copies are waiting replacements.
  // Stage against that first commit and retire the others only on success.
  for (const name of await caches.keys()) {
    if (!name.startsWith(PREFIX)) continue
    const previous = await record(name)
    if (previous) {
      await save(previous.parts, { ...previous, name }, null)
      return
    }
  }
  // No completion record after eviction: ask the visitor to choose again.
  if (!await caches.match(META, { cacheName: CACHE })) await caches.delete(CACHE)
}

self.addEventListener('install', event => {
  event.waitUntil(lock(install).catch(err => { announce('update-failed'); throw err }))
})

self.addEventListener('activate', event => {
  event.waitUntil(lock(async () => {
    await retireVersions()
    await self.clients.claim()
  }))
})

self.addEventListener('message', event => {
  const port = event.ports[0]
  if (!port || !PRECACHE) return
  const reply = message => port.postMessage(message)
  if (event.data?.type === 'inspect') {
    // Reading the active version must not queue behind a potentially long
    // download to a different cache. Removal takes the matching exclusive lock.
    const state = self.navigator.locks
      ? self.navigator.locks.request(`${CHANNEL}-read`, { mode: 'shared' }, inspect) : inspect()
    event.waitUntil(state.then(reply, () => reply({ kind: 'missing' })))
    return
  }
  if (event.data?.type !== 'save') return
  const parts = selection(event.data.parts)
  if (!parts || progress !== null) { reply({ type: 'error' }); return }
  progress = 0
  announce('saving')
  event.waitUntil(lock(() => save(parts, null, port, event.data.cleanupOnly === true)).then(result => {
    progress = null
    reply(result)
    announce('saved')
  }, () => {
    progress = null
    reply({ type: 'error' })
    announce('save-failed')
  }))
})

self.addEventListener('fetch', event => {
  const req = event.request
  if (!CACHE || req.method !== 'GET' || req.headers.has('range')) return
  const url = new URL(req.url)
  if (url.origin !== self.location.origin) return
  const key = req.mode === 'navigate' && url.pathname === '/index.html' ? '/' : url.pathname
  if (!URLS.has(key) || (key === '/' && req.mode !== 'navigate')) return
  // Never open or populate a cache here. An unregistered worker can still
  // control an old tab; missing, removed and unselected assets use the network.
  approved ??= record(CACHE).then(committedUrls, () => new Set())
  event.respondWith(approved.then(set => set.has(key) ? caches.match(key, { cacheName: CACHE }) : null)
    .then(hit => hit || fetch(req)))
})
