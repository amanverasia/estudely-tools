// Copies pdf.js's runtime data into public/pdfjs so every request stays
// same-origin. pdf.js 6 can request: cmaps (cMapUrl), standard_fonts
// (standardFontDataUrl), wasm (wasmUrl: jbig2/openjpeg/qcms decoders and
// their JS fallbacks) and iccs (iccUrl). Run before dev/build.
import { cpSync, existsSync, mkdirSync, readdirSync, rmSync, statSync } from 'node:fs'
import { upToDate, writeStamp } from './asset-stamp.mjs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createRequire } from 'node:module'

const require = createRequire(import.meta.url)
const root = dirname(require.resolve('pdfjs-dist/package.json'))
const out = fileURLToPath(new URL('../public/pdfjs/', import.meta.url))
const stamp = `${JSON.stringify(require('pdfjs-dist/package.json').version)} ${statSync(fileURLToPath(import.meta.url)).mtimeMs}`
if (upToDate('pdfjs', stamp, join(out, 'wasm'))) { console.log('pdf.js assets already up to date'); process.exit(0) }
rmSync(out, { recursive: true, force: true })
mkdirSync(out, { recursive: true })
const copied = []
for (const d of ['cmaps', 'standard_fonts', 'wasm', 'iccs']) {
  const src = join(root, d)
  if (existsSync(src)) { cpSync(src, join(out, d), { recursive: true }); copied.push(d) }
  else console.warn(`pdfjs-dist has no ${d}/ (version change?)`)
}
// Liberation Sans is GPL-2.0 (with a font exception); decision D11 keeps copyleft
// files out of the shipped site, so pdf.js falls back to the Foxit fonts.
for (const f of readdirSync(join(out, 'standard_fonts'))) if (/^(LiberationSans-|LICENSE_LIBERATION)/.test(f)) rmSync(join(out, 'standard_fonts', f))
writeStamp('pdfjs', stamp)
console.log(`pdf.js assets copied to public/pdfjs/ (${copied.join(', ')})`)
