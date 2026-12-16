import { test, expect } from '@playwright/test'
import { readFileSync } from 'node:fs'
import { choose, cspViolations, fx, openTool, pngSize, runAndDownload, selectFiles, status } from './helpers'

// Rendering and image robustness (issues #3, #8, #20).

test('PDF to images: a resource blocked from loading gives a dedicated message (offline path)', async ({ page }) => {
  // Stand-in for "went offline before pdf.js had fetched this": the cMap file this
  // fixture needs fails to load.
  await page.route('**/pdfjs/cmaps/**', r => r.abort('internetdisconnected'))
  await openTool(page, 'pdf-to-images')
  await selectFiles(page, [fx('cmap-needed.pdf')])
  await choose(page, 'Resolution', 'Screen (72 dpi)')
  await page.locator('button.primary').click()
  const err = status(page)
  await expect(err).toHaveAttribute('data-state', 'error', { timeout: 30_000 })
  await expect(err).toContainText('needs a resource that wasn’t loaded before you went offline')
  await expect(err).not.toContainText('Something went wrong')
})

test('PDF to images: the same file renders when the resource is available (control)', async ({ page }) => {
  await openTool(page, 'pdf-to-images')
  await selectFiles(page, [fx('cmap-needed.pdf')])
  await choose(page, 'Resolution', 'Screen (72 dpi)')
  await runAndDownload(page)
})

test('PDF to images: a page over the pixel cap is reported with the dpi actually used', async ({ page }) => {
  const csp = await cspViolations(page)
  await openTool(page, 'pdf-to-images')
  await selectFiles(page, [fx('huge-page.pdf')])
  const out = await runAndDownload(page)
  const note = page.locator('section.results .notice')
  await expect(note).toContainText('page 1 (')
  await expect(note).toContainText('too large to render at 150 dpi')
  expect(await note.textContent()).toMatch(/page 1 \(\d+ dpi\)/)
  const { w, h } = pngSize(new Uint8Array(readFileSync(out.path))) // one page: a single PNG, not a ZIP
  expect(w * h).toBeLessThanOrEqual(16_777_216)
  expect(await csp.violations()).toEqual([])
})

test('PDF to images: a normal page has no resolution notice', async ({ page }) => {
  await openTool(page, 'pdf-to-images')
  await selectFiles(page, [fx('three-pages.pdf')])
  await runAndDownload(page)
  await expect(page.locator('section.results .notice')).toHaveCount(0)
})

test('Images to PDF: a mirrored JPEG the browser cannot decode gets a per-file warning', async ({ page }) => {
  await page.addInitScript(() => { window.createImageBitmap = () => Promise.reject(new Error('cannot decode')) })
  await openTool(page, 'images-to-pdf')
  await selectFiles(page, [fx('landscape-orient5.jpg'), fx('landscape-orient1.jpg')])
  await runAndDownload(page)
  const note = page.locator('section.results .notice', { hasText: 'mirrored photo' })
  await expect(note).toHaveCount(1)
  await expect(note).toContainText('landscape-orient5.jpg is a mirrored photo')
})

test('Images to PDF: a decodable mirrored JPEG gives no warning', async ({ page }) => {
  await openTool(page, 'images-to-pdf')
  await selectFiles(page, [fx('landscape-orient5.jpg')])
  await runAndDownload(page)
  await expect(page.locator('section.results .notice', { hasText: 'mirrored' })).toHaveCount(0)
  // The fixture stores no print size, so the page is sized at 96 px/in and says so (#44).
  await expect(page.locator('section.results .notice', { hasText: 'print size' })).toHaveCount(1)
})

test('PDF to images: text in a standard (not embedded) font still paints, with no Liberation request', async ({ page }) => {
  const asked: string[] = []
  page.on('request', r => { if (r.url().includes('Liberation')) asked.push(r.url()) })
  await openTool(page, 'pdf-to-images')
  await selectFiles(page, [fx('texty.pdf')])
  await choose(page, 'Resolution', 'Screen (72 dpi)')
  const out = await runAndDownload(page)
  // A blank page compresses to a tiny PNG; drawn text does not.
  expect(readFileSync(out.path).length).toBeGreaterThan(4000)
  expect(asked).toEqual([])
})
