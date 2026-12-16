// Writes public/third-party-notices.txt (git-ignored; Vite copies it to dist/)
// from the production dependency tree, and fails on any copyleft or unlicensed
// production dependency. DECISIONS D1: the app ships no copyleft code.
import { execFileSync } from 'node:child_process'
import { readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join, relative } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = fileURLToPath(new URL('../', import.meta.url))
const OUT = join(ROOT, 'public/third-party-notices.txt')

// Any of these in the license field is a hard failure.
const DENY = /GPL|AGPL|SSPL|BUSL|Commons Clause/i
// Licenses we have reviewed. Anything else is reported as a warning so a human can look.
const ALLOW = [/^OFL-1\.1$/, /^Apache-2\.0$/, /^MIT$/, /^ISC$/, /^BSD-/, /^0BSD$/, /^MPL-2\.0$/, /^CC0-1\.0$/, /^Zlib$/]
// Upstream code wrapped by a package whose own package ships no notice for it.
const trainedData = 'tessdata_best integer model, Apache License 2.0 — https://github.com/tesseract-ocr/tessdata_best (licence text in the "Tesseract trained data" section below)'
const UPSTREAM = {
  '@neslinesli93/qpdf-wasm': 'qpdf — Apache License 2.0 — https://github.com/qpdf/qpdf',
  'tesseract.js-core': 'Tesseract OCR, including its GlyphLessFont (pdf.ttf) used in searchable PDFs, and its image libraries (licence texts in the "Bundled inside Tesseract WebAssembly" section below)',
  '@tesseract.js-data/eng': `English ${trainedData}`,
  '@tesseract.js-data/hin': `Hindi ${trainedData}`,
  '@tesseract.js-data/guj': `Gujarati ${trainedData}`,
  'tesseract.js': 'Modified for this site: the cdn.jsdelivr.net fallback URLs in worker.min.js and tesseract.esm.min.js are rewritten to a same-origin path (scripts/tesseract-no-cdn.mjs). Nothing else is changed.',
}

// Node-only packages: @napi-rs/canvas is used by tests/fixtures under Node and
// is never bundled into dist/ (the browser build uses the platform canvas), so
// it and its platform binaries must not appear in the shipped notices. An
// explicit list keeps the output independent of the install machine's platform.
const NOT_SHIPPED = [/^@napi-rs\/canvas(-.+)?$/]

// Licence texts for code compiled into qpdf.wasm (verified via `strings` on the
// wasm: libjpeg-turbo 2.1.1 and zlib). Checked in under scripts/notices-extra/.
const BUNDLED_IN_QPDF = [
  { title: 'Bundled inside qpdf WebAssembly: qpdf', license: 'Apache-2.0', repo: 'https://github.com/qpdf/qpdf', file: 'qpdf-APACHE-2.0.txt' },
  { title: 'Bundled inside qpdf WebAssembly: libjpeg-turbo 2.1.1', license: 'IJG AND BSD-3-Clause AND Zlib', repo: 'https://github.com/libjpeg-turbo/libjpeg-turbo', file: 'libjpeg-turbo-LICENSE.txt' },
  { title: 'Bundled inside qpdf WebAssembly: zlib', license: 'Zlib', repo: 'https://github.com/madler/zlib', file: 'zlib-LICENSE.txt' },
]

