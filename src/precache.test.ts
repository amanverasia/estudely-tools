import { createHash } from 'node:crypto'
import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { injectPrecache, PLACEHOLDER, precacheList, readPrecache } from '../scripts/precache-lib.mjs'
import { estimate, FULL, type SizeRow } from './offline'

const sha256 = (t: string) => createHash('sha256').update(t).digest('hex')
const f = (path: string, sha = 'a'.repeat(64), bytes = 10) => ({ path, bytes, sha256: sha })
const FILES = [
  f('pdfjs/cmaps/b.bcmap'), f('index.html'), f('_headers'), f('sw.js'), f('assets/index-abc.js'), f('assets/x.js.map'),
  f('ocr/core/tesseract-core-lstm.wasm.js'), f('ocr/core/tesseract-core-simd-lstm.wasm.js'),
  f('ocr/core/tesseract-core-relaxedsimd-lstm.wasm.js'), f('ocr/lang/eng.traineddata.gz'), f('theme-init.js'),
]

describe('offline precache list', () => {
  it('lists app files only, "/" for index.html, sorted, without _headers, sw.js or maps', () => {
    const urls = precacheList(FILES, sha256).entries.map(e => e.url)
    expect(urls).toEqual([
      '/assets/index-abc.js', '/', '/ocr/core/tesseract-core-lstm.wasm.js',
      '/ocr/core/tesseract-core-relaxedsimd-lstm.wasm.js', '/ocr/core/tesseract-core-simd-lstm.wasm.js',
      '/ocr/lang/eng.traineddata.gz', '/pdfjs/cmaps/b.bcmap', '/theme-init.js',
    ])
  })

  it('tags the three OCR cores so the service worker stores one', () => {
    const cores = precacheList(FILES, sha256).entries.filter(e => e.core).map(e => [e.url.split('/').pop(), e.core])
    expect(cores).toEqual([
      ['tesseract-core-lstm.wasm.js', 'plain'],
      ['tesseract-core-relaxedsimd-lstm.wasm.js', 'relaxedsimd'],
      ['tesseract-core-simd-lstm.wasm.js', 'simd'],
    ])
  })

  it('has a deterministic version that changes with content but not with sw.js or order', () => {
    const v = precacheList(FILES, sha256).version
    expect(v).toMatch(/^[0-9a-f]{16}$/)
    expect(precacheList([...FILES].reverse(), sha256).version).toBe(v)
    expect(precacheList(FILES.map(x => (x.path === 'sw.js' ? { ...x, sha256: 'z' } : x)), sha256).version).toBe(v)
    expect(precacheList(FILES.map(x => (x.path === 'index.html' ? { ...x, sha256: 'z' } : x)), sha256).version).not.toBe(v)
  })

  it('gives every entry a content-hash prefix so an update can reuse unchanged files', () => {
    const files = [f('a.js', '1'.repeat(64)), f('b.js', '2'.repeat(64))]
    expect(precacheList(files, sha256).entries.map(e => e.sha)).toEqual(['1'.repeat(16), '2'.repeat(16)])
  })

  it('injects into public/sw.js, which ships with the placeholder and no list', () => {
    const src = readFileSync(new URL('../public/sw.js', import.meta.url), 'utf8')
    expect(src).toMatch(PLACEHOLDER)
    expect(src).toContain('/*__PRECACHE__*/null/*__END__*/')
    const list = precacheList(FILES, sha256)
    const out = injectPrecache(src, list)
    expect(out).toContain(`/*__PRECACHE__*/${JSON.stringify(list)}/*__END__*/`)
    // Re-running the step replaces the list (idempotent).
    expect(injectPrecache(out, list)).toBe(out)
    expect(readPrecache(out)).toEqual(list)
    expect(readPrecache(src)).toBeNull()
    expect(readPrecache('nothing')).toBeUndefined()
    expect(() => injectPrecache('nothing here', list)).toThrow(/placeholder/)
  })

  it('keeps public/sw.js to same-origin GETs of listed app files', () => {
    const src = readFileSync(new URL('../public/sw.js', import.meta.url), 'utf8')
    expect(src).toContain("req.method !== 'GET'")
    expect(src).toContain('url.origin !== self.location.origin')
    expect(src).toContain('URLS.has(key)')
    expect(src).not.toMatch(/https?:\/\//)
    expect(src).toContain('cache.put(entry.url,')
    expect(src).toContain('cache.put(META,')
    expect(src).toContain("const META = '/sw-precache.json'")
    expect(src).not.toContain('skipWaiting')
  })

  it('walks lazy imports, workers and overlapping collections, removing build metadata before shipping', () => {
    const dir = mkdtempSync(join(tmpdir(), 'esdy-offline-'))
    const write = (file: string, data: string) => {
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
      write('sw.js', readFileSync(new URL('../public/sw.js', import.meta.url), 'utf8'))
      write('robots.txt', 'User-agent: *\nAllow: /\n')
      for (const path of [...Object.values(manifest).map(chunk => chunk.file), 'assets/common.css', 'assets/read.worker.js',
        'assets/read.wasm', 'assets/pdf.worker.min-A.mjs', 'assets/ops.worker-A.js', 'assets/qpdf-A.wasm', 'pdfjs/standard_fonts/a',
        'ocr/worker.min.js', 'ocr/core/tesseract-core-lstm.wasm.js', 'ocr/lang/hin.traineddata.gz', 'models/matte.json', 'index.html']) {
        write(path, 'abc')
      }
      execFileSync(process.execPath, ['scripts/precache.mjs', dir])
      expect(readdirSync(dir)).not.toContain('.vite')
      const list = readPrecache(readFileSync(join(dir, 'sw.js'), 'utf8'))!
      const entry = (url: string) => list.entries.find(e => e.url === url)
      expect(entry('/robots.txt')).toBeUndefined()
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
      expect(entry('/ocr/lang/hin.traineddata.gz')).toMatchObject({ groups: ['hin'] })
      const table = readFileSync(join(dir, 'offline-sizes.json'))
      const rows: SizeRow[] = [...JSON.parse(table.toString()).rows, { groups: [], bytes: table.length }]
      expect(estimate(rows, FULL).total).toBe(list.entries.reduce((n, e) => n + e.bytes, 0) - 3)
      expect(estimate(rows, ['qr']).total).toBe(table.length + 9 * 3)
      expect(estimate(rows, ['qr', 'images']).total).toBe(table.length + 10 * 3)
      // A crawler policy change must not alter the offline version or size.
      write('robots.txt', '# Cloudflare managed content\nUser-agent: *\nAllow: /\n')
      execFileSync(process.execPath, ['scripts/precache.mjs', dir])
      expect(readPrecache(readFileSync(join(dir, 'sw.js'), 'utf8'))).toEqual(list)
      expect(readFileSync(join(dir, 'offline-sizes.json'))).toEqual(table)
    } finally { rmSync(dir, { recursive: true }) }
  })
})
