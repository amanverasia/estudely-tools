import { test, expect } from '@playwright/test'
import { choose, fx, openTool, readZip, run, runAndDownload, runButton, selectFiles, status } from './helpers'

// Review Focus #1 (encrypted input to a non-Unlock tool), #5 (cancel then
// rerun) and #2 (blank watermark), plus malformed input (spec section 9).

for (const name of ['encrypted.pdf', 'owner-only.pdf'] as const) {
  test(`${name} given to rotate: clear message, no download`, async ({ page }) => {
    await openTool(page, 'rotate')
    await selectFiles(page, [fx(name)], { wait: false })
    const msg = page.locator('p.status[data-state=error]')
    await expect(msg).toBeVisible()
    await expect(msg).toContainText('password-protected')
    await expect(msg).toContainText('Remove password')
    await expect(page.locator('section.results, a.download')).toHaveCount(0)
    await expect(page.locator('ul.files li')).toHaveCount(0) // nothing half-added
  })
}

for (const name of ['encrypted.pdf', 'owner-only.pdf'] as const) {
  test(`${name} given to merge: refused when added, the other file stays`, async ({ page }) => {
    await openTool(page, 'merge')
    await selectFiles(page, [fx(name), fx('two-pages.pdf')], { wait: false })
    await expect(status(page)).toContainText('password-protected')
    await expect(page.locator('ul.files li')).toHaveCount(1)
    await expect(page.locator('section.results, a.download')).toHaveCount(0)
  })
}

for (const tool of ['watermark', 'page-numbers', 'protect'] as const) {
  test(`encrypted.pdf given to ${tool}: refused when added, before any options are filled in`, async ({ page }) => {
    await openTool(page, tool)
    await selectFiles(page, [fx('encrypted.pdf')], { wait: false })
    await expect(status(page)).toContainText('password-protected')
    await expect(page.locator('ul.files li')).toHaveCount(0)
  })
}

test('not-a-pdf.pdf: "couldn\'t be read as a PDF"', async ({ page }) => {
  await openTool(page, 'rotate')
  await selectFiles(page, [fx('not-a-pdf.pdf')], { wait: false })
  await expect(status(page)).toContainText("couldn't be read as a PDF")
  await expect(page.locator('section.results, a.download')).toHaveCount(0)
})

test('Edit metadata keeps a valid input, edits and download on a rejected replacement', async ({ page }) => {
  await openTool(page, 'metadata')
  await selectFiles(page, [fx('three-pages.pdf')])
  const title = page.getByLabel('Title', { exact: true })
  await title.fill('Draft')
  await run(page)
  const link = page.locator('.results a.download')
  const href = await link.getAttribute('href')
  await selectFiles(page, [fx('not-a-pdf.pdf')], { wait: false })
  await expect(status(page)).toContainText("couldn't be read as a PDF")
  await expect(page.locator('ul.files .name')).toHaveText('three-pages.pdf')
  await expect(title).toHaveValue('Draft')
  await expect(link).toHaveAttribute('href', href!)
  await selectFiles(page, [fx('two-pages.pdf')])
  await expect(page.locator('ul.files .name')).toHaveText('two-pages.pdf')
  await expect(link).toHaveCount(0)
})

test('Try again retries a transient qpdf failure and consumes the Home handoff once', async ({ page }) => {
  let requests = 0
  await page.route(/\/qpdf[^/]*\.wasm$/, route => {
    if (++requests === 1) return route.fulfill({ status: 503 })
    return route.continue()
  })
  await page.goto('/#/')
  await page.locator('.drop input').setInputFiles(fx('three-pages.pdf'))
  await page.locator('.suggest a[href="#/compress"]').click()
  await page.getByRole('button', { name: 'Try again', exact: true }).click()
  await expect(page.locator('ul.files .name')).toHaveText('three-pages.pdf')
  await expect(page.locator('.drop input')).toBeEnabled()
  expect(requests).toBe(2)
  expect((await runAndDownload(page)).name).toMatch(/\.pdf$/)
})

test('blank watermark text shows a message and writes nothing', async ({ page }) => {
  await openTool(page, 'watermark')
  await selectFiles(page, [fx('three-pages.pdf')])
  await page.getByLabel('Text', { exact: true }).fill('   ')
  await run(page)
  await expect(status(page)).toContainText('Enter the watermark text')
  await expect(page.locator('section.results, a.download')).toHaveCount(0)
})

test('cancel mid-render, then rerun: no stale result, exactly 2 images', async ({ page }) => {
  await openTool(page, 'pdf-to-images')
  await selectFiles(page, [fx('big-100p.pdf')])
  await choose(page, 'Resolution', 'Print (300 dpi)')
  await runButton(page).click()
  const cancel = page.getByRole('button', { name: 'Cancel', exact: true })
  await expect(cancel).toBeVisible({ timeout: 1000 })
  await cancel.click()
  await expect(status(page)).toHaveText('Cancelled.')
  await expect(runButton(page)).toBeEnabled()
  await expect(page.locator('section.results, a.download')).toHaveCount(0)

  await choose(page, 'Resolution', 'Screen (72 dpi)')
  await page.getByLabel('Pages').fill('1-2')
  const out = await runAndDownload(page)
  expect(Object.keys(readZip(out.path))).toHaveLength(2)
  // Give a late stale result time to (wrongly) arrive; the UI must still show one result set.
  await page.waitForTimeout(1500)
  await expect(page.locator('section.results')).toHaveCount(1)
  await expect(status(page)).toContainText('Done')
})

test('unlock given a PDF with no password: explains, no download', async ({ page }) => {
  await openTool(page, 'unlock')
  await selectFiles(page, [fx('two-pages.pdf')])
  await page.getByLabel('Password', { exact: true }).fill('anything')
  await run(page)
  await expect(status(page)).toContainText('isn’t password-protected')
  await expect(page.locator('section.results, a.download')).toHaveCount(0)
})
