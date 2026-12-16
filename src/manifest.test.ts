import { describe, expect, it } from 'vitest'
import { checkFiles, checkServiceWorker, KILL_SWITCH, MAX_BYTES, MAX_FILES, unknownHosts } from '../scripts/manifest-lib.mjs'
import { injectPrecache } from '../scripts/precache-lib.mjs'
import { readFileSync } from 'node:fs'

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
  const SRC = readFileSync(new URL('../public/sw.js', import.meta.url), 'utf8')
  const SHA = '0123456789abcdef'
  const list = (urls: string[]) => ({ version: 'fedcba9876543210', entries: urls.map(url => ({ url, bytes: 1, sha: SHA })) })
  const PATHS = new Set(['index.html', 'assets/index-abc.js', 'sw.js', 'pdfjs/cmaps/a.bcmap'])

  it('passes a built sw.js whose every listed file exists', () => {
    expect(checkServiceWorker(injectPrecache(SRC, list(['/', '/assets/index-abc.js', '/pdfjs/cmaps/a.bcmap'])), PATHS)).toEqual([])
  })
  it('fails when sw.js is missing', () => {
    expect(checkServiceWorker(null, PATHS)[0]).toMatch(/sw\.js is missing/)
  })
  it('fails on the unbuilt placeholder (null list): precache.mjs did not run', () => {
    expect(checkServiceWorker(SRC, PATHS)[0]).toMatch(/empty precache list/)
  })
  it('fails when the placeholder is gone or unreadable', () => {
    expect(checkServiceWorker('self.addEventListener("fetch", () => {})', PATHS)[0]).toMatch(/no readable precache list/)
    expect(checkServiceWorker('/*__PRECACHE__*/{oops/*__END__*/', PATHS)[0]).toMatch(/no readable precache list/)
  })
  it('fails when a listed path is absent from dist/, or "/" or a hash is missing', () => {
    const errs = checkServiceWorker(injectPrecache(SRC, list(['/assets/index-abc.js', '/assets/gone.js'])), PATHS)
    expect(errs.join('\n')).toMatch(/does not include "\/"/)
    expect(errs.join('\n')).toMatch(/lists \/assets\/gone\.js, which is not in dist/)
    const noSha = { version: 'fedcba9876543210', entries: [{ url: '/', bytes: 1 }] }
    expect(checkServiceWorker(injectPrecache(SRC, noSha as never), PATHS)[0]).toMatch(/no content hash/)
    expect(checkServiceWorker(injectPrecache(SRC, { version: 'fedcba9876543210', entries: [] }), PATHS)[0]).toMatch(/no entries/)
  })
  it('accepts a kill-switch sw.js (no list) only with the marker', () => {
    expect(checkServiceWorker(`// ${KILL_SWITCH}\nself.registration.unregister()`, PATHS)).toEqual([])
  })
})
