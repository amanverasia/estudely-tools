// Pure checks for the Workers Static Assets free-plan limits and the
// no-remote-code rule. scripts/manifest.mjs is the thin CLI around this;
// src/manifest.test.ts exercises checkFiles() with fake file lists.
import { offlineParts, sizeTable } from './precache-graph.mjs'
import { assetInfo, isKillSwitch, precacheList, precacheUrl, readPrecache } from './precache-lib.mjs'
export { KILL_SWITCH } from './precache-lib.mjs'

export const MAX_FILES = 20_000
export const MAX_BYTES = 25 * 1024 * 1024

// A chunk built from a test module, e.g. assets/page-tools.test-AbC123.js.
const TEST_CHUNK = /\.test[-.]/
// A fixture module, e.g. assets/fixtures-AbC123.js.
const FIXTURE_CHUNK = /(?:^|\/)fixtures-[^/]*\.js$/
const SOURCE_MAP = /\.map$/
const SCANNED = /\.(?:js|mjs|html|css)$/

// Requests a page or worker would make to a remote origin: fetch("http...),
// importScripts("http..."), and src/href="http..." attributes in HTML or CSS.
// Only a literal request is matched. Namespace strings and constants inside
// bundled libraries (SVG/XHTML namespaces, "https://foo.bar" examples) are
// deliberately not flagged. estudely.com is the one allowed attribute host.
export const REMOTE_FETCH = /(?:fetch|importScripts)\(\s*["'`]https?:|(?:src|href)=["']https?:(?!\/\/estudely\.com)/g

// Every host that may appear in a URL literal inside shipped text. These are
// licence, documentation, XML-namespace and credit links; none is requested at
// runtime (the CSP's connect-src 'self' would block it). A new host fails the
// build so that a new dependency's network code gets a human look.
export const ALLOWED_HOSTS = new Set([
  'www.w3.org', 'www.apache.org', 'opensource.org', 'creativecommons.org', 'scripts.sil.org',
  'github.com', 'estudely.com', 'amanverasia.com',
  'ns.adobe.com', 'www.xfa.org', 'www.iso.org', 'www.itu.int', 'www.ijg.org', 'www.faqs.org', 'mirrors.ctan.org',
  'foo.bar', 'example.com',
])
const URL_HOST = /\bhttps?:\/\/([^\s/"'`\\)<>,;:?#]+)/gi

/** Hosts in `text` that are not allowlisted. `${...}` template holes are skipped. */
export function unknownHosts(text) {
  const out = new Set()
  // Rolldown adds this documentation link to the CommonJS require error.
  // Exempt that precise reference, not arbitrary requests to its host.
  const withoutDocs = text.replaceAll('See https://rolldown.rs/in-depth/bundling-cjs#require-external-modules for more details.', '')
  for (const m of withoutDocs.matchAll(URL_HOST)) {
    const host = m[1].toLowerCase().replace(/\.$/, '')
    if (host.includes('$') || host.includes('{')) continue
    if (!ALLOWED_HOSTS.has(host)) out.add(host)
  }
  return [...out]
}

const mib = bytes => (bytes / 1048576).toFixed(1)

/**
 * @param {{ path: string, bytes: number }[]} files  every file under dist/
 * @param {(path: string) => string} readText        returns the text of one file
 * @returns {string[]} error messages; empty when the build passes
 */
export function checkFiles(files, readText) {
  const errors = []
  if (files.length > MAX_FILES) errors.push(`too many files: ${files.length} > ${MAX_FILES}`)
  for (const f of files) {
    if (f.bytes > MAX_BYTES) errors.push(`${f.path} is ${mib(f.bytes)} MiB > 25 MiB`)
    if (TEST_CHUNK.test(f.path) || FIXTURE_CHUNK.test(f.path) || SOURCE_MAP.test(f.path)) {
      errors.push(`${f.path} must not ship (test/fixture module or source map)`)
    }
  }
  for (const f of files) {
    if (!SCANNED.test(f.path)) continue
    const text = readText(f.path)
    const hits = text.match(REMOTE_FETCH) ?? []
    if (hits.length) errors.push(`${f.path} references remote URLs: ${[...new Set(hits)].join(', ')}`)
    const hosts = unknownHosts(text)
    if (hosts.length) errors.push(`${f.path} mentions non-allowlisted hosts: ${hosts.join(', ')} (review, then add to ALLOWED_HOSTS in scripts/manifest-lib.mjs)`)
  }
  return errors
}

const engines = new Set(['writer', 'renderer', 'qpdf', 'ocr'])
const hashPrefix = value => typeof value === 'string' && /^[0-9a-f]{16}$/.test(value)
// These are the entry paths that sw.js needs even for a one-collection copy.
const shell = /^\/(?:theme-init\.js|offline-sizes\.json|assets\/index-[^/]+\.(?:js|css))?$/

/**
 * Validate both the worker's runtime schema and its coverage of the final
 * build. The Vite graph is gone at this point; check the selection metadata
 * against the version and public size table, and all hashes against disk.
 * @param {string | null} swSource dist/sw.js, or null when it does not exist
 * @param {{ path: string, bytes: number, sha256: string, decodedSha?: string }[]} files
 * @returns {string[]} error messages
 */
export function checkServiceWorker(swSource, files) {
  if (swSource === null) return ['dist/sw.js is missing (the offline copy would 404)']
  if (isKillSwitch(swSource)) return []
  const list = readPrecache(swSource)
  if (list === undefined) return ['dist/sw.js has no readable precache list (placeholder missing or broken)']
  if (list === null) return ['dist/sw.js has an empty precache list: scripts/precache.mjs did not run after vite build']
  if (!Array.isArray(list.entries) || !list.entries.length) return ['dist/sw.js precache list has no entries']
  const errors = []
  const listed = new Map()
  for (const e of list.entries) {
    if (typeof e?.url !== 'string') { errors.push('dist/sw.js has an entry without a URL'); continue }
    if (listed.has(e.url)) errors.push(`dist/sw.js lists duplicate URL ${e.url}`)
    listed.set(e.url, e)
    if (!Array.isArray(e.groups) || e.groups.some(g => !offlineParts.has(g)) || new Set(e.groups).size !== e.groups.length) {
      errors.push(`dist/sw.js entry ${e.url} has invalid groups`)
    } else if (e.groups.length && shell.test(e.url)) {
      errors.push(`dist/sw.js entry ${e.url} must be in the shared shell`)
    }
    if (e.engine !== undefined && !engines.has(e.engine)) errors.push(`dist/sw.js entry ${e.url} has an invalid engine`)
  }
  if (!listed.has('/')) errors.push('dist/sw.js precache list does not include "/" (index.html)')
  const expected = precacheList(files.map(file => {
    const entry = listed.get(precacheUrl(file.path))
    return { ...file, groups: entry?.groups, engine: entry?.engine }
  }))
  if (JSON.stringify(list.probes) !== JSON.stringify(expected.probes)) errors.push('dist/sw.js has missing or invalid OCR probes')
  if (list.policy !== expected.policy) errors.push('dist/sw.js response policy does not match _headers')
  if (list.version !== expected.version) errors.push('dist/sw.js precache version does not match the build')
  for (const entry of expected.entries) {
    const { url } = entry
    const actual = listed.get(url)
    if (!actual) { errors.push(`dist/sw.js is missing required entry ${url}`); continue }
    listed.delete(url)
    if (actual.bytes !== entry.bytes) errors.push(`dist/sw.js entry ${url} has the wrong byte count`)
    if (!hashPrefix(actual.sha) || actual.sha !== entry.sha) errors.push(`dist/sw.js entry ${url} has an invalid content hash`)
    if (actual.core !== entry.core) errors.push(`dist/sw.js entry ${url} has the wrong OCR core`)
    if (actual.decodedSha !== entry.decodedSha || (url.endsWith('.traineddata.gz') && !hashPrefix(actual.decodedSha))) {
      errors.push(`dist/sw.js entry ${url} has an invalid decoded hash`)
    }
  }
  for (const url of listed.keys()) errors.push(`dist/sw.js lists ${url}, which is not an eligible dist/ asset`)
  const sizes = files.find(f => f.path === 'offline-sizes.json')
  if (!errors.length && sizes) {
    const table = sizeTable(expected.entries.filter(e => e.url !== '/offline-sizes.json'))
    if (assetInfo(sizes.path, Buffer.from(table)).sha256 !== sizes.sha256) errors.push('dist/sw.js selections do not match offline-sizes.json')
  }
  return errors
}
