// The built CSS lists every IBM Plex Mono face as .woff2 and .woff. Every browser this app
// targets reads woff2, so the .woff copies (and their CSS entries) only cost files and offline-copy
// size. Runs after `vite build` and before the offline copy list is written.
import { readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { join } from 'node:path'

const dir = fileURLToPath(new URL('../dist/assets/', import.meta.url))
let removed = 0
for (const f of readdirSync(dir)) {
  if (f.endsWith('.css')) {
    const css = readFileSync(join(dir, f), 'utf8')
    const next = css.replace(/,\s*url\([^)]*\.woff\)\s*format\(["']woff["']\)/g, '')
    if (next !== css) writeFileSync(join(dir, f), next)
  }
}
for (const f of readdirSync(dir)) if (f.endsWith('.woff')) { rmSync(join(dir, f)); removed++ }
console.log(`dropped ${removed} .woff files (woff2 is used)`)