// Code compiled into tesseract.js-core 7.0.0's wasm (its third_party/ git
// submodules at the v7.0.0 tag; checked with `strings` on the wasm: Leptonica,
// libjpeg 9, libpng 1.6.38, libtiff, zlib). Licence texts fetched at those
// submodule commits into scripts/notices-extra/tesseract/ (2026-10-16).
// openlibm's LGPL test files are not part of the library build.
const BUNDLED_IN_TESSERACT = [
  { title: 'Bundled inside Tesseract WebAssembly: Tesseract OCR (fork used by tesseract.js-core)', license: 'Apache-2.0', repo: 'https://github.com/Balearica/tesseract', file: 'tesseract-LICENSE.txt' },
  { title: 'Bundled inside Tesseract WebAssembly: Leptonica', license: 'BSD-2-Clause (Leptonica licence)', repo: 'https://github.com/DanBloomberg/leptonica', file: 'leptonica-LICENSE.txt' },
  { title: 'Bundled inside Tesseract WebAssembly: libjpeg 9a (Independent JPEG Group)', license: 'IJG', repo: 'https://github.com/LuaDist/libjpeg', file: 'libjpeg-LICENSE.txt' },
  { title: 'Bundled inside Tesseract WebAssembly: libpng', license: 'libpng-2.0', repo: 'https://github.com/glennrp/libpng', file: 'libpng-LICENSE.txt' },
  { title: 'Bundled inside Tesseract WebAssembly: libtiff', license: 'libtiff', repo: 'https://gitlab.com/libtiff/libtiff', file: 'libtiff-COPYRIGHT.txt' },
  { title: 'Bundled inside Tesseract WebAssembly: libwebp', license: 'BSD-3-Clause (plus patent grant)', repo: 'https://github.com/webmproject/libwebp', file: 'libwebp-COPYING.txt' },
  { title: 'Bundled inside Tesseract WebAssembly: libwebp patent grant', license: 'Patent grant', repo: 'https://github.com/webmproject/libwebp', file: 'libwebp-PATENTS.txt' },
  { title: 'Bundled inside Tesseract WebAssembly: giflib', license: 'MIT', repo: 'https://github.com/mirrorer/giflib', file: 'giflib-COPYING.txt' },
  { title: 'Bundled inside Tesseract WebAssembly: zlib', license: 'Zlib', repo: 'https://github.com/madler/zlib', file: 'zlib-LICENSE.txt' },
  { title: 'Bundled inside Tesseract WebAssembly: openlibm', license: 'MIT AND BSD AND ISC (see text)', repo: 'https://github.com/JuliaMath/openlibm', file: 'openlibm-LICENSE.txt' },
  { title: 'Tesseract trained data: English, Hindi and Gujarati (eng, hin, guj; tessdata_best integer models via @tesseract.js-data)', license: 'Apache-2.0', repo: 'https://github.com/tesseract-ocr/tessdata_best', file: 'tessdata_best-LICENSE.txt' },
]

// Data files pdf.js ships next to its code (copied to public/pdfjs/ by
// scripts/copy-pdfjs-assets.mjs). Each directory carries its own licence file(s);
// reviewed 2026-10-16. They are reproduced in the notices and also ship beside
// the data in dist/pdfjs/.
const PDFJS_DATA = [
  { title: 'pdf.js data: CMaps (Adobe CMap resources)', license: 'BSD-3-Clause (Adobe)', files: ['cmaps/LICENSE'] },
  { title: 'pdf.js data: standard fonts (Foxit, from PDFium)', license: 'BSD-3-Clause (PDFium Authors)', files: ['standard_fonts/LICENSE_FOXIT'] },
  { title: 'pdf.js data: ICC profile', license: 'CC0-1.0', files: ['iccs/LICENSE'] },
  { title: 'pdf.js data: JBIG2 / OpenJPEG / qcms decoders (wasm)', license: 'Apache-2.0, BSD-2-Clause, MIT (see each text)', files: ['wasm/LICENSE_PDFJS_JBIG2', 'wasm/LICENSE_JBIG2', 'wasm/LICENSE_PDFJS_OPENJPEG', 'wasm/LICENSE_OPENJPEG', 'wasm/LICENSE_PDFJS_QCMS', 'wasm/LICENSE_QCMS'] },
]

function productionPackages() {
  let out
  try {
    out = execFileSync('npm', ['ls', '--omit=dev', '--all', '--json', '--long'], {
      cwd: ROOT, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, stdio: ['ignore', 'pipe', 'ignore'],
    })
  } catch (e) {
    // npm ls exits non-zero on peer/optional problems but still prints the tree.
    if (!e.stdout) throw e
    out = e.stdout
  }
  // Belt and braces: `npm ls --omit=dev` on some npm versions still lists
  // dev-only optional platform packages (e.g. miniflare's @img/sharp-wasm32,
  // LGPL). package-lock.json knows they are dev-only, so skip those.
  const lockPkgs = JSON.parse(readFileSync(join(ROOT, 'package-lock.json'), 'utf8')).packages ?? {}
  const devOnly = d => d.path && lockPkgs[relative(ROOT, d.path).split('\\').join('/')]?.dev === true
  const seen = new Map()
  let optionalAbsent = 0
  const visit = deps => {
    for (const [name, d] of Object.entries(deps ?? {})) {
      if (devOnly(d)) continue
      // Optional platform packages (e.g. @napi-rs/canvas-win32-x64-msvc) that are not installed have no path.
      if (NOT_SHIPPED.some(re => re.test(name))) { /* skip, with its subtree */ continue }
      if (!d.path) optionalAbsent++
      else if (!seen.has(`${name}@${d.version}`)) seen.set(`${name}@${d.version}`, { name, version: d.version, dir: d.path })
      visit(d.dependencies)
    }
  }
  visit(JSON.parse(out).dependencies)
  return { packages: [...seen.values()].sort((a, b) => a.name.localeCompare(b.name)), optionalAbsent }
}

