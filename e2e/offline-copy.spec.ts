import { test, expect, type Page } from '@playwright/test'
import { caseFor } from './cases'
import { choose, cspViolations, fx, LEAK_MARKER, LEAK_PASSWORD, openTool, readPdfTexts, run, runAndDownload, selectFiles, status, useResult } from './helpers'

// Issue #4: the opt-in offline copy. A service worker is registered only after
// "Make available offline" is clicked; it stores the app's own files only, the
// app then cold-starts and processes a file with no network, and "Remove
// offline copy" leaves no registration and no cache behind.

const offlineStatus = (page: Page) => page.locator('p.offline-status')
const makeBtn = (page: Page) => page.getByRole('button', { name: 'Make available offline' })
const removeBtn = (page: Page) => page.getByRole('button', { name: 'Remove offline copy' })

async function storageSnapshot(page: Page) {
  return page.evaluate(async () => {
    const regs = 'serviceWorker' in navigator ? await navigator.serviceWorker.getRegistrations() : []
    const names = 'caches' in self ? await caches.keys() : []
    const local = Object.keys(localStorage).filter(k => k !== 'theme')
    const session = Object.keys(sessionStorage)
    const idb = typeof indexedDB.databases === 'function' ? (await indexedDB.databases()).map(d => d.name) : []
    const entries: string[] = []
    for (const n of names) for (const r of await (await caches.open(n)).keys()) entries.push(r.url)
    return { regs: regs.length, names, entries, other: [...local, ...session, ...idb] }
  })
}

// The paths the built service worker would store (the list scripts/precache.mjs writes into it).
async function precacheUrls(page: Page): Promise<Set<string>> {
  const src = await (await page.request.get('/sw.js')).text()
  const m = /\/\*__PRECACHE__\*\/([\s\S]*?)\/\*__END__\*\//.exec(src)
  expect(m, 'dist/sw.js carries the precache list').not.toBeNull()
  const list = JSON.parse(m![1]!) as { version: string; entries: { url: string }[] }
  return new Set(list.entries.map(e => e.url))
}

async function optIn(page: Page) {
  await page.goto('/#/about')
  await expect(offlineStatus(page)).toContainText('Not available offline')
  await makeBtn(page).click()
  await expect(offlineStatus(page)).toContainText('Available offline.', { timeout: 60_000 })
  await expect(removeBtn(page)).toBeVisible()
}

