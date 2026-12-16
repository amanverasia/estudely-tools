import { test, expect } from '@playwright/test'
import { cspViolations, fx, openTool, readPdfTexts, runAndDownload, runButton, selectFiles, status, watchNetwork } from './helpers'

// Document-safety notices (issues #1, #2): non-blocking, factual, local only.

test('extract: a PDF with form fields and links shows notices and still runs', async ({ page }) => {
  const csp = await cspViolations(page)
  const net = watchNetwork(page)
  await openTool(page, 'extract')
  await selectFiles(page, [fx('rich.pdf')])
  const notices = page.locator('.notice')
  await expect(notices.filter({ hasText: 'form fields' })).toContainText('cannot be filled in')
  await expect(notices.filter({ hasText: 'links that jump to other pages' })).toBeVisible()
  await expect(notices.filter({ hasText: 'signed' })).toHaveCount(0)
  await page.getByLabel('Pages to keep').fill('1')
  const out = await runAndDownload(page)
  expect(await readPdfTexts(out.path)).toEqual(['Rich 1'])
  net.stop()
  expect(net.requests.every(r => r.method === 'GET' || r.method === 'HEAD')).toBe(true)
  expect(await csp.violations()).toEqual([])
})

test('watermark: a signed PDF says the output will no longer be validly signed', async ({ page }) => {
  await openTool(page, 'watermark')
  await selectFiles(page, [fx('signed-like.pdf')])
  const n = page.locator('.notice').filter({ hasText: 'is signed' })
  await expect(n).toContainText('no longer be validly signed')
  await expect(n).toContainText('cannot sign documents')
  // Not run until the person says they know: Run without the tick explains, then the tick lets it through.
  await runButton(page).click()
  await expect(status(page)).toContainText('digitally signed')
  await expect(page.locator('section.results')).toHaveCount(0)
  await page.getByLabel(/Continue even though the digital signature will no longer be valid/).check()
  await runAndDownload(page)
})

test('rotate: form fields and links give no notice (they are kept)', async ({ page }) => {
  await openTool(page, 'rotate')
  await selectFiles(page, [fx('rich.pdf')])
  await expect(page.getByRole('button', { name: 'Run' })).toBeEnabled()
  await expect(page.locator('.notice')).toHaveCount(0)
})

test('a plain PDF shows no notice', async ({ page }) => {
  await openTool(page, 'extract')
  await selectFiles(page, [fx('three-pages.pdf')])
  await expect(page.getByLabel('Pages to keep')).toBeVisible()
  await expect(page.locator('.notice')).toHaveCount(0)
})
