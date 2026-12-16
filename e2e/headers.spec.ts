import { test, expect } from '@playwright/test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { openTool } from './helpers'

test('GET / carries the _headers policy', async ({ request }) => {
  const r = await request.get('/')
  expect(r.status()).toBe(200)
  const h = r.headers()
  expect(h['content-type']).toContain('text/html')
  expect(h['cross-origin-opener-policy']).toBe('same-origin')
  expect(h['cross-origin-embedder-policy']).toBe('require-corp')
  expect(h['x-content-type-options']).toBe('nosniff')
  expect(h['referrer-policy']).toBe('no-referrer')
  // Hash routes share a document. Only this origin can ask for the scanner's
  // video input; microphone and geolocation remain disabled everywhere.
  expect(h['permissions-policy']).toBe('camera=(self), microphone=(), geolocation=(), interest-cohort=()')
  expect(h['cache-control']).toBe('no-cache')
  // Exactly the CSP committed in public/_headers.
  const file = readFileSync(join(import.meta.dirname, '..', 'public', '_headers'), 'utf8')
  const expected = file.match(/Content-Security-Policy:\s*(.+)/)![1]!.trim()
  expect(h['content-security-policy']).toBe(expected)
  expect(expected).toContain("script-src 'self' 'wasm-unsafe-eval'")
  expect(expected).toContain("connect-src 'self'")
  expect(expected).toContain("frame-ancestors 'none'")
})

test('assets: JS MIME + immutable cache, wasm MIME, cross-origin isolated', async ({ page }) => {
  const responses: { url: string; type: string; cache: string; status: number }[] = []
  page.on('response', r => responses.push({ url: r.url(), type: r.headers()['content-type'] ?? '', cache: r.headers()['cache-control'] ?? '', status: r.status() }))
  await openTool(page, 'protect') // loads the qpdf worker, so the wasm is requested
  await expect.poll(() => responses.some(r => r.url.endsWith('.wasm'))).toBe(true)

  const js = responses.find(r => /\/assets\/.+\.js$/.test(r.url))!
  expect(js.type).toMatch(/^(text|application)\/javascript/)
  expect(js.cache).toBe('public, max-age=31536000, immutable')

  const wasm = responses.find(r => r.url.endsWith('.wasm'))!
  expect(wasm.type).toBe('application/wasm')
  expect(wasm.cache).toBe('public, max-age=31536000, immutable')

  expect(await page.evaluate(() => crossOriginIsolated)).toBe(true)
  // Every subresource the page loaded was OK (nothing blocked by CORP/COEP).
  expect(responses.filter(r => r.status >= 400)).toEqual([])
})

test('a missing .js file is a 404, never index.html', async ({ request }) => {
  const r = await request.get('/assets/no-such-chunk-123.js')
  expect(r.status()).toBe(404)
  expect(r.headers()['content-type'] ?? '').not.toContain('text/html')
  expect(await r.text()).not.toContain('<html')
  const top = await request.get('/no-such-file.js')
  expect(top.status()).toBe(404)
  expect(top.headers()['content-type'] ?? '').not.toContain('text/html')
})

test('pdf.js data files are same-origin static files, revalidated on every use', async ({ request }) => {
  const r = await request.get('/pdfjs/standard_fonts/FoxitSerif.pfb')
  expect(r.status()).toBe(200)
  expect(r.headers()['cache-control']).toBe('no-cache')
  expect((await request.get('/pdfjs/standard_fonts/LiberationSans-Regular.ttf')).status()).toBe(404)
})

test('OCR engine files are same-origin static files, revalidated on every use', async ({ request }) => {
  for (const path of ['/ocr/worker.min.js', '/ocr/core/tesseract-core-simd-lstm.wasm.js', ...['eng', 'hin', 'guj'].map(lang => `/ocr/lang/${lang}.traineddata.gz`)]) {
    const r = await request.get(path)
    expect(r.status(), path).toBe(200)
    expect(r.headers()['cache-control'], path).toBe('no-cache')
    expect(r.headers()['cross-origin-resource-policy'], path).toBe('same-origin')
  }
  // The worker script must not mention a CDN (scripts/tesseract-no-cdn.mjs).
  expect(await (await request.get('/ocr/worker.min.js')).text()).not.toContain('jsdelivr')
  // The language data arrives as gzip bytes (tesseract.js un-gzips it, and also
  // accepts it already decoded if a server applies Content-Encoding).
  const body = await (await request.get('/ocr/lang/eng.traineddata.gz')).body()
  expect(body.length).toBeGreaterThan(1_000_000)
})

// PRIVACY.md Part 2: "sets no cookies of its own". No response from our origin
// may carry Set-Cookie, and the page and tool pages end up with no cookies.
test('sets no cookies: no Set-Cookie header and empty document.cookie', async ({ page, context }) => {
  const setCookie: string[] = []
  page.on('response', async r => {
    const origin = new URL(r.url()).origin
    if (origin !== new URL(page.url() === 'about:blank' ? r.url() : page.url()).origin) return
    const all = await r.headersArray().catch(() => [])
    if (all.some(h => h.name.toLowerCase() === 'set-cookie')) setCookie.push(r.url())
  })
  await openTool(page, 'protect') // loads the app shell, worker and wasm
  await page.goto('/#/about')
  expect(await page.evaluate(() => document.cookie)).toBe('')
  expect(await context.cookies()).toEqual([])
  expect(setCookie, 'responses with Set-Cookie').toEqual([])
  for (const path of ['/', '/third-party-notices.txt', '/robots.txt']) {
    const r = await page.request.get(path)
    expect(r.headersArray().map(h => h.name.toLowerCase())).not.toContain('set-cookie')
  }
})

test('sw.js (opt-in offline copy) is same-origin JS, revalidated, under the same CSP', async ({ request }) => {
  const r = await request.get('/sw.js')
  expect(r.status()).toBe(200)
  const h = r.headers()
  expect(h['content-type']).toMatch(/^(text|application)\/javascript/)
  // no-cache, so a new deploy's list reaches the browser's update check.
  expect(h['cache-control']).toBe('no-cache')
  expect(h['content-security-policy']).toContain("worker-src 'self'")
  expect(h['cross-origin-embedder-policy']).toBe('require-corp')
  const body = await r.text()
  expect(body).toMatch(/\/\*__PRECACHE__\*\/\{"version":"[0-9a-f]{16}"/)
  expect(body).not.toMatch(/https?:\/\//)
})