test.describe('opt-in offline copy', () => {
  for (const denied of ['caches', 'serviceWorker'] as const) {
    test(`Word counter still runs when the ${denied} getter throws`, async ({ page }) => {
      const errors: Error[] = []
      page.on('pageerror', error => errors.push(error))
      await page.addInitScript(api => {
        const target = api === 'caches' ? window : navigator
        const original = Object.getOwnPropertyDescriptor(target, api)
        Object.defineProperty(target, api, {
          configurable: true,
          get() { throw new DOMException('Storage denied', 'SecurityError') },
        })
        window.addEventListener('restore-storage', () => {
          if (original) Object.defineProperty(target, api, original)
          else Reflect.deleteProperty(target, api)
        }, { once: true })
      }, denied)
      await page.goto('/#/word-count')
      await expect(offlineStatus(page)).toContainText('can’t keep an offline copy')
      await page.getByLabel('Input text', { exact: true }).fill('Three synthetic words')
      await run(page)
      await expect(page.getByLabel('Result text')).toHaveValue(/Words: 3\b/)
      expect(errors).toEqual([])
      await page.evaluate(() => window.dispatchEvent(new Event('restore-storage')))
      expect(await storageSnapshot(page)).toEqual({ regs: 0, names: [], entries: [], other: [] })
    })
  }

  test('nothing is registered or stored until the button is clicked', async ({ page }) => {
    await page.goto('/#/about')
    await expect(offlineStatus(page)).toContainText('Not available offline')
    await openTool(page, 'merge')
    await expect(offlineStatus(page)).toContainText('Not available offline')
    await expect(makeBtn(page)).toBeVisible()
    expect(await storageSnapshot(page)).toEqual({ regs: 0, names: [], entries: [], other: [] })
  })

  test('after opt-in only app files are cached, and a run stores no document data', async ({ page }) => {
    // A cache left by an older version of the app is deleted when the new
    // version activates (versioned cache names, cleanup on update).
    await page.goto('/#/about')
    await page.evaluate(async () => { await (await caches.open('pdf-esdy-offline-0000000000000000')).put('/assets/old.js', new Response('old')) })
    await optIn(page)
    const c = caseFor('protect')
    await openTool(page, 'protect')
    await expect(offlineStatus(page)).toContainText('Available offline.')
    await selectFiles(page, c.files)
    await c.fill(page)
    await runAndDownload(page)
    page.once('dialog', d => void d.accept()) // Clear asks first when there are results
    await page.getByRole('button', { name: 'Clear', exact: true }).click()
    await expect(status(page)).toContainText('Cleared')

    const allowed = await precacheUrls(page)
    const snap = await storageSnapshot(page)
    expect(snap.regs).toBe(1)
    expect(snap.other).toEqual([])
    expect(snap.names).toHaveLength(1)
    expect(snap.names[0]).not.toBe('pdf-esdy-offline-0000000000000000')
    expect(snap.names[0]).toMatch(/^pdf-esdy-offline-[0-9a-f]{16}$/)
    const origin = new URL(page.url()).origin
    // Besides listed app files, one completion record (paths and content hashes
    // only) that lets a later update reuse unchanged files.
    expect(snap.entries.filter(u => new URL(u).pathname === '/sw-precache.json')).toHaveLength(1)
    for (const u of snap.entries) {
      expect(u.startsWith(`${origin}/`), u).toBe(true)
      const path = new URL(u).pathname
      expect(allowed.has(path) || path === '/sw-precache.json', u).toBe(true)
    }
    // Exactly one OCR core (the one this browser would load).
    expect(snap.entries.filter(u => u.includes('/ocr/core/'))).toHaveLength(1)
    for (const lang of ['eng', 'hin', 'guj']) expect(snap.entries).toContain(`${origin}/ocr/lang/${lang}.traineddata.gz`)
    expect(snap.entries).not.toContain(`${origin}/models/matte.json`)
    // Full means every built application file other than the two unused
    // OCR cores and the separately opted-in background removal model.
    expect(snap.entries).toHaveLength(allowed.size - 3 + 1) // plus the completion record
    // No cached URL or body contains the marker file name or the password.
    const hits = await page.evaluate(async (needles) => {
      const found: string[] = []
      for (const n of await caches.keys()) {
        const cache = await caches.open(n)
        for (const req of await cache.keys()) {
          if (needles.some(s => req.url.includes(s))) found.push(req.url)
          const body = new Uint8Array(await (await cache.match(req))!.arrayBuffer())
          let text = ''
          for (let i = 0; i < body.length; i += 65536) text += String.fromCharCode(...body.subarray(i, i + 65536))
          if (needles.some(s => text.includes(s))) found.push(`body of ${req.url}`)
        }
      }
      return found
    }, [LEAK_MARKER, LEAK_PASSWORD])
    expect(hits).toEqual([])
  })

  test('control: without the copy, a cold start offline does not load the app', async ({ page, context, browserName }) => {
    // Firefox's offline mode answers from its HTTP cache even for no-cache
    // responses, so this control only means something in Chromium and WebKit.
    // The cold-start test below checks, on every engine, that the page was
    // answered by the service worker.
    test.skip(browserName === 'firefox', 'Firefox offline mode serves its HTTP cache; see the cold-start test')
    await page.goto('/#/about')
    await page.close()
    await context.setOffline(true)
    const cold = await context.newPage()
    const loaded = await cold.goto('/#/merge').then(() => true, () => false)
    if (loaded) await expect(cold.locator('input[type=file]')).toHaveCount(0)
  })

  test('cold start offline, merge and edit offline, then remove the copy', async ({ page, context }) => {
    await optIn(page)
    await page.close()

    await context.setOffline(true)
    const cold = await context.newPage()
    const csp = await cspViolations(cold)
    const nav = await cold.goto('/#/merge')
    await expect(cold.locator('input[type=file]')).toBeEnabled()
    expect(await cold.evaluate(() => navigator.serviceWorker.controller !== null)).toBe(true)
    // The page itself was answered by the service worker's fetch handler.
    expect(nav?.fromServiceWorker()).toBe(true)
    await selectFiles(cold, [fx('three-pages.pdf'), fx('two-pages.pdf')])
    const out = await runAndDownload(cold)
    expect(await readPdfTexts(out.path)).toHaveLength(5)
    // The editor and its stylesheet have not yet been loaded in this tab.
    await cold.locator('.use-in summary').click()
    await cold.locator('.use-in').getByRole('link', { name: 'PDF editor' }).click()
    await expect(cold.locator('ul.files li')).toHaveCount(1)
    await caseFor('editor').fill(cold)
    const edited = await readPdfTexts((await runAndDownload(cold)).path)
    expect(edited).toHaveLength(5)
    expect(edited[0]).toContain(`Edited ${LEAK_MARKER}`)
    await cold.locator('.use-in summary').click()
    await cold.locator('.use-in').getByRole('link', { name: 'PDF workflows' }).click()
    await expect(cold.locator('.workflow-steps > li')).toHaveCount(2)
    const prepared = await runAndDownload(cold)
    expect(await readPdfTexts(prepared.path)).toHaveLength(5)
    expect(await csp.violations()).toEqual([])

    await context.setOffline(false)
    await removeBtn(cold).click()
    await expect(offlineStatus(cold)).toContainText('Offline copy removed.')
    await expect(makeBtn(cold)).toBeVisible()
    expect(await storageSnapshot(cold)).toEqual({ regs: 0, names: [], entries: [], other: [] })
    // Still clean after a reload (the old worker no longer controls the page).
    await cold.reload()
    await expect(offlineStatus(cold)).toContainText('Not available offline')
    expect(await storageSnapshot(cold)).toEqual({ regs: 0, names: [], entries: [], other: [] })
  })
})

