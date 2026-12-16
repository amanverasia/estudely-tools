import { createHash } from 'node:crypto'
import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, relative } from 'node:path'
import { gzipSync } from 'node:zlib'
import { describe, expect, it } from 'vitest'
import { copyPdfjsAssets } from '../scripts/copy-pdfjs-assets.mjs'
import { checkServiceWorker, KILL_SWITCH } from '../scripts/manifest-lib.mjs'
import { assetInfo, injectPrecache, isKillSwitch, PLACEHOLDER, precacheList, readPrecache } from '../scripts/precache-lib.mjs'
import { estimate, FULL, type SizeRow } from './offline'

const source = readFileSync(new URL('../public/sw.js', import.meta.url), 'utf8')
// Keep exercising normal builds during a temporary emergency release.
const template = isKillSwitch(source) ? 'const PRECACHE = /*__PRECACHE__*/null/*__END__*/' : source
const sha = (t: string | Uint8Array) => createHash('sha256').update(t).digest('hex').slice(0, 16)
const f = (path: string, sha256 = 'a'.repeat(64), bytes = 10) => ({ path, bytes, sha256 })
const FILES = [
  f('pdfjs/cmaps/b.bcmap'), f('index.html'), f('_headers'), f('sw.js'), f('assets/index-abc.js'), f('assets/x.js.map'),
  f('ocr/core/tesseract-core-lstm.wasm.js'), f('ocr/core/tesseract-core-simd-lstm.wasm.js'),
  f('ocr/core/tesseract-core-relaxedsimd-lstm.wasm.js'), assetInfo('ocr/lang/eng.traineddata.gz', gzipSync('eng')), f('theme-init.js'),
]

const build = (dir: string) => execFileSync(process.execPath, ['scripts/precache.mjs', dir], { stdio: 'pipe' })
const builtFiles = (dir: string) => readdirSync(dir, { recursive: true, withFileTypes: true })
  .filter(entry => entry.isFile()).map(entry => {
    const file = join(entry.parentPath, entry.name)
    return assetInfo(relative(dir, file).replaceAll('\\', '/'), readFileSync(file))
  })

