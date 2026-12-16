// Pure part of the opt-in offline copy (issue #4): which built files the
// service worker (public/sw.js) stores, and the version that names its cache.
// scripts/precache.mjs is the thin CLI that walks dist/ and writes the list
// into dist/sw.js; src/precache.test.ts exercises these functions.

// Cloudflare can prepend managed rules to robots.txt. It is a crawler policy,
// not an app dependency, so its edge response must not gate offline saves.
const SKIP = [/^_headers$/, /^robots\.txt$/, /^sw\.js$/, /\.map$/, /^\.vite\//]
export const isPrecachePath = path => !SKIP.some(re => re.test(path))

// The three Tesseract cores. A browser loads exactly one (tesseract.js picks
// it with the same WebAssembly feature checks sw.js runs), so each core is
// tagged and the service worker stores only the one this browser would use.
const OCR_CORE = /^ocr\/core\/tesseract-core-(relaxedsimd-|simd-)?lstm\.wasm\.js$/

/**
 * @param {{ path: string, bytes: number, sha256: string }[]} files every file under dist/
 * @returns {{ version: string, entries: { url: string, bytes: number, sha: string, core?: 'relaxedsimd' | 'simd' | 'plain' }[] }}
 */
export function precacheList(files, sha256) {
  const kept = files.filter(f => isPrecachePath(f.path))
    .slice().sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0))
  const entries = kept.map(f => {
    // index.html is requested as "/" (hash routes); Workers Static Assets
    // would redirect /index.html, and a redirected response can't answer a navigation.
    // sha (a content-hash prefix) lets an update reuse an unchanged file from
    // the older offline copy instead of downloading it again.
    const e = { url: f.path === 'index.html' ? '/' : `/${f.path}`, bytes: f.bytes, sha: f.sha256.slice(0, 16), groups: f.groups ?? [] }
    if (f.engine) e.engine = f.engine
    const m = OCR_CORE.exec(f.path)
    if (m) e.core = m[1] ? m[1].slice(0, -1) : 'plain'
    return e
  })
  // The version is a hash of every stored path and its content, so it changes
  // exactly when a stored file changes, and two builds of the same tree agree.
  const version = sha256(kept.map(f => `${f.path}:${f.sha256}:${f.groups ?? ''}:${f.engine ?? ''}`).join('\n')).slice(0, 16)
  return { version, entries }
}

export const PLACEHOLDER = /\/\*__PRECACHE__\*\/[\s\S]*?\/\*__END__\*\//

/** Writes the list into the service worker source in place of the placeholder. */
export function injectPrecache(swSource, list) {
  if (!PLACEHOLDER.test(swSource)) throw new Error('sw.js: precache placeholder not found')
  return swSource.replace(PLACEHOLDER, () => `/*__PRECACHE__*/${JSON.stringify(list)}/*__END__*/`)
}

/** Reads the list back out of a built sw.js: the list, null when the placeholder is still empty, or undefined when absent/unreadable. */
export function readPrecache(swSource) {
  const m = /\/\*__PRECACHE__\*\/([\s\S]*?)\/\*__END__\*\//.exec(swSource)
  if (!m) return undefined
  try { return JSON.parse(m[1]) } catch { return undefined }
}