test('cold offline start: text worker → QR → decode → create ZIP', async ({ page, context }) => {
  await optIn(page)
  await page.close()
  await context.setOffline(true)
  const cold = await context.newPage()
  const csp = await cspViolations(cold)
  const nav = await cold.goto('/#/replace')
  expect(nav?.fromServiceWorker()).toBe(true)
  await cold.getByLabel('Input text', { exact: true }).fill(`Before ${LEAK_MARKER}`)
  await cold.getByLabel('Find', { exact: true }).fill('Before')
  await cold.getByLabel('Replace with').fill('After')
  await run(cold)
  for (const id of ['make-qr', 'read-qr', 'zip']) {
    await useResult(cold, id)
    await expect(cold.locator('ul.files li')).toHaveCount(1)
    await run(cold)
    await expect(status(cold)).toHaveAttribute('data-state', 'done')
    if (id === 'read-qr') await expect(cold.getByLabel('Result text')).toHaveValue(`After ${LEAK_MARKER}`)
  }
  await expect(cold.locator('a.download')).toHaveText('archive.zip')
  expect(await csp.violations()).toEqual([])
  expect(csp.pageErrors).toEqual([])
  await context.setOffline(false)
})

test('offline: the third-party notices page opens from the saved copy', async ({ page, context }) => {
  await optIn(page)
  await context.setOffline(true)
  const res = await page.goto('/third-party-notices.txt')
  expect(res?.ok()).toBe(true)
  expect(await page.locator('body').textContent()).toMatch(/pdf-lib/i)
  await context.setOffline(false)
})

test('offline copy: when the browser drops the saved files, the page says so and can save them again', async ({ page }) => {
  await optIn(page)
  await page.evaluate(async () => { for (const n of await caches.keys()) await caches.delete(n) })
  await page.reload()
  await expect(offlineStatus(page)).toContainText('saved files are gone')
  await expect(removeBtn(page)).toBeVisible()
  await page.getByRole('button', { name: 'Save the offline copy again' }).click()
  await expect(offlineStatus(page)).toContainText('Available offline.', { timeout: 60_000 })
})

test('cold offline OCR can switch languages and hand off searchable text', async ({ page, context }) => {
  test.setTimeout(180_000)
  await optIn(page)
  await page.close()
  await context.setOffline(true)
  const cold = await context.newPage()
  const nav = await cold.goto('/#/ocr')
  expect(nav?.fromServiceWorker()).toBe(true)
  for (const [language, code, word] of [['Hindi', 'hin', 'भारत'], ['Gujarati', 'guj', 'ગુજરાત']] as const) {
    if (code === 'guj') {
      cold.once('dialog', d => void d.accept())
      await cold.getByRole('button', { name: 'Clear', exact: true }).click()
      await expect(status(cold)).toContainText('Cleared')
    }
    await selectFiles(cold, [fx(`scan-${code}.pdf`)])
    await choose(cold, 'OCR language', language)
    const out = await runAndDownload(cold)
    expect((await readPdfTexts(out.path))[0]).toContain(word)
  }
  await cold.locator('.use-in').getByRole('link', { name: 'Search across PDFs' }).click()
  const query = cold.getByLabel('Find text', { exact: true })
  await query.fill('ગુજરાત')
  await query.press('Enter')
  await expect(cold.locator('.pdf-excerpt mark').first()).toHaveText('ગુજરાત')
  expect((await storageSnapshot(cold)).other).toEqual([])
})
