import { test, expect } from '@playwright/test'
import { caseFor } from './cases'
import { LEAK_MARKER, openTool, runAndDownload, selectFiles, status } from './helpers'

// Spec section 7 and 10: after running with the marker fixture and clicking
// Clear, nothing application-managed keeps the document. By default (no click
// on "Make available offline", issue #4) there is no service worker and no
// Cache Storage at all; e2e/offline-copy.spec.ts covers the opted-in case,
// where only the service worker's cache of app files may exist.
for (const id of [
  'protect', 'merge', 'pdf-to-images', 'ocr', 'organise', 'crop', 'fill-forms', 'metadata', 'editor', 'image-watermark', 'compare', 'inspect', 'pdf-to-text',
  'submission', 'workflows', 'reader', 'search', 'duplicates', 'split-size', 'split-spreads', 'contact-sheet', 'bookmarks', 'tables', 'repair',
] as const) {
  test(`no persistence of document data after Clear: ${id}`, async ({ page }) => {
    const c = caseFor(id)
    await openTool(page, id)
    await selectFiles(page, c.files)
    await c.fill(page)
    await runAndDownload(page)
    page.once('dialog', d => void d.accept()) // Clear asks first when there are results
    await page.getByRole('button', { name: 'Clear', exact: true }).click()
    await expect(status(page)).toContainText('Cleared')

    const snapshot = await page.evaluate(async () => {
      const idb = typeof indexedDB.databases === 'function' ? await indexedDB.databases() : null
      const regs = 'serviceWorker' in navigator ? await navigator.serviceWorker.getRegistrations() : []
      return {
        local: Object.keys(localStorage),
        session: Object.keys(sessionStorage),
        idb: idb ? idb.map(d => d.name) : 'unsupported',
        caches: 'caches' in self ? await caches.keys() : [],
        regs: regs.length,
        text: document.body.textContent,
        blobLinks: document.querySelectorAll('a[href^="blob:"], img[src^="blob:"], image[href^="blob:"]').length,
        fields: [...document.querySelectorAll<HTMLInputElement>('input, textarea')].map(field => field.value),
        url: location.href,
      }
    })
    expect(snapshot.local.filter(k => k !== 'theme')).toEqual([])
    expect(snapshot.session).toEqual([])
    if (snapshot.idb === 'unsupported') test.info().annotations.push({ type: 'note', description: 'indexedDB.databases() unavailable in this browser; IndexedDB not enumerated' })
    else expect(snapshot.idb).toEqual([])
    expect(snapshot.caches).toEqual([])
    expect(snapshot.regs).toBe(0)
    await expect(page.locator('p.offline-status')).toContainText('Not available offline')
    expect(snapshot.text).not.toContain(LEAK_MARKER)
    expect(snapshot.fields.join('')).not.toContain(LEAK_MARKER)
    expect(snapshot.blobLinks).toBe(0)
    expect(snapshot.url).not.toContain(LEAK_MARKER)
  })
}

test('password inputs are blanked after a run', async ({ page }) => {
  const c = caseFor('protect')
  await openTool(page, 'protect')
  await selectFiles(page, c.files)
  await c.fill(page)
  await runAndDownload(page)
  for (const input of await page.locator('input[type=password]').all()) await expect(input).toHaveValue('')
})
