import { test, expect } from '@playwright/test'
import { PDFDocument } from 'pdf-lib'
import { caseFor } from './cases'
import { downloadResults, openTool, selectFiles, fx, pdfDoc, runAndDownload, readZip, run, status } from './helpers'

test('open-ended ranges use each document’s own page count', async ({ page }) => {
  await openTool(page, 'rotate')
  await selectFiles(page, [fx('two-pages.pdf'), fx('three-pages.pdf')])
  await page.getByRole('textbox', { name: 'Pages', exact: true }).fill('2-')
  const out = await runAndDownload(page)
  const doc = await PDFDocument.load(readZip(out.path)['three-pages-rotated.pdf']!)
  expect(doc.getPages().map(p => p.getRotation().angle)).toEqual([0, 90, 90])
})

test('stop and keep finishes one file and leaves the full batch available for a rerun', async ({ page }) => {
  await openTool(page, 'rotate')
  await selectFiles(page, [fx('two-pages.pdf'), fx('three-pages.pdf')])
  // Ask to finish in the same task that starts the worker; no timing assumptions.
  await page.evaluate(() => {
    document.querySelector<HTMLButtonElement>('.run-row .primary')!.click()
    const finish = [...document.querySelectorAll('.run-row button')].find(b => b.textContent === 'Stop and keep what’s done')
    if (!(finish instanceof HTMLButtonElement) || finish.hidden) throw new Error('Missing early finish action')
    finish.click()
  })
  await expect(page.locator('.results')).toContainText('Stopped early: 1 of 2 files was not started.')
  const out = await downloadResults(page)
  expect(out.name).toBe('two-pages-rotated.pdf')
  expect((await pdfDoc(out.path)).getPages().map(p => p.getRotation().angle)).toEqual([90, 90])
  expect(Object.keys(readZip((await runAndDownload(page)).path))).toHaveLength(2)
})

test('clear resets signed-file confirmation', async ({ page }) => {
  await openTool(page, 'watermark')
  await selectFiles(page, [fx('signed-like.pdf')])
  const box = page.getByLabel(/Continue even though/)
  await box.check()
  await page.getByRole('button', { name: 'Clear', exact: true }).click()
  await selectFiles(page, [fx('signed-like.pdf')])
  await expect(box).toBeVisible()
  await expect(box).not.toBeChecked()
})

test('Select none cannot process every page', async ({ page }) => {
  await openTool(page, 'rotate')
  await selectFiles(page, [fx('three-pages.pdf')])
  await page.getByRole('button', { name: 'Select none' }).click()
  await expect(page.getByRole('textbox', { name: 'Pages', exact: true })).toHaveValue('')
  await run(page)
  await expect(status(page)).toContainText('Enter the pages')
})

test('split hands all parts to rotate, then merge', async ({ page }) => {
  await openTool(page, 'split')
  await selectFiles(page, [fx('three-pages.pdf')])
  for (const tool of ['Rotate pages', 'Merge PDFs']) {
    await run(page)
    await page.locator('.use-in').getByRole('link', { name: tool }).click()
    await expect(page.locator('ul.files li')).toHaveCount(3)
  }
  await run(page)
  await expect(page.locator('a.download')).toHaveCount(1)
})

test('a batch can be protected and reopened together, with passwords cleared after each run', async ({ page }) => {
  await openTool(page, 'protect')
  await selectFiles(page, [fx('two-pages.pdf'), fx('three-pages.pdf')])
  await caseFor('protect').fill(page)
  await run(page)
  await expect(page.locator('.results a.download')).toHaveCount(2)
  await expect(page.getByLabel('Password', { exact: true })).toHaveValue('')
  await expect(page.getByLabel('Confirm password')).toHaveValue('')
  await expect(page.locator('.use-in a')).toHaveCount(1)
  await page.locator('.use-in').getByRole('link', { name: 'Remove password' }).click()
  await expect(page.locator('main h1')).toHaveText('Remove password')
  await expect(page.locator('ul.files li')).toHaveCount(2)
  await expect(page.getByLabel('Password', { exact: true })).toHaveValue('')
  await caseFor('unlock').fill(page)
  const parts = readZip((await runAndDownload(page)).path)
  await expect(page.getByLabel('Password', { exact: true })).toHaveValue('')
  expect((await PDFDocument.load(parts['two-pages-protected-unlocked.pdf']!)).getPageCount()).toBe(2)
  expect((await PDFDocument.load(parts['three-pages-protected-unlocked.pdf']!)).getPageCount()).toBe(3)
})

test('compression compares sizes and images without generating a download', async ({ page }) => {
  await openTool(page, 'compress')
  await selectFiles(page, [fx('photos.pdf')])
  await page.getByLabel('Target size in KB').fill('500')
  await page.getByText('Advanced', { exact: true }).click()
  await page.getByLabel('Use custom quality').check()
  await page.getByLabel('Custom JPEG quality').fill('65')
  await page.getByLabel('Convert re-saved pictures').check()
  await page.getByRole('button', { name: 'Estimate size and compare' }).click()
  await expect(page.locator('.preview-holder figure')).toHaveCount(2)
  await expect(page.locator('a.download')).toHaveCount(0)
  await run(page)
  await expect(page.locator('a.download')).toHaveCount(1)
})

test('directory search filters tools and recovers from no matches', async ({ page }) => {
  await page.goto('/')
  const search = page.getByRole('searchbox', { name: 'Find a tool' })
  await search.fill('zzzz')
  await expect(page.getByText(/No matching tools/)).toBeVisible()
  await search.fill('image watermark')
  await expect(page.getByRole('link', { name: 'Image watermark' })).toBeVisible()
})
