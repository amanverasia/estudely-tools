import { gzipSync } from 'node:zlib'
import { describe, expect, it } from 'vitest'
import { checkFiles, checkServiceWorker, KILL_SWITCH, MAX_BYTES, MAX_FILES, unknownHosts } from '../scripts/manifest-lib.mjs'
import { assetInfo, precacheList } from '../scripts/precache-lib.mjs'

const f = (path: string, bytes = 100) => ({ path, bytes })
const noText = () => ''

describe('manifest check', () => {
  it('passes a clean list', () => {
    const files = [f('index.html'), f('assets/index-abc.js'), f('assets/qpdf-abc.wasm', 5_000_000), f('pdfjs/cmaps/a.bcmap')]
    const text = (p: string) => (p === 'index.html'
      ? '<script type="module" src="/assets/index-abc.js"></script><link href="https://estudely.com/">'
      : 'const NS = "http://www.w3.org/2000/svg"; const x = "https://foo.bar"; fetch("/pdfjs/x")')
    expect(checkFiles(files, text)).toEqual([])
  })

  it('fails when there are too many files', () => {
    const files = Array.from({ length: MAX_FILES + 1 }, (_, i) => f(`a/${i}.txt`))
    const errors = checkFiles(files, noText)
    expect(errors).toHaveLength(1)
    expect(errors[0]).toMatch(/too many files/)
  })

  it('allows exactly MAX_FILES and MAX_BYTES, and fails one byte over', () => {
    expect(checkFiles(Array.from({ length: MAX_FILES }, (_, i) => f(`a/${i}.txt`)), noText)).toEqual([])
    expect(checkFiles([f('assets/big.wasm', MAX_BYTES)], noText)).toEqual([])
    expect(checkFiles([f('assets/big.wasm', MAX_BYTES + 1)], noText)[0]).toMatch(/big\.wasm is .* > 25 MiB/)
  })

  it('fails on an oversize file', () => {
    expect(checkFiles([f('assets/huge.wasm', 26 * 1024 * 1024)], noText)[0]).toMatch(/huge\.wasm/)
  })

  it('fails on a test chunk, a fixture chunk and a source map', () => {
    expect(checkFiles([f('assets/page-tools.test-AbC123.js')], noText)[0]).toMatch(/page-tools\.test-AbC123\.js must not ship/)
    expect(checkFiles([f('assets/page.test.js')], noText)[0]).toMatch(/must not ship/)
    expect(checkFiles([f('assets/fixtures-Xy9.js')], noText)[0]).toMatch(/fixtures-Xy9\.js must not ship/)
    expect(checkFiles([f('assets/index-abc.js.map')], noText)[0]).toMatch(/index-abc\.js\.map must not ship/)
  })

  it('does not flag ordinary names that merely contain "test" or "fixtures"', () => {
    expect(checkFiles([f('assets/latest-abc.js'), f('assets/fixturesGuide.txt')], noText)).toEqual([])
  })

  it('fails on a remote fetch or importScripts in shipped JavaScript', () => {
    const text = (p: string) => p === 'assets/worker.js' ? 'fetch("https://evil.example/x.json"); importScripts(`https://cdn.example/a.js`)' : ''
    const errors = checkFiles([f('assets/worker.js'), f('assets/clean.js')], text)
    expect(errors.length).toBeGreaterThanOrEqual(1)
    expect(errors[0]).toMatch(/assets\/worker\.js references remote URLs/)
  })

  it('fails on a remote src or href attribute in HTML', () => {
    const errors = checkFiles([f('index.html')], () => '<script src="https://cdn.example/x.js"></script>')
    expect(errors[0]).toMatch(/index\.html references remote URLs/)
  })

  it('ignores namespace and constant strings inside bundled libraries', () => {
    const lib = 'var a="http://www.w3.org/1999/xhtml",b="https://foo.bar",c="http://example.com/x"'
    expect(checkFiles([f('assets/lib.js')], () => lib)).toEqual([])
  })

  it('fails on a host that is not on the allowlist, however the URL is used', () => {
    const errors = checkFiles([f('assets/a.js')], () => 'const u = "https://tracker.example.net/p"; load(u)')
    expect(errors).toHaveLength(1)
    expect(errors[0]).toMatch(/assets\/a\.js mentions non-allowlisted hosts: tracker\.example\.net/)
  })

  it('unknownHosts accepts licence/doc hosts and skips template holes', () => {
    expect(unknownHosts('See https://rolldown.rs/in-depth/bundling-cjs#require-external-modules for more details.')).toEqual([])
    expect(unknownHosts('https://rolldown.rs/other')).toEqual(['rolldown.rs'])
    expect(unknownHosts('see https://github.com/x/y and http://www.apache.org/licenses/ and http://${e}')).toEqual([])
    expect(unknownHosts('x "http://Evil.test:8080/a" y')).toEqual(['evil.test'])
  })
})

describe('tesseract.js CDN fallbacks (scripts/tesseract-no-cdn.mjs)', async () => {
  const { stripCdn, DEAD_PATH } = await import('../scripts/tesseract-no-cdn.mjs')
  it('rewrites every CDN default to a same-origin dead path', () => {
    const code = 'a||"https://cdn.jsdelivr.net/npm/tesseract.js-core@v".concat(v);b||"https://cdn.jsdelivr.net/npm/@tesseract.js-data/"'
    const out = stripCdn(code, 2, 'x.js')
    expect(out).not.toContain('jsdelivr')
    expect(out).toContain(`"${DEAD_PATH}tesseract.js-core@v"`)
    expect(unknownHosts(out)).toEqual([])
  })
  it('fails loudly when the number of defaults changes', () => {
    expect(() => stripCdn('"https://cdn.jsdelivr.net/npm/x"', 2, 'worker.min.js')).toThrow(/expected 2 .* found 1/)
  })
})

