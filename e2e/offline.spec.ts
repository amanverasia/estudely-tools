import { test, expect } from '@playwright/test'
import { caseFor } from './cases'
import { cspViolations, fx, openTool, pdfDoc, pngSize, readPdfTexts, readZip, runAndDownload, selectFiles, status, watchNetwork } from './helpers'

// Spec section 8: once a tool's assets have loaded, processing works with the
// network disabled. Fixtures here are the plain (non-marker) ones.
const OFFLINE_TOOLS = ['merge', 'rotate', 'watermark', 'protect', 'pdf-to-images', 'split-spreads', 'contact-sheet', 'repair'] as const

for (const id of OFFLINE_TOOLS) {
  test(`processes with networking disabled after warm-up: ${id}`, async ({ page, context }) => {
    const csp = await cspViolations(page)
    const c = caseFor(id)
    // Same options as the privacy cases, but with ordinary file names.
    const files = id === 'merge' ? [fx('three-pages.pdf'), fx('two-pages.pdf')] : [fx('three-pages.pdf')]
    await openTool(page, id)
    await selectFiles(page, files)
    await c.fill(page)
    const net = watchNetwork(page)
    await context.setOffline(true)
    const out = await runAndDownload(page)
    net.stop()
    expect(await csp.violations()).toEqual([])
    switch (id) {
      case 'merge': expect(await readPdfTexts(out.path)).toHaveLength(5); break
      case 'split-spreads': expect((await pdfDoc(out.path)).getPageCount()).toBe(6); break
      case 'contact-sheet': expect((await pdfDoc(out.path)).getPageCount()).toBe(1); break
      case 'repair': expect(await readPdfTexts(out.path)).toEqual(['Page 1', 'Page 2', 'Page 3']); break
      case 'rotate': expect((await pdfDoc(out.path)).getPages().map(p => p.getRotation().angle)).toEqual([90, 90, 90]); break
      case 'watermark': for (const t of await readPdfTexts(out.path)) expect(t).toContain('DRAFT'); break
      case 'protect': expect(await readPdfTexts(out.path, 'ESDY-LEAK-7f3a9c-pw')).toHaveLength(3); break
      case 'pdf-to-images': {
        const entries = Object.values(readZip(out.path))
        expect(entries).toHaveLength(3)
        expect(pngSize(entries[0]!).w).toBeGreaterThan(500)
      }
    }
  })
}

test('a tool that was never opened gives a clear message offline, not a hang', async ({ page, context }) => {
  await openTool(page, 'merge')
  await selectFiles(page, [fx('three-pages.pdf'), fx('two-pages.pdf')])
  await context.setOffline(true)
  await page.evaluate(() => { location.hash = '#/unlock' })
  const msg = page.locator('p.status[data-state=error]')
  await expect(msg).toBeVisible({ timeout: 15_000 })
  await expect(msg).toContainText("didn’t load")
  await expect(msg).not.toContainText(/upload/i)
  await expect(msg).not.toContainText(/not built/i)
})

test('Cancel, then run again with no network: the PDF engine does not need to be fetched again', async ({ page, context, browserName }) => {
  // Playwright's WebKit offline mode refuses even the worker script it already loaded, so a replacement worker cannot start there.
  test.skip(browserName === 'webkit', 'a new worker script cannot load in WebKit offline mode')
  const c = caseFor('protect')
  await openTool(page, 'protect')
  await selectFiles(page, [fx('three-pages.pdf')])
  await c.fill(page)
  await context.setOffline(true)
  // Start a run and cancel it in the same turn: the worker is terminated.
  await page.evaluate(() => {
    document.querySelector<HTMLButtonElement>('button.primary')!.click()
    ;[...document.querySelectorAll('button')].find(b => b.textContent === 'Cancel')!.click()
  })
  await expect(status(page)).toContainText('Cancelled.')
  const out = await runAndDownload(page)
  expect(await readPdfTexts(out.path, 'ESDY-LEAK-7f3a9c-pw')).toHaveLength(3)
})
