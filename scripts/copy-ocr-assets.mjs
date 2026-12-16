// Copies the OCR engine's runtime files into public/ocr/ so every request stays
// same-origin (see src/lib/ocr-engine.ts). Run before dev/build.
//   worker.min.js   tesseract.js worker script (CDN fallbacks rewritten, see tesseract-no-cdn.mjs)
//   core/           Tesseract wasm, LSTM-only builds (relaxed-SIMD, SIMD, plain; the worker picks one)
//   lang/           English, Hindi, Gujarati 4.0.0_best_int models (LSTM, integer)
// Each file must stay under the 25 MiB Workers Static Assets limit.
import { copyFileSync, mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createRequire } from 'node:module'
import { stripCdn } from './tesseract-no-cdn.mjs'
import { upToDate, writeStamp } from './asset-stamp.mjs'

const require = createRequire(import.meta.url)
const pkgDir = name => dirname(require.resolve(`${name}/package.json`))
const out = fileURLToPath(new URL('../public/ocr/', import.meta.url))
const version = name => require(`${name}/package.json`).version
const mtime = f => statSync(fileURLToPath(new URL(f, import.meta.url))).mtimeMs
const languages = ['eng', 'hin', 'guj']
const cores = ['lstm', 'simd-lstm', 'relaxedsimd-lstm'].map(v => `tesseract-core-${v}.wasm.js`)
const files = ['worker.min.js', ...cores.map(f => `core/${f}`), ...languages.map(l => `lang/${l}.traineddata.gz`)]
const packages = ['tesseract.js', 'tesseract.js-core', ...languages.map(l => `@tesseract.js-data/${l}`)]
const stamp = packages.map(version).join(' ') + ` ${mtime('./copy-ocr-assets.mjs')} ${mtime('./tesseract-no-cdn.mjs')}`
if (files.every(f => upToDate('ocr', stamp, join(out, f)))) { console.log('OCR assets already up to date'); process.exit(0) }
rmSync(out, { recursive: true, force: true })
mkdirSync(join(out, 'core'), { recursive: true })
mkdirSync(join(out, 'lang'), { recursive: true })

const tjs = pkgDir('tesseract.js')
const core = pkgDir('tesseract.js-core')

// The worker script holds two CDN defaults: corePath and langPath.
writeFileSync(join(out, 'worker.min.js'), stripCdn(readFileSync(join(tjs, 'dist/worker.min.js'), 'utf8'), 2, 'worker.min.js'))
for (const f of cores) copyFileSync(join(core, f), join(out, 'core', f))
for (const lang of languages) {
  const f = `${lang}.traineddata.gz`
  copyFileSync(join(pkgDir(`@tesseract.js-data/${lang}`), '4.0.0_best_int', f), join(out, 'lang', f))
}

const LIMIT = 25 * 1024 * 1024
for (const f of files) {
  const size = statSync(join(out, f)).size
  if (size > LIMIT) throw new Error(`public/ocr/${f} is ${size} bytes, over the 25 MiB per-file limit`)
}
writeStamp('ocr', stamp)
console.log(`OCR assets copied to public/ocr/ (worker, 3 LSTM cores, ${languages.join(', ')} traineddata)`)
