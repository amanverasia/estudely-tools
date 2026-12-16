// Pure checks for the Workers Static Assets free-plan limits and the
// no-remote-code rule. scripts/manifest.mjs is the thin CLI around this;
// src/manifest.test.ts exercises checkFiles() with fake file lists.
import { readPrecache } from './precache-lib.mjs'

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

// A sw.js that only switches the offline copy off (docs/RELEASE.md, "Offline
// copy kill switch") carries this marker and no list.
export const KILL_SWITCH = '__PDF_ESDY_KILL_SWITCH__'

/**
 * The offline copy's service worker must carry a real precache list that
 * names only files present in dist/. A missing or empty list makes every
 * install fail, which silently pins offline users to the old version.
 * @param {string | null} swSource dist/sw.js, or null when it does not exist
 * @param {Set<string>} paths every file path under dist/
 * @returns {string[]} error messages
 */
export function checkServiceWorker(swSource, paths) {
  if (swSource === null) return ['dist/sw.js is missing (the offline copy would 404)']
  if (swSource.includes(KILL_SWITCH)) return []
  const list = readPrecache(swSource)
  if (list === undefined) return ['dist/sw.js has no readable precache list (placeholder missing or broken)']
  if (list === null) return ['dist/sw.js has an empty precache list: scripts/precache.mjs did not run after vite build']
  const errors = []
  if (!/^[0-9a-f]{16}$/.test(String(list.version))) errors.push('dist/sw.js precache list has no valid version')
  if (!Array.isArray(list.entries) || list.entries.length === 0) return [...errors, 'dist/sw.js precache list has no entries']
  if (!list.entries.some(e => e.url === '/')) errors.push('dist/sw.js precache list does not include "/" (index.html)')
  for (const e of list.entries) {
    const path = e.url === '/' ? 'index.html' : String(e.url).replace(/^\//, '')
    if (!paths.has(path)) errors.push(`dist/sw.js lists ${e.url}, which is not in dist/`)
    if (!/^[0-9a-f]{16}$/.test(String(e.sha))) errors.push(`dist/sw.js entry ${e.url} has no content hash`)
  }
  return errors
}