describe('offline precache list', () => {
  it('lists app files only, "/" for index.html, sorted, without _headers, sw.js or maps', () => {
    const urls = precacheList(FILES).entries.map(e => e.url)
    expect(urls).toEqual([
      '/assets/index-abc.js', '/', '/ocr/core/tesseract-core-lstm.wasm.js',
      '/ocr/core/tesseract-core-relaxedsimd-lstm.wasm.js', '/ocr/core/tesseract-core-simd-lstm.wasm.js',
      '/ocr/lang/eng.traineddata.gz', '/pdfjs/cmaps/b.bcmap', '/theme-init.js',
    ])
  })

  it('tags the three OCR cores so the service worker stores one', () => {
    const cores = precacheList(FILES).entries.filter(e => e.core).map(e => [e.url.split('/').pop(), e.core])
    expect(cores).toEqual([
      ['tesseract-core-lstm.wasm.js', 'plain'],
      ['tesseract-core-relaxedsimd-lstm.wasm.js', 'relaxedsimd'],
      ['tesseract-core-simd-lstm.wasm.js', 'simd'],
    ])
  })

  it('has a deterministic version that changes with content but not with sw.js or order', () => {
    const v = precacheList(FILES).version
    expect(v).toMatch(/^[0-9a-f]{16}$/)
    expect(precacheList([...FILES].reverse()).version).toBe(v)
    expect(precacheList(FILES.map(x => (x.path === 'sw.js' ? f(x.path, 'b'.repeat(64)) : x))).version).toBe(v)
    expect(precacheList(FILES.map(x => (x.path === 'index.html' ? f(x.path, 'b'.repeat(64)) : x))).version).not.toBe(v)
  })

  it('gives every entry a content-hash prefix so an update can reuse unchanged files', () => {
    const files = [f('a.js', '1'.repeat(64)), f('b.js', '2'.repeat(64))]
    expect(precacheList(files).entries.map(e => e.sha)).toEqual(['1'.repeat(16), '2'.repeat(16)])
  })

  it('injects into the regular worker template, which ships with the placeholder and no list', () => {
    expect(template).toMatch(PLACEHOLDER)
    expect(template).toContain('/*__PRECACHE__*/null/*__END__*/')
    const list = precacheList(FILES)
    const out = injectPrecache(template, list)
    expect(out).toContain(`/*__PRECACHE__*/${JSON.stringify(list)}/*__END__*/`)
    // Re-running the step replaces the list (idempotent).
    expect(injectPrecache(out, list)).toBe(out)
    expect(readPrecache(out)).toEqual(list)
    expect(readPrecache(template)).toBeNull()
    expect(readPrecache('nothing')).toBeUndefined()
    expect(() => injectPrecache('nothing here', list)).toThrow(/placeholder/)
  })

  it.skipIf(isKillSwitch(source))('keeps public/sw.js to same-origin GETs of listed app files', () => {
    const src = source
    expect(src).toContain("req.method !== 'GET'")
    expect(src).toContain('url.origin !== self.location.origin')
    expect(src).toContain('URLS.has(key)')
    expect(src).not.toMatch(/https?:\/\//)
    expect(src).toContain('cache.put(entry.url,')
    expect(src).toContain('cache.put(META,')
    expect(src).toContain("const META = '/sw-precache.json'")
    expect(src).not.toContain('skipWaiting')
  })

  it('takes only a marked, inventory-free replacement through post-build and release validation', ({ onTestFinished }) => {
    const dir = mkdtempSync(join(tmpdir(), 'esdy-reset-'))
    onTestFinished(() => rmSync(dir, { recursive: true }))
    mkdirSync(join(dir, '.vite'))
    writeFileSync(join(dir, '.vite/manifest.json'), JSON.stringify({ 'index.html': { file: 'main.js', isEntry: true } }))
    writeFileSync(join(dir, 'index.html'), '<div id="app"></div><script src="/main.js"></script>')
    writeFileSync(join(dir, 'main.js'), 'void 0')
    const sw = join(dir, 'sw.js')
    const unmarked = 'self.registration.unregister()'
    writeFileSync(sw, unmarked)
    expect(() => build(dir)).toThrow(/precache placeholder not found/)
    rmSync(join(dir, 'offline-sizes.json'), { force: true })
    const replacement = `// ${KILL_SWITCH}\n${unmarked}`
    writeFileSync(sw, replacement)
    build(dir)
    expect(readdirSync(dir)).not.toContain('.vite')
    expect(readdirSync(dir)).toContain('offline-sizes.json')
    build(dir) // No Vite metadata or embedded inventory on a second pass.
    const result = readFileSync(sw, 'utf8')
    expect(result).toBe(replacement)
    expect(readPrecache(result)).toBeUndefined()
    expect(checkServiceWorker(result, builtFiles(dir))).toEqual([])
  })

  it('copies and estimates PDF.js decoders, fallbacks and notices without the scripting sandbox', ({ onTestFinished }) => {
    const dir = mkdtempSync(join(tmpdir(), 'esdy-renderer-'))
    onTestFinished(() => rmSync(dir, { recursive: true }))
    copyPdfjsAssets(join(dir, 'pdfjs'))
    const decoders = [
      'jbig2.wasm', 'jbig2_nowasm_fallback.js', 'openjpeg.wasm', 'openjpeg_nowasm_fallback.js', 'qcms_bg.wasm',
      'LICENSE_JBIG2', 'LICENSE_OPENJPEG', 'LICENSE_QCMS', 'LICENSE_PDFJS_JBIG2', 'LICENSE_PDFJS_OPENJPEG', 'LICENSE_PDFJS_QCMS',
    ].sort()
    expect(readdirSync(join(dir, 'pdfjs/wasm')).sort()).toEqual(decoders)
    expect(readdirSync(join(dir, 'pdfjs/standard_fonts')).some(name => /liberation/i.test(name))).toBe(false)
    mkdirSync(join(dir, '.vite'))
    mkdirSync(join(dir, 'assets'))
    writeFileSync(join(dir, '.vite/manifest.json'), JSON.stringify({
      'index.html': { file: 'assets/index-abc.js', isEntry: true, dynamicImports: ['inspect'] },
      inspect: { name: 'inspection', file: 'assets/inspect.js', dynamicImports: ['render'] },
      render: { name: 'render', file: 'assets/render.js', assets: ['assets/pdf.worker.min-A.mjs'] },
    }))
    for (const file of ['index.html', 'assets/index-abc.js', 'assets/inspect.js', 'assets/render.js', 'assets/pdf.worker.min-A.mjs']) {
      writeFileSync(join(dir, file), 'abc')
    }
    writeFileSync(join(dir, 'sw.js'), template)
    build(dir)
    const worker = readFileSync(join(dir, 'sw.js'), 'utf8')
    const files = builtFiles(dir)
    expect(checkServiceWorker(worker, files)).toEqual([])
    const urls = readPrecache(worker)!.entries.map(e => e.url)
    expect(urls.filter(url => url.startsWith('/pdfjs/wasm/'))).toEqual(decoders.map(name => `/pdfjs/wasm/${name}`))
    for (const path of ['cmaps/LICENSE', 'iccs/LICENSE', 'standard_fonts/LICENSE_FOXIT', 'standard_fonts/FoxitSerif.pfb']) {
      expect(urls).toContain(`/pdfjs/${path}`)
    }
    const rows: SizeRow[] = JSON.parse(readFileSync(join(dir, 'offline-sizes.json'), 'utf8')).rows
    const renderer = files.filter(f => f.path.startsWith('pdfjs/') || ['assets/render.js', 'assets/pdf.worker.min-A.mjs'].includes(f.path))
    const bytes = renderer.reduce((sum, f) => sum + f.bytes, 0)
    for (const part of ['pdf', 'applications', 'files', 'recipes'] as const) expect(estimate(rows, [part]).engines.renderer).toBe(bytes)
    expect(estimate(rows, FULL).engines.renderer).toBe(bytes)
    expect(estimate(rows, ['qr']).engines.renderer).toBe(0)
  })

  it('walks lazy imports, workers and overlapping collections, removing build metadata before shipping', () => {
    const dir = mkdtempSync(join(tmpdir(), 'esdy-offline-'))
    const write = (file: string, data: string | Uint8Array) => {
      mkdirSync(dirname(join(dir, file)), { recursive: true })
      writeFileSync(join(dir, file), data)
    }
    try {
      const manifest = {
        'index.html': { file: 'assets/index.js', isEntry: true, dynamicImports: ['qr', 'images', 'packet', 'personalise', 'inspect', 'render'], assets: ['assets/ops.worker-A.js'] },
        qr: { name: 'qr', file: 'assets/qr.js', imports: ['index.html', 'common'], dynamicImports: ['decode'] },
        common: { name: 'common', file: 'assets/common.js', css: ['assets/common.css'] },
        decode: { name: 'decode', file: 'assets/decode.js', assets: ['assets/read.worker.js'] },
        images: { name: 'images', file: 'assets/images.js', imports: ['common'] },
        packet: { name: 'packet', file: 'assets/packet.js', dynamicImports: ['render'] },
        personalise: { name: 'personalise', file: 'assets/personalise.js', dynamicImports: ['render'] },
        render: { name: 'render', file: 'assets/render.js', assets: ['assets/pdf.worker.min-A.mjs'] },
        inspect: { name: 'inspection', file: 'assets/inspection.js', dynamicImports: ['inspectPdf', 'homePdf'] },
        inspectPdf: { name: 'inspection-pdf', file: 'assets/inspection-pdf.js', imports: ['render'] },
        homePdf: { name: 'home-preview-pdf', file: 'assets/home-preview-pdf.js', imports: ['render'] },
      }
      write('.vite/manifest.json', JSON.stringify(manifest))
      write('.vite/read.worker.json', JSON.stringify({ file: 'assets/read.worker.js', assets: ['assets/read.worker.js', 'assets/read.wasm'] }))
      write('.vite/ops.worker.json', JSON.stringify({ file: 'assets/ops.worker-A.js', assets: ['assets/ops.worker-A.js', 'assets/qpdf-A.wasm'] }))
      write('sw.js', template)
      write('robots.txt', 'User-agent: *\nAllow: /\n')
      const policy = '/*\n  Cache-Control: no-cache\n'
      write('_headers', policy)
      const model = Buffer.from([0, 255, 5, 128, 42])
      const compressed = gzipSync(model)
      write('ocr/lang/hin.traineddata.gz', compressed)
      for (const path of [...Object.values(manifest).map(chunk => chunk.file), 'assets/common.css', 'assets/read.worker.js',
        'assets/read.wasm', 'assets/pdf.worker.min-A.mjs', 'assets/ops.worker-A.js', 'assets/qpdf-A.wasm', 'pdfjs/standard_fonts/a',
        'ocr/worker.min.js', 'ocr/core/tesseract-core-lstm.wasm.js', 'models/matte.json', 'index.html']) {
        write(path, 'abc')
      }
      build(dir)
      expect(readdirSync(dir)).not.toContain('.vite')
      const worker = () => readFileSync(join(dir, 'sw.js'), 'utf8')
      expect(checkServiceWorker(worker(), builtFiles(dir))).toEqual([])
      const list = readPrecache(worker())!
      const entry = (url: string) => list.entries.find(e => e.url === url)
      expect(entry('/robots.txt')).toBeUndefined()
      expect(entry('/_headers')).toBeUndefined()
      expect(list.policy).toBe(sha(policy))
      expect(entry('/assets/common.css')).toMatchObject({ groups: ['images', 'qr', 'recipes'] })
      expect(entry('/assets/read.wasm')).toMatchObject({ groups: ['qr', 'recipes'] })
      expect(entry('/assets/packet.js')).toMatchObject({ groups: ['applications', 'recipes'] })
      expect(entry('/assets/personalise.js')).toMatchObject({ groups: ['applications', 'recipes'] })
      expect(entry('/assets/inspection.js')).toMatchObject({ groups: [] })
      expect(entry('/assets/home-preview-pdf.js')).toMatchObject({ groups: ['applications', 'files', 'pdf', 'recipes'] })
      expect(entry('/assets/pdf.worker.min-A.mjs')).toMatchObject({ groups: ['applications', 'files', 'pdf', 'recipes'] })
      expect(entry('/pdfjs/standard_fonts/a')).toMatchObject({ engine: 'renderer', groups: ['applications', 'files', 'pdf', 'recipes'] })
      expect(entry('/assets/qpdf-A.wasm')).toMatchObject({ engine: 'qpdf', groups: ['applications', 'files', 'pdf', 'recipes'] })
      expect(entry('/models/matte.json')).toMatchObject({ groups: ['matte'] })
      expect(entry('/ocr/lang/hin.traineddata.gz')).toMatchObject({
        groups: ['hin'], sha: sha(compressed), decodedSha: sha(model), bytes: compressed.length,
      })
      const table = readFileSync(join(dir, 'offline-sizes.json'))
      const rows: SizeRow[] = [...JSON.parse(table.toString()).rows, { groups: [], bytes: table.length }]
      expect(estimate(rows, FULL).total).toBe(list.entries.reduce((n, e) => n + e.bytes, 0) - 3)
      expect(estimate(rows, ['qr']).total).toBe(table.length + 9 * 3)
      expect(estimate(rows, ['qr', 'images']).total).toBe(table.length + 10 * 3)
      // A crawler policy change must not alter the offline version or size.
      write('robots.txt', '# Cloudflare managed content\nUser-agent: *\nAllow: /\n')
      build(dir)
      expect(readPrecache(worker())).toEqual(list)
      expect(readFileSync(join(dir, 'offline-sizes.json'))).toEqual(table)
      // A response policy change must invalidate the cache even with identical bodies.
      const updated = '/*\n  Cache-Control: no-store\n'
      write('_headers', updated)
      build(dir)
      const next = readPrecache(worker())!
      expect(next.policy).toBe(sha(updated))
      expect(next.version).not.toBe(list.version)
      expect(next.entries).toEqual(list.entries)
      expect(readFileSync(join(dir, 'offline-sizes.json'))).toEqual(table)
      expect(checkServiceWorker(worker(), builtFiles(dir))).toEqual([])
    } finally { rmSync(dir, { recursive: true }) }
  })
})
