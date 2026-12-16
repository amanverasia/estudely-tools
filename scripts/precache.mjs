// Runs after `vite build`: lists the built app files for the opt-in offline
// copy and writes that list (and its version) into dist/sw.js. The output is
// deterministic: it depends only on the paths and contents under dist/.
import { createHash } from 'node:crypto'
import { existsSync, readdirSync, readFileSync, rmdirSync, statSync, unlinkSync, writeFileSync } from 'node:fs'
import { join, relative } from 'node:path'
import { fileURLToPath } from 'node:url'
import { injectPrecache, isPrecachePath, precacheList, readPrecache } from './precache-lib.mjs'
import { offlineGroups, probes, sizeTable } from './precache-graph.mjs'

const DIST = process.argv[2] ?? fileURLToPath(new URL('../dist/', import.meta.url))
const SW = join(DIST, 'sw.js')
if (!existsSync(SW)) {
  console.error('dist/sw.js not found. Run `vite build` first.')
  process.exit(1)
}

const walk = d => readdirSync(d).flatMap(n => { const p = join(d, n); return statSync(p).isDirectory() ? walk(p) : [p] })
const sha256 = data => createHash('sha256').update(data).digest('hex')
const temp = join(DIST, '.vite')
const source = readFileSync(SW, 'utf8')
const manifests = existsSync(temp) ? readdirSync(temp) : []
function graph() {
  if (!manifests.length) {
    // Re-running the step on the same build is deterministic even though
    // the temporary Vite files are intentionally absent from the final site.
    const old = readPrecache(source)
    if (!old?.probes) throw new Error('Missing offline dependency manifest. Run vite build first.')
    const previous = new Map(old.entries.map(e => [e.url === '/' ? 'index.html' : e.url.slice(1), e]))
    return path => {
      const entry = previous.get(path)
      if (!entry && isPrecachePath(path)) throw new Error(`New file ${path}: run vite build first.`)
      return { groups: entry?.groups ?? [], engine: entry?.engine }
    }
  }
  const read = name => JSON.parse(readFileSync(join(temp, name), 'utf8'))
  const workers = new Map()
  for (const name of manifests) {
    if (name === 'manifest.json') continue
    const { file, assets } = read(name)
    if (!file || !Array.isArray(assets)) throw new Error(`Unexpected worker manifest: ${name}`)
    workers.set(file, assets)
  }
  return offlineGroups(read('manifest.json'), workers)
}
const group = graph()
const sizes = 'offline-sizes.json'
const files = walk(DIST).filter(p => p !== join(DIST, sizes)).map(p => {
  const b = readFileSync(p)
  const path = relative(DIST, p).split('\\').join('/')
  return { path, bytes: b.length, sha256: sha256(b), ...group(path) }
})
const table = sizeTable(precacheList(files, sha256).entries)
writeFileSync(join(DIST, sizes), table)
files.push({ path: sizes, bytes: Buffer.byteLength(table), sha256: sha256(table), groups: [] })
const list = { ...precacheList(files, sha256), probes }
writeFileSync(SW, injectPrecache(source, list))
for (const name of manifests) unlinkSync(join(temp, name))
if (manifests.length) rmdirSync(temp)
const mib = list.entries.filter(e => !e.groups.includes('matte') && (!e.core || e.core === 'simd')).reduce((s, e) => s + e.bytes, 0) / 1048576
console.log(`sw.js: offline copy ${list.version}, ${list.entries.length} files available; full app about ${mib.toFixed(1)} MiB (one OCR core, model separate)`)