const licenseOf = pkg => {
  if (typeof pkg.license === 'string') return pkg.license
  if (pkg.license && typeof pkg.license.type === 'string') return pkg.license.type
  if (Array.isArray(pkg.licenses)) return pkg.licenses.map(l => l.type ?? l).join(' OR ')
  return null
}

const repoOf = pkg => {
  const r = typeof pkg.repository === 'string' ? pkg.repository : pkg.repository?.url
  return r ? r.replace(/^git\+/, '').replace(/\.git$/, '').replace(/^git:\/\//, 'https://') : (pkg.homepage ?? '(none listed)')
}

// Prefer LICENSE, then COPYING, then NOTICE, so the text shipped is the license itself.
const RANK = [/^LICEN[CS]E/i, /^COPYING/i, /^NOTICE/i]
function licenseFileOf(dir) {
  const names = readdirSync(dir, { withFileTypes: true }).filter(d => d.isFile()).map(d => d.name)
  for (const re of RANK) {
    const hit = names.find(n => re.test(n))
    if (hit) return { name: hit, text: readFileSync(join(dir, hit), 'utf8') }
  }
  return null
}

const { packages, optionalAbsent } = productionPackages()
const errors = []
const warnings = []
const blocks = []
const tally = new Map()

for (const p of packages) {
  const pkg = JSON.parse(readFileSync(join(p.dir, 'package.json'), 'utf8'))
  const license = licenseOf(pkg)
  const id = `${p.name}@${p.version}`
  if (!license) {
    errors.push(`${id} has no license field in package.json`)
    continue
  }
  if (DENY.test(license)) {
    errors.push(`${id} is licensed "${license}" (copyleft or restricted; DECISIONS D1 forbids it)`)
    continue
  }
  const tokens = license.replace(/[()]/g, ' ').split(/\s+(?:OR|AND)\s+|\s+/).filter(Boolean)
  if (!tokens.every(t => ALLOW.some(re => re.test(t)))) warnings.push(`${id} has license "${license}", which is not on the reviewed list`)
  tally.set(license, (tally.get(license) ?? 0) + 1)

  const file = licenseFileOf(p.dir)
  const lines = [
    '='.repeat(72),
    `${id}`,
    `License: ${license}`,
    `Repository: ${repoOf(pkg)}`,
  ]
  if (p.name === '@neslinesli93/qpdf-wasm') lines.push(`Upstream: ${UPSTREAM[p.name]} (licence text in the "Bundled inside qpdf WebAssembly" section below)`)
  else if (UPSTREAM[p.name]) lines.push(`Note: ${UPSTREAM[p.name]}`)
  lines.push('-'.repeat(72))
  lines.push(file ? file.text.trimEnd() : `(no license file shipped; see the License field above)`)
  blocks.push(lines.join('\n'))
}

if (errors.length) {
  console.error('third-party notices FAILED:\n  ' + errors.join('\n  '))
  process.exit(1)
}
if (warnings.length) console.warn('third-party notices warnings:\n  ' + warnings.join('\n  '))

for (const b of BUNDLED_IN_QPDF) {
  const text = readFileSync(join(ROOT, 'scripts/notices-extra', b.file), 'utf8').trimEnd()
  blocks.push(['='.repeat(72), b.title, `License: ${b.license}`, `Repository: ${b.repo}`, '-'.repeat(72), text].join('\n'))
}

for (const b of BUNDLED_IN_TESSERACT) {
  const text = readFileSync(join(ROOT, 'scripts/notices-extra/tesseract', b.file), 'utf8').trimEnd()
  blocks.push(['='.repeat(72), b.title, `License: ${b.license}`, `Repository: ${b.repo}`, '-'.repeat(72), text].join('\n'))
}

for (const d of PDFJS_DATA) {
  const texts = d.files.map(f => `[${f}]\n` + readFileSync(join(ROOT, 'public/pdfjs', f), 'utf8').trimEnd())
  blocks.push(['='.repeat(72), d.title, `License: ${d.license}`, 'Source: pdfjs-dist package', '-'.repeat(72), texts.join('\n\n')].join('\n'))
}

const header = [
  'Estudely Tools bundles the following open-source software. Thank you to their authors.',
  '',
  'Licenses are reproduced as shipped by each package. The site’s display fonts are under the SIL Open Font License 1.1.',
  '',
]
writeFileSync(OUT, header.join('\n') + '\n' + blocks.join('\n\n') + '\n')
const summary = [...tally].map(([l, n]) => `${l} ${n}`).join(', ')
console.log(`notices: ${packages.length} production packages (${optionalAbsent} optional platform entries not installed), licenses: ${summary}`)
