import { test, expect, type Page } from '@playwright/test'
import { choose, fx, LEAK_MARKER, openTool, readZip, run, runAndDownload, selectFiles, watchNetwork } from './helpers'
import { readFileSync } from 'node:fs'

// Leaving a tool, dropping files outside the dashed box, and the notices link.

async function dropOn(page: Page, selector: string, path: string) {
  const bytes = [...readFileSync(path)]
  await page.evaluate(({ selector, bytes }) => {
    const dt = new DataTransfer()
    dt.items.add(new File([new Uint8Array(bytes)], 'dropped.pdf', { type: 'application/pdf' }))
    for (const type of ['dragover', 'drop']) document.querySelector(selector)!.dispatchEvent(new DragEvent(type, { bubbles: true, cancelable: true, dataTransfer: dt }))
  }, { selector, bytes })
}

test('a PDF dropped on the heading is added, and the page is not replaced', async ({ page }) => {
  await openTool(page, 'merge')
  await selectFiles(page, [fx('two-pages.pdf')])
  await expect(page.locator('.run-row')).toBeHidden()
  await page.evaluate(() => { (window as unknown as { __kept: boolean }).__kept = true })
  await dropOn(page, 'main h1', fx('three-pages.pdf'))
  await expect(page.locator('ul.files li')).toHaveCount(2)
  await expect(page.locator('.run-row')).toBeVisible()
  expect(await page.evaluate(() => (window as unknown as { __kept?: boolean }).__kept)).toBe(true) // same document, no navigation
})

