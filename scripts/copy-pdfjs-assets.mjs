// Copies pdf.js's runtime data into public/pdfjs so every request stays
// same-origin. pdf.js 6 can request: cmaps (cMapUrl), standard_fonts
// (standardFontDataUrl), wasm (wasmUrl: jbig2/openjpeg/qcms decoders and
// their JS fallbacks) and iccs (iccUrl). Run before dev/build.
import { cpSync, existsSync, mkdirSync, rmSync, statSync } from 'node:fs'
import { upToDate, writeStamp } from './asset-stamp.mjs'
import { basename, dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createRequire } from 'node:module'

const require = createRequire(import.meta.url)
const root = dirname(require.resolve('pdfjs-dist/package.json'))
// Only pdf.sandbox uses QuickJS in pdfjs-dist 6.4.299. Review on upgrades:
// the renderer still needs the other wasm files, JS fallbacks and licences.
const sandbox = ['quickjs-eval.js', 'quickjs-eval.wasm']

export function copyPdfjsAssets(out) {
  rmSync(out, { recursive: true, force: true })
  mkdirSync(out, { recursive: true })
  const copied = []
  for (const d of ['cmaps', 'standard_fonts', 'wasm', 'iccs']) {
    const src = join(root, d)
    if (!existsSync(src)) { console.warn(`pdfjs-dist has no ${d}/ (version change?)`); continue }
    cpSync(src, join(out, d), {
      recursive: true,
      filter: path => {
        if (d === 'wasm') return !sandbox.includes(basename(path))
        // Liberation Sans is GPL-2.0 with a font exception; ship the Foxit fonts only.
        return d !== 'standard_fonts' || !/^(LiberationSans-|LICENSE_LIBERATION)/.test(basename(path))
      },
    })
    copied.push(d)
  }
  return copied
}

if (import.meta.main) {
  const out = fileURLToPath(new URL('../public/pdfjs/', import.meta.url))
  const stamp = `${JSON.stringify(require('pdfjs-dist/package.json').version)} ${statSync(fileURLToPath(import.meta.url)).mtimeMs}`
  const wasm = join(out, 'wasm')
  if (upToDate('pdfjs', stamp, wasm) && !sandbox.some(file => existsSync(join(wasm, file)))) {
    console.log('pdf.js assets already up to date')
  } else {
    const copied = copyPdfjsAssets(out)
    writeStamp('pdfjs', stamp)
    console.log(`pdf.js assets copied to public/pdfjs/ (${copied.join(', ')})`)
  }
}
