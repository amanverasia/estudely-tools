// Runs after `vite build`: lists the built app files for the opt-in offline
// copy and writes that list (and its version) into dist/sw.js. The output is
// deterministic: it depends only on the paths and contents under dist/.
import { existsSync, readdirSync, readFileSync, rmdirSync, statSync, unlinkSync, writeFileSync } from 'node:fs'
import { join, relative } from 'node:path'
import { fileURLToPath } from 'node:url'
import { assetInfo, injectPrecache, isKillSwitch, isPrecachePath, precacheList, readPrecache } from './precache-lib.mjs'
import { offlineGroups, sizeTable } from './precache-graph.mjs'

const DIST = process.argv[2] ?? fileURLToPath(new URL('../dist/', import.meta.url))
const SW = join(DIST, 'sw.js')
if (!existsSync(SW)) {
  console.error('dist/sw.js not found. Run `vite build` first.')
  process.exit(1)
}

const walk = d => readdirSync(d).flatMap(n => { const p = join(d, n); return statSync(p).isDirectory() ? walk(p) : [p] })
const temp = join(DIST, '.vite')
const source = readFileSync(SW, 'utf8')
const manifests = existsSync(temp) ? readdirSync(temp) : []
// Still generate the public size table on a fresh build. An emergency
// replacement has no embedded graph to recover on a subsequent run.
const disabled = isKillSwitch(source)
if (disabled && !manifests.length) process.exit(0)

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
  const path = relative(DIST, p).split('\\').join('/')
  return { ...assetInfo(path, readFileSync(p)), ...group(path) }
})
const table = Buffer.from(sizeTable(precacheList(files).entries))
writeFileSync(join(DIST, sizes), table)
if (disabled) {
  console.log('sw.js: emergency offline reset; no inventory injected')
} else {
  files.push(assetInfo(sizes, table))
  const list = precacheList(files)
  writeFileSync(SW, injectPrecache(source, list))
  const mib = list.entries.filter(e => !e.groups.includes('matte') && (!e.core || e.core === 'simd')).reduce((s, e) => s + e.bytes, 0) / 1048576
  console.log(`sw.js: offline copy ${list.version}, ${list.entries.length} files available; full app about ${mib.toFixed(1)} MiB (one OCR core, model separate)`)
}
for (const name of manifests) unlinkSync(join(temp, name))
if (manifests.length) rmdirSync(temp)
