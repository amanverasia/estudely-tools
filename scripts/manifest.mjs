// Walks dist/, writes dist-manifest.json at the repo root (outside dist, so it
// is not deployed; deterministic: no timestamp, so it only changes when dist/ changes), and with --check enforces the
// Workers Static Assets free-plan limits and the no-remote-code rule.
import { existsSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { join, relative } from 'node:path'
import { fileURLToPath } from 'node:url'
import { checkFiles, checkServiceWorker } from './manifest-lib.mjs'
import { assetInfo } from './precache-lib.mjs'

const DIST = fileURLToPath(new URL('../dist/', import.meta.url))
const OUT = fileURLToPath(new URL('../dist-manifest.json', import.meta.url))

if (!existsSync(DIST)) {
  console.error('dist/ not found. Run `npm run build` first.')
  process.exit(1)
}

const walk = d => readdirSync(d).flatMap(n => { const p = join(d, n); return statSync(p).isDirectory() ? walk(p) : [p] })

const assets = walk(DIST).map(p => assetInfo(relative(DIST, p).split('\\').join('/'), readFileSync(p)))
assets.sort((a, b) => a.path.localeCompare(b.path))
// The release record describes bytes on disk; decoded OCR hashes are worker metadata only.
const files = assets.map(({ path, bytes, sha256 }) => ({ path, bytes, sha256 }))
const totalBytes = files.reduce((s, f) => s + f.bytes, 0)
const largest = files.reduce((m, f) => (m === null || f.bytes > m.bytes ? f : m), null)
// Growth since the last recorded release (dist-manifest.json is committed only with a release).
let before = null
try { before = JSON.parse(readFileSync(OUT, 'utf8')) } catch { /* no earlier record */ }
writeFileSync(OUT, JSON.stringify({ totalFiles: files.length, totalBytes, largest, files }, null, 2) + '\n')
console.log(`dist: ${files.length} files, ${(totalBytes / 1048576).toFixed(1)} MiB, largest ${largest.path} ${(largest.bytes / 1048576).toFixed(2)} MiB`)
if (before) {
  const dFiles = files.length - before.totalFiles, dBytes = totalBytes - before.totalBytes
  console.log(`since the last recorded release: ${dFiles >= 0 ? '+' : ''}${dFiles} files, ${dBytes >= 0 ? '+' : ''}${(dBytes / 1048576).toFixed(2)} MiB`)
}

if (process.argv.includes('--check')) {
  const sw = join(DIST, 'sw.js')
  const errs = [
    ...checkFiles(files, path => readFileSync(join(DIST, path), 'utf8')),
    ...checkServiceWorker(existsSync(sw) ? readFileSync(sw, 'utf8') : null, assets),
  ]
  if (errs.length) {
    console.error('manifest check FAILED:\n  ' + errs.join('\n  '))
    process.exit(1)
  }
  console.log('manifest check OK (Workers Static Assets free limits, offline-copy list)')
}
