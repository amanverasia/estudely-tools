// Pure part of the opt-in offline copy (issue #4): which built files the
// service worker (public/sw.js) stores, and the version that names its cache.
// scripts/precache.mjs is the thin CLI that walks dist/ and writes the list
// into dist/sw.js; src/precache.test.ts exercises these functions.
import { createHash } from 'node:crypto'
import { gunzipSync } from 'node:zlib'
import { probes } from './precache-graph.mjs'

// Cloudflare can prepend managed rules to robots.txt. It is a crawler policy,
// not an app dependency, so its edge response must not gate offline saves.
const SKIP = [/^_headers$/, /^robots\.txt$/, /^sw\.js$/, /\.map$/, /^\.vite\//]
export const isPrecachePath = path => !SKIP.some(re => re.test(path))
// Workers Static Assets redirects /index.html. A redirect cannot answer a navigation.
export const precacheUrl = path => path === 'index.html' ? '/' : `/${path}`

const sha256 = data => createHash('sha256').update(data).digest('hex')

/** Hash the bytes on disk and, for OCR, the other representation a browser
 * can receive when the host sets Content-Encoding: gzip. */
export function assetInfo(path, data) {
  const info = { path, bytes: data.byteLength, sha256: sha256(data) }
  if (path.endsWith('.traineddata.gz')) info.decodedSha = sha256(gunzipSync(data)).slice(0, 16)
  return info
}

// The three Tesseract cores. A browser loads exactly one (tesseract.js picks
// it with the same WebAssembly feature checks sw.js runs), so each core is
// tagged and the service worker stores only the one this browser would use.
const OCR_CORE = /^ocr\/core\/tesseract-core-(relaxedsimd-|simd-)?lstm\.wasm\.js$/

/** Every built file, with its optional collection and engine assignments. */
export function precacheList(files) {
  // Cached Responses include their headers. Version the policy without ever
  // making the host's configuration file a requested URL or counting its bytes.
  const headers = files.find(f => f.path === '_headers')?.sha256 ?? sha256('')
  const kept = files.filter(f => isPrecachePath(f.path))
    .sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0))
  const entries = kept.map(f => {
    const e = { url: precacheUrl(f.path), bytes: f.bytes, sha: f.sha256.slice(0, 16), groups: f.groups ?? [] }
    if (f.decodedSha) e.decodedSha = f.decodedSha
    if (f.engine) e.engine = f.engine
    const m = OCR_CORE.exec(f.path)
    if (m) e.core = m[1] ? m[1].slice(0, -1) : 'plain'
    return e
  })
  // Include selection metadata and full content hashes, independent of walk order.
  const version = sha256(JSON.stringify([headers, probes, entries, kept.map(f => f.sha256)])).slice(0, 16)
  return { version, policy: headers.slice(0, 16), entries, probes }
}

export const PLACEHOLDER = /\/\*__PRECACHE__\*\/[\s\S]*?\/\*__END__\*\//
// docs/RELEASE.md: a temporary emergency replacement carries only the
// marker. Never let a marker bypass validation of a normal worker's list.
export const KILL_SWITCH = '__PDF_ESDY_KILL_SWITCH__'
export const isKillSwitch = source => source.includes(KILL_SWITCH) && !source.includes('__PRECACHE__')

/** Writes the list into the service worker source in place of the placeholder. */
export function injectPrecache(swSource, list) {
  if (isKillSwitch(swSource)) return swSource
  if (!PLACEHOLDER.test(swSource)) throw new Error('sw.js: precache placeholder not found')
  return swSource.replace(PLACEHOLDER, () => `/*__PRECACHE__*/${JSON.stringify(list)}/*__END__*/`)
}

/** Reads the list back out of a built sw.js: the list, null when the placeholder is still empty, or undefined when absent/unreadable. */
export function readPrecache(swSource) {
  const m = /\/\*__PRECACHE__\*\/([\s\S]*?)\/\*__END__\*\//.exec(swSource)
  if (!m) return undefined
  try { return JSON.parse(m[1]) } catch { return undefined }
}
