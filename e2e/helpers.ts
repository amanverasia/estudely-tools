import { expect, test, type BrowserContext, type Page, type Request } from '@playwright/test'
import { unzipSync } from 'fflate'
import { PDFDict, PDFDocument, PDFName, PDFRawStream } from 'pdf-lib'
import { getDocument } from 'pdfjs-dist/legacy/build/pdf.mjs'
import { mkdtempSync, readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

export const LEAK_MARKER = 'ESDY-LEAK-7f3a9c'
export const LEAK_PASSWORD = `${LEAK_MARKER}-pw`
const here = dirname(fileURLToPath(import.meta.url))
const STD_FONTS = join(here, '..', 'node_modules', 'pdfjs-dist', 'standard_fonts') + '/'
export const fx = (name: string) => join(here, 'fixtures', name)
// On macOS WebKit, Option+Tab includes buttons, links and the file picker
// even when the system's full keyboard navigation setting is off.
export const tabKey = (browserName: string) => browserName === 'webkit' && process.platform === 'darwin' ? 'Alt+Tab' : 'Tab'
// Separate repeated downloads with the same name, but keep them inside the
// test's own output directory so Playwright cleans up after successful runs.
export const tmpDir = () => mkdtempSync(test.info().outputPath('files-'))

// ---------------------------------------------------------------- network

// ---------------------------------------------------------------- live mode
// Against https://pdf.esdy.cc Cloudflare injects two things at the edge (zone-wide
// on esdy.cc, owner chose to leave it on): the Web Analytics beacon script and
// an inline JS-detections loader. Our CSP blocks both, so nothing is sent. Live
// runs tolerate exactly those two CSP-blocked events and
// assert that the beacon was blocked; anything else still fails. Cloudflare also
// sometimes adds a Content-Security-Policy-Report-Only header (its script monitor,
// report-uri csp-reporting.cloudflare.com); report-only violations are tolerated
// in live mode only when that exact header was seen on a response, because they
// block nothing. Our own enforced header is never relaxed. Local runs (the gate)
// allow nothing.
export const LIVE = /^https?:\/\//.test(process.env.PDF_BASE_URL ?? '') && !/^https?:\/\/(127\.0\.0\.1|localhost)(:|\/|$)/.test(process.env.PDF_BASE_URL ?? '')
export const CF_BEACON_URL = /^https:\/\/static\.cloudflareinsights\.com\/beacon\.min\.js(\/\w+)?$/
const CF_BEACON_VIOLATION = /^script-src-elem https:\/\/static\.cloudflareinsights\.com\/beacon\.min\.js(\/\w+)? <\?>$/
const CF_INLINE_VIOLATION = 'script-src-elem inline <SCRIPT>'
const CF_BEACON_CONSOLE = /^Loading the script 'https:\/\/static\.cloudflareinsights\.com\/beacon\.min\.js(\/\w+)?' violates the following Content Security Policy/
const CF_INLINE_CONSOLE = /^Executing inline script violates the following Content Security Policy/
const CF_REPORT_ONLY_HEADER = /report-uri https:\/\/csp-reporting\.cloudflare\.com\//
const REPORT_ONLY_CONSOLE = /The policy is report-only, so the violation has been logged but no further action has been taken\.$/

// Removes every message of the exact tolerated Cloudflare shapes (live mode only).
export function withoutCloudflare(list: string[], patterns: Array<string | RegExp>, found: string[]): string[] {
  if (!LIVE) return list
  const isCf = (x: string) => patterns.some(pat => (typeof pat === 'string' ? x === pat : pat.test(x)))
  found.push(...list.filter(isCf))
  return list.filter(x => !isCf(x))
}

export interface Recorded { url: string; method: string; postData: string | null; headers: Record<string, string>; resourceType: string }

// Records every request from the page and from its workers. The context-level
// listener is used because it also sees dedicated-worker traffic.
export function watchNetwork(page: Page) {
  const requests: Recorded[] = []
  const onRequest = (r: Request) => {
    let postData: string | null = null
    try { postData = r.postDataBuffer()?.toString('latin1') ?? null } catch { /* none */ }
    requests.push({ url: r.url(), method: r.method(), postData, headers: r.headers(), resourceType: r.resourceType() })
  }
  const injected: string[] = []   // Cloudflare beacon requests (live mode only)
  const failed = new Set<string>()
  const finished = new Set<string>()
  const onAny = (r: Request) => {
    if (LIVE && CF_BEACON_URL.test(r.url())) { injected.push(r.url()); return }
    onRequest(r)
  }
  const ctx: BrowserContext = page.context()
  ctx.on('request', onAny)
  ctx.on('requestfailed', (r: Request) => { failed.add(r.url()) })
  ctx.on('requestfinished', (r: Request) => { finished.add(r.url()) })
  const urls: string[] = []
  page.on('framenavigated', f => { if (f === page.mainFrame()) urls.push(f.url()) })
  return { requests, injected, failed, finished, pageUrls: urls, stop: () => ctx.off('request', onAny) }
}

// Live mode: every tolerated Cloudflare request must have been blocked, never completed.
export async function expectInjectionBlocked(net: ReturnType<typeof watchNetwork>) {
  for (const u of net.injected) {
    await expect.poll(() => net.failed.has(u), { message: `Cloudflare beacon was not blocked: ${u}` }).toBe(true)
    expect(net.finished.has(u), `Cloudflare beacon completed: ${u}`).toBe(false)
  }
}

// Collects CSP violations from the document (securitypolicyviolation) and,
// as a second net, console messages the browser prints for blocked loads.
export async function cspViolations(page: Page) {
  await page.addInitScript(() => {
    ;(window as unknown as { __csp: string[] }).__csp = []
    ;(window as unknown as { __cspRO: string[] }).__cspRO = []
    document.addEventListener('securitypolicyviolation', e => {
      const w = window as unknown as { __csp: string[]; __cspRO: string[] }
      if (e.disposition === 'report') { w.__cspRO.push(`${e.violatedDirective} ${e.blockedURI}`); return }
      ;(window as unknown as { __csp: string[] }).__csp.push(`${e.violatedDirective} ${e.blockedURI} <${(e.target as Element | null)?.tagName ?? '?'}>`)
    })
  })
  const rawConsole: string[] = []
  page.on('console', m => {
    const t = m.text()
    if (!/content security policy|refused to|violates the following/i.test(t)) return
    rawConsole.push(t)
  })
  const tolerated: string[] = []
  let cfReportOnlyHeader = false
  page.on('response', r => {
    const h = r.headers()['content-security-policy-report-only']
    if (h && CF_REPORT_ONLY_HEADER.test(h)) cfReportOnlyHeader = true
  })
  const pageErrors: string[] = []
  page.on('pageerror', e => pageErrors.push(String(e)))
  return {
    get consoleProblems() {
      const rest = withoutCloudflare(rawConsole, [CF_BEACON_CONSOLE, CF_INLINE_CONSOLE], tolerated)
      return LIVE && cfReportOnlyHeader ? rest.filter(t => !REPORT_ONLY_CONSOLE.test(t)) : rest
    },
    pageErrors, tolerated,
    violations: async () => {
      const { enforced, reportOnly } = await page.evaluate(() => {
        const w = window as unknown as { __csp?: string[]; __cspRO?: string[] }
        return { enforced: w.__csp ?? [], reportOnly: w.__cspRO ?? [] }
      })
      // Report-only entries count as violations unless live mode saw Cloudflare's own header.
      const ro = LIVE && cfReportOnlyHeader ? [] : reportOnly.map(x => `(report-only) ${x}`)
      return [...withoutCloudflare(enforced, [CF_BEACON_VIOLATION, CF_INLINE_VIOLATION], tolerated), ...ro]
    },
  }
}

// ------------------------------------------------------------- driving UI

export const status = (page: Page) => page.locator('p.status')
export const runButton = (page: Page) => page.locator('.run-row button.primary')

export async function openTool(page: Page, id: string) {
  await page.goto(`/#/${id}`)
  await expect(page.locator('.drop input[type=file]')).toBeEnabled()
  await expect(status(page)).not.toHaveText('Loading tool…')
}

// Pick one option of a radio group (the tools have no <select>s).
export async function choose(page: Page, group: string, option: string) {
  await page.getByRole('group', { name: group, exact: true }).getByLabel(option, { exact: true }).check()
}

// Wait for intake, even when the next step is to add a second file to a
// two-input tool and Run should still be hidden.
export async function selectFiles(page: Page, paths: string[], opts: { wait?: boolean } = {}) {
  await page.locator('.drop input[type=file]').setInputFiles(paths)
  if (opts.wait === false) return
  await expect(page.locator('ul.files li')).toHaveCount(paths.length)
  await expect(page.locator('ul.files')).toHaveAttribute('aria-busy', 'false')
  await expect(status(page)).not.toHaveAttribute('data-state', 'loading')
}

// Clicks Run and waits for either results or an error message.
export async function run(page: Page) {
  await runButton(page).click()
  const results = page.locator('section.results')
  const err = status(page).and(page.locator('[data-state=error]'))
  await expect(results.or(err)).toBeVisible({ timeout: 60_000 })
}

export async function useResult(page: Page, id: string) {
  const target = page.locator(`.use-in a[href="#/${id}"]`)
  if (!await target.isVisible()) await page.locator('.use-in summary').click()
  await target.click()
  await expect(page).toHaveURL(new RegExp(`#/${id}$`))
  await expect(status(page)).not.toHaveAttribute('data-state', /busy|loading/)
}

export async function runAndDownload(page: Page, opts: { timeout?: number } = {}): Promise<{ path: string; name: string }> {
  await runButton(page).click()
  const results = page.locator('section.results')
  const err = page.locator('p.status[data-state=error]')
  await expect(results.or(err)).toBeVisible({ timeout: opts.timeout ?? 60_000 })
  if (await err.isVisible()) throw new Error(`tool reported an error: ${await err.textContent()}`)
  return downloadResults(page)
}

export async function downloadResults(page: Page): Promise<{ path: string; name: string }> {
  const links = page.locator('section.results a.download')
  const zip = page.getByRole('button', { name: 'Download all (.zip)' })
  const [download] = await Promise.all([
    page.waitForEvent('download'),
    (await zip.count()) ? zip.click() : links.first().click(),
  ])
  const path = join(tmpDir(), download.suggestedFilename())
  await download.saveAs(path)
  return { path, name: download.suggestedFilename() }
}

// ------------------------------------------------------- output inspection

// Independent check: pdf.js (Node, legacy build), not the pdf-lib code under test.
export function openDownloadedPdf(path: string, password?: string) {
  const data = new Uint8Array(readFileSync(path))
  return getDocument({ data, password, useSystemFonts: false, standardFontDataUrl: STD_FONTS })
}

export async function readPdfTexts(path: string, password?: string): Promise<string[]> {
  const task = openDownloadedPdf(path, password)
  try {
    const pdf = await task.promise
    const out: string[] = []
    for (let i = 1; i <= pdf.numPages; i++) {
      const tc = await (await pdf.getPage(i)).getTextContent()
      out.push(tc.items.map(it => ('str' in it ? it.str : '')).join(' ').replace(/\s+/g, ' ').trim())
    }
    return out
  } finally { await task.destroy() }
}

export const readZip = (path: string) => unzipSync(new Uint8Array(readFileSync(path)))
export const pdfDoc = (path: string, opts: { ignoreEncryption?: boolean } = {}) => PDFDocument.load(readFileSync(path), opts)

export function pngSize(bytes: Uint8Array): { w: number; h: number } {
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  if (dv.getUint32(0) !== 0x89504e47) throw new Error('not a PNG')
  return { w: dv.getUint32(16), h: dv.getUint32(20) }
}

// Number of image XObjects each page references (pdf-lib, independent of the stamping code path).
export async function pageImageCounts(path: string): Promise<number[]> {
  const doc = await PDFDocument.load(readFileSync(path))
  return doc.getPages().map(p => {
    const xo = p.node.Resources()?.lookup(PDFName.of('XObject'))
    if (!(xo instanceof PDFDict)) return 0
    return xo.keys().filter(k => {
      const o = xo.lookup(k)
      return o instanceof PDFRawStream && o.dict.get(PDFName.of('Subtype')) === PDFName.of('Image')
    }).length
  })
}