test('leaving a tool that holds files asks first; staying keeps them', async ({ page }) => {
  await openTool(page, 'merge')
  await selectFiles(page, [fx('two-pages.pdf')])
  const seen: string[] = []
  page.once('dialog', d => { seen.push(d.message()); void d.dismiss() })
  await page.getByRole('link', { name: 'about & privacy' }).click()
  await expect(page).toHaveURL(/#\/merge$/)
  await expect(page.locator('ul.files li')).toHaveCount(1)
  expect(seen[0]).toMatch(/stay only in this tab/)
  expect(seen[0]).not.toMatch(/two-pages/) // never names a file
  page.once('dialog', d => { void d.accept() })
  await page.getByRole('link', { name: 'about & privacy' }).click()
  await expect(page).toHaveURL(/#\/about$/)
})

test('with nothing selected, leaving a tool does not ask', async ({ page }) => {
  await openTool(page, 'merge')
  page.on('dialog', () => { throw new Error('unexpected dialog') })
  await page.getByRole('link', { name: 'about & privacy' }).click()
  await expect(page).toHaveURL(/#\/about$/)
})

test('the third-party notices link opens in a new tab', async ({ page }) => {
  await page.goto('/#/about')
  for (const link of await page.getByRole('link', { name: 'third-party notices' }).all()) {
    await expect(link).toHaveAttribute('target', '_blank')
    await expect(link).toHaveAttribute('rel', /noopener/)
  }
})

test('a browser that opens a result instead of saving it keeps the tool tab @mobile', async ({ page, context }) => {
  // Model an ignored `download` with a viewable Blob. A PDF viewer isn't
  // available in every headless engine. Real iPhone Share/Save needs #62.
  await openTool(page, 'pdf-to-text')
  await selectFiles(page, [fx('three-pages.pdf')])
  await run(page)
  const link = page.locator('.results a.download')
  const url = await link.getAttribute('href')
  await link.evaluate(a => a.removeAttribute('download'))
  const [viewer] = await Promise.all([context.waitForEvent('page'), link.click()])
  await expect(viewer.locator('body')).toContainText('Page 3')
  expect(await viewer.evaluate(() => window.opener === null)).toBe(true)
  await viewer.close()
  await expect(page).toHaveURL(/#\/pdf-to-text$/)
  await expect(page.locator('ul.files li')).toHaveCount(1)
  await expect(link).toHaveAttribute('href', url!)
})

test('a multi-part ZIP can be saved again without losing the split results @mobile', async ({ page }) => {
  await openTool(page, 'split')
  await selectFiles(page, [fx('big-100p.pdf')])
  await choose(page, 'Split', 'Every N pages')
  await page.getByLabel('Pages per file').fill('3')
  const out = await runAndDownload(page)
  expect(Object.keys(readZip(out.path))).toHaveLength(34)
  const [again] = await Promise.all([
    page.waitForEvent('download'),
    page.getByRole('button', { name: 'Save the zip' }).click(),
  ])
  expect(again.suggestedFilename()).toBe(out.name)
  expect(await again.failure()).toBeNull()
  await expect(page).toHaveURL(/#\/split$/)
  await expect(page.locator('.results a.download')).toHaveCount(34)
})

test('a result can be used in another tool without downloading it', async ({ page }) => {
  await openTool(page, 'rotate')
  await selectFiles(page, [fx('three-pages.pdf')])
  await runAndDownload(page)
  page.on('dialog', () => { throw new Error('leaving with a handoff must not ask') })
  await page.locator('.use-in').getByRole('link', { name: 'Compress PDF' }).press('Enter')
  await expect(page).toHaveURL(/#\/compress$/)
  await expect(page.locator('ul.files li')).toHaveCount(1)
  await expect(page.locator('ul.files')).toContainText('three-pages-rotated.pdf')
})

test('renaming and selecting split results updates both a previously saved ZIP and the next tool @mobile', async ({ page }) => {
  const net = watchNetwork(page)
  await openTool(page, 'split')
  await selectFiles(page, [fx('three-pages.pdf')])
  const original = readZip((await runAndDownload(page)).path)
  const [first, second, last] = Object.keys(original)
  const results = page.locator('.results')
  await results.getByRole('button', { name: `Rename ${first}` }).click()
  const name = results.getByRole('textbox', { name: 'File name' })
  await name.fill(LEAK_MARKER)
  await name.press('Enter')
  await expect(results.getByRole('link', { name: `${LEAK_MARKER}.pdf` })).toHaveAttribute('download', `${LEAK_MARKER}.pdf`)
  await results.getByRole('checkbox', { name: `Select ${second}` }).uncheck()
  await expect(results.locator('.result-batch')).toContainText('2 of 3 selected')
  const [download] = await Promise.all([
    page.waitForEvent('download'),
    results.getByRole('button', { name: 'Download selected (.zip)' }).click(),
  ])
  const updated = readZip(await download.path())
  expect(Object.keys(updated)).toEqual([`${LEAK_MARKER}.pdf`, last])
  expect(updated[`${LEAK_MARKER}.pdf`]).toEqual(original[first!])
  expect(updated[last!]).toEqual(original[last!])
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
  await results.getByRole('link', { name: 'Merge PDFs' }).click()
  await expect(page.locator('ul.files .name')).toHaveText([`${LEAK_MARKER}.pdf`, last!])
  expect(JSON.stringify([net.requests, net.pageUrls, page.url()])).not.toContain(LEAK_MARKER)
  net.stop()
})

test('Quick picks opens the full directory, an unknown address lists every tool, and #/Merge/ opens Merge', async ({ page }) => {
  await page.goto('/#/')
  await expect(page.locator('.tools a.chip')).toHaveText(['Application photo', 'Merge PDFs', 'Image to text', 'Create ZIP'])
  await page.locator('.more-categories summary').click()
  await page.locator('.categories a[href="#/all"]').click()
  await expect(page).toHaveURL(/#\/all$/)
  await expect(page.getByRole('heading', { level: 1, name: 'All tools' })).toBeVisible()
  await expect(page.getByRole('heading', { level: 2 })).toHaveText([
    'PDF / Organise', 'PDF / Convert', 'PDF / Edit', 'PDF / Secure', 'Images & audio', 'Applications & exams', 'Text', 'Files & archives', 'QR codes', 'Data, tables & finance',
  ])
  await page.locator('.categories a[href="#/pdf"]').click()
  await expect(page.locator('.tools a.chip:visible')).toHaveCount(45)
  await page.goto('/#/nope')
  await expect(page.getByRole('heading', { name: 'No such tool.' })).toBeVisible()
  await expect(page.getByRole('link', { name: 'Compress PDF' })).toBeVisible()
  await page.goto('/#/Merge/')
  await expect(page.getByRole('heading', { level: 1, name: 'Merge PDFs' })).toBeVisible()
})
