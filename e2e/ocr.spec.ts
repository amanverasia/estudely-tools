import { test, expect, type Page } from '@playwright/test'
import { readFileSync } from 'node:fs'
import { choose, cspViolations, fx, openTool, pageImageCounts, readPdfTexts, runAndDownload, runButton, selectFiles, status, watchNetwork } from './helpers'

// OCR (#22): Tesseract (tesseract.js, wasm) reads pages rendered by pdf.js and
// the words are written back as an invisible text layer. The fixture scan.pdf
// is two pages that are each one picture of printed text, with no text at all
// (scripts/make-e2e-fixtures.mjs). Output text is read with pdf.js in Node.

test.describe.configure({ timeout: 180_000 })
const OCR_TIMEOUT = 150_000
const notes = (page: Page) => page.locator('section.results p.notice')
const words = (s: string) => s.toLowerCase().split(/[^a-z0-9]+/).filter(Boolean)

test('ocr: a scanned PDF becomes searchable and keeps its pictures @mobile', async ({ page }) => {
  expect(await readPdfTexts(fx('scan.pdf'))).toEqual(['', ''])
  await openTool(page, 'ocr')
  await selectFiles(page, [fx('scan.pdf')])
  await expect(page.getByLabel('English', { exact: true })).toBeChecked()
  const out = await runAndDownload(page, { timeout: OCR_TIMEOUT })
  expect(out.name).toBe('scan-ocr.pdf')
  const [p1, p2] = (await readPdfTexts(out.path)).map(words)
  for (const w of ['searchable', 'scanned', 'quick', 'brown', 'fox', 'lazy', 'dog', 'invoice', '4821', 'monday']) expect(p1).toContain(w)
  for (const w of ['second', 'page', 'scan', 'hello', 'synthetic', 'fixture']) expect(p2).toContain(w)
  // The page pictures are kept as they were: one image per page.
  expect(await pageImageCounts(out.path)).toEqual([1, 1])
})

for (const [language, code, phrase] of [['Hindi', 'hin', 'भारत'], ['Gujarati', 'guj', 'ગુજરાત']] as const) {
  test(`ocr: ${language} scan has a searchable Unicode layer with a local model`, async ({ page, baseURL }) => {
    const net = watchNetwork(page)
    await openTool(page, 'ocr')
    await selectFiles(page, [fx(`scan-${code}.pdf`)])
    await choose(page, 'OCR language', language)
    const out = await runAndDownload(page, { timeout: OCR_TIMEOUT })
    expect((await readPdfTexts(out.path))[0]).toContain(phrase)
    expect(await pageImageCounts(out.path)).toEqual([1])
    const origin = new URL(baseURL!).origin
    expect(net.requests.some(r => r.url === `${origin}/ocr/lang/${code}.traineddata.gz`)).toBe(true)
    expect(net.requests.every(r => new URL(r.url).origin === origin)).toBe(true)
  })
}

test('ocr: pages that already have text are skipped and the original is offered', async ({ page }) => {
  await openTool(page, 'ocr')
  await selectFiles(page, [fx('texty.pdf')])
  const out = await runAndDownload(page, { timeout: OCR_TIMEOUT })
  expect(out.name).toBe('texty.pdf')
  expect(readFileSync(out.path).equals(readFileSync(fx('texty.pdf')))).toBe(true)
  await expect(notes(page)).toContainText('Every page to read already has text, so nothing was read')
})

test('ocr: "Read them too" also reads pages with text', async ({ page }) => {
  await openTool(page, 'ocr')
  await selectFiles(page, [fx('texty.pdf')])
  await choose(page, 'Pages that already have text', 'Read them too')
  const out = await runAndDownload(page, { timeout: OCR_TIMEOUT })
  expect(out.name).toBe('texty-ocr.pdf')
  const texts = await readPdfTexts(out.path)
  expect(texts).toHaveLength(3)
  // The original text plus the recognised copy of it.
  for (const t of texts) expect(t.toLowerCase().split('selectable').length - 1).toBeGreaterThanOrEqual(2)
})

test('ocr: pages whose only text is a short label are still read (#51)', async ({ page }) => {
  await openTool(page, 'ocr')
  await selectFiles(page, [fx('three-pages.pdf')]) // each page says only "Page N"
  const out = await runAndDownload(page, { timeout: OCR_TIMEOUT })
  expect(out.name).toBe('three-pages-ocr.pdf')
})

for (const name of ['encrypted.pdf', 'owner-only.pdf'] as const) {
  test(`ocr refuses ${name} like the other tools`, async ({ page }) => {
    await openTool(page, 'ocr')
    await selectFiles(page, [fx(name)], { wait: false })
    const msg = page.locator('p.status[data-state=error]')
    await expect(msg).toContainText('password-protected')
    await expect(page.locator('ul.files li')).toHaveCount(0)
    await expect(page.locator('section.results')).toHaveCount(0)
  })
}

test('ocr: Cancel stops a run, and the next run still works', async ({ page }) => {
  await openTool(page, 'ocr')
  await selectFiles(page, [fx('scan.pdf')])
  await runButton(page).click()
  await expect(status(page)).toContainText(/Loading text recognition|Reading page/)
  await page.getByRole('button', { name: 'Cancel', exact: true }).click()
  await expect(status(page)).toContainText('Cancelled.')
  await expect(page.locator('section.results')).toHaveCount(0)
  const out = await runAndDownload(page, { timeout: OCR_TIMEOUT })
  expect(words((await readPdfTexts(out.path))[0]!)).toContain('quick')
})

test('ocr: works with networking disabled once the tool has loaded its files', async ({ page, context }) => {
  const csp = await cspViolations(page)
  await openTool(page, 'ocr')
  // Selecting a file starts the engine: worker script, wasm core, then the language data.
  const lang = page.waitForResponse(r => r.url().endsWith('/ocr/lang/eng.traineddata.gz') && r.ok(), { timeout: 60_000 })
  await selectFiles(page, [fx('scan.pdf')])
  await lang
  const net = watchNetwork(page)
  await context.setOffline(true)
  const out = await runAndDownload(page, { timeout: OCR_TIMEOUT })
  net.stop()
  expect(await csp.violations()).toEqual([])
  expect(words((await readPdfTexts(out.path))[0]!)).toContain('brown')
})

test('ocr: Cancel, then run again with networking disabled: the engine is reused, not downloaded again', async ({ page, context }) => {
  await openTool(page, 'ocr')
  const lang = page.waitForResponse(r => r.url().endsWith('/ocr/lang/eng.traineddata.gz') && r.ok(), { timeout: 60_000 })
  await selectFiles(page, [fx('scan.pdf')])
  await lang
  await context.setOffline(true)
  await runButton(page).click()
  await expect(status(page)).toContainText(/Loading text recognition|Reading page/)
  await page.getByRole('button', { name: 'Cancel', exact: true }).click()
  await expect(status(page)).toContainText('Cancelled.')
  const out = await runAndDownload(page, { timeout: OCR_TIMEOUT })
  expect(words((await readPdfTexts(out.path))[0]!)).toContain('quick')
})

test('ocr: the recognised words can be shown, per page', async ({ page }) => {
  await openTool(page, 'ocr')
  await selectFiles(page, [fx('scan.pdf')])
  await runAndDownload(page, { timeout: OCR_TIMEOUT })
  await page.locator('details.ocr-words summary').click()
  await expect(page.locator('details.ocr-words')).toContainText('Page 1')
  await expect(page.locator('details.ocr-words')).toContainText(/quick/i)
})