describe('offline-copy service worker check', () => {
  const worker = (inventory: unknown) => `const PRECACHE = /*__PRECACHE__*/${JSON.stringify(inventory)}/*__END__*/`
  const files = [
    ...['index.html', 'assets/index-abc.js', 'assets/index-abc.css', 'theme-init.js', 'sw.js', '_headers',
      'robots.txt', 'assets/x.js.map', '.vite/manifest.json'].map(path => assetInfo(path, Buffer.from(path))),
    { ...assetInfo('ocr/core/tesseract-core-simd-lstm.wasm.js', Buffer.from('core')), groups: ['eng', 'hin', 'guj'], engine: 'ocr' },
    { ...assetInfo('ocr/lang/eng.traineddata.gz', gzipSync('model')), groups: ['eng'] },
  ]
  const list = precacheList(files)
  const errors = (inventory: unknown) => checkServiceWorker(worker(inventory), files).join('\n')
  const change = (url: string, patch: object) => errors({
    ...list, entries: list.entries.map(e => e.url === url ? { ...e, ...patch } : e),
  })

  it('passes a complete inventory with the build’s intentional exclusions', () => {
    expect(checkServiceWorker(worker(list), files)).toEqual([])
  })
  it('fails when sw.js is missing', () => {
    expect(checkServiceWorker(null, files)[0]).toMatch(/sw\.js is missing/)
  })
  it('fails on the unbuilt placeholder (null list): precache.mjs did not run', () => {
    expect(errors(null)).toMatch(/empty precache list/)
  })
  it('fails when the placeholder is gone or unreadable', () => {
    expect(checkServiceWorker('self.addEventListener("fetch", () => {})', files)[0]).toMatch(/no readable precache list/)
    expect(checkServiceWorker('/*__PRECACHE__*/{oops/*__END__*/', files)[0]).toMatch(/no readable precache list/)
  })
  it('requires all shell assets even when the root entry is present', () => {
    const rootOnly = errors({ ...list, entries: list.entries.filter(e => e.url === '/') })
    expect(rootOnly).toContain('missing required entry /assets/index-abc.js')
    expect(rootOnly).toContain('missing required entry /assets/index-abc.css')
    expect(errors({ ...list, entries: [] })).toMatch(/no entries/)
    expect(change('/', { url: '/index.html' })).toMatch(/does not include "\/"/)
    for (const url of ['/', '/assets/index-abc.js', '/assets/index-abc.css']) {
      expect(change(url, { groups: ['pdf'] })).toMatch(/shared shell/)
    }
  })
  it('rejects duplicate, unknown, excluded and noncanonical URLs', () => {
    expect(errors({ ...list, entries: [...list.entries, list.entries[0]] })).toMatch(/duplicate URL/)
    for (const url of ['/assets/gone.js', '/sw.js', '/_headers', '/robots.txt', 'theme-init.js']) {
      expect(change('/theme-init.js', { url })).toContain(`lists ${url}, which is not an eligible`)
    }
  })
  it('rejects malformed records, groups and feature probes before worker initialization', () => {
    expect(errors({ ...list, entries: [...list.entries, null] })).toMatch(/without a URL/)
    for (const probes of [undefined, {}, [], [[]], [['simd', [1]]]]) expect(errors({ ...list, probes })).toMatch(/OCR probes/)
    for (const groups of [undefined, null, 'pdf', ['unknown'], ['qr', 'qr']]) {
      expect(change('/theme-init.js', { groups })).toMatch(/invalid groups/)
    }
    expect(change('/theme-init.js', { engine: 'unknown' })).toMatch(/invalid engine/)
    expect(change('/ocr/core/tesseract-core-simd-lstm.wasm.js', { core: 'plain' })).toMatch(/wrong OCR core/)
  })
  it('matches byte counts and both raw and decoded hash prefixes to the built files', () => {
    const zeros = '0'.repeat(16)
    expect(change('/assets/index-abc.js', { bytes: 1 })).toMatch(/byte count/)
    expect(change('/theme-init.js', { sha: undefined })).toMatch(/content hash/)
    expect(errors({ ...list, entries: list.entries.map(e => ({ ...e, sha: zeros })) })).toMatch(/content hash/)
    const model = '/ocr/lang/eng.traineddata.gz'
    expect(change(model, { decodedSha: undefined })).toMatch(/decoded hash/)
    expect(change(model, { decodedSha: zeros })).toMatch(/decoded hash/)
    expect(change('/theme-init.js', { decodedSha: zeros })).toMatch(/decoded hash/)
  })
  it('requires the current version and policy even for unchanged response bodies', () => {
    expect(errors({ ...list, version: '0'.repeat(16) })).toMatch(/version/)
    expect(errors({ ...list, policy: undefined })).toMatch(/policy/)
    const updated = files.map(f => f.path === '_headers' ? assetInfo(f.path, Buffer.from('changed')) : f)
    expect(checkServiceWorker(worker(list), updated).join('\n')).toMatch(/policy.*_headers/)
  })
  it('rejects a stale estimate even if the worker was regenerated from its bytes', () => {
    const stale = [...files, assetInfo('offline-sizes.json', Buffer.from('{"rows":[]}'))]
    expect(checkServiceWorker(worker(precacheList(stale)), stale).join('\n')).toMatch(/selections do not match offline-sizes/)
  })
  it('only exempts a marked replacement without a precache placeholder', () => {
    expect(checkServiceWorker(`// ${KILL_SWITCH}\nself.registration.unregister()`, files)).toEqual([])
    expect(checkServiceWorker(`// ${KILL_SWITCH}\n${worker(null)}`, files)[0]).toMatch(/empty precache list/)
  })
})
