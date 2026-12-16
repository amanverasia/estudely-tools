import { expect, test, type Page } from '@playwright/test'
import { readFileSync } from 'node:fs'
import { PDFDocument } from 'pdf-lib'
import { caseFor } from './cases'
import {
  choose, fx, LEAK_MARKER, LEAK_PASSWORD, openDownloadedPdf, openTool, pageImageCounts, pdfDoc,
  readPdfTexts, readZip, run, runAndDownload, runButton, selectFiles, status,
} from './helpers'

async function prepare(page: Page, id: string) {
  const c = caseFor(id)
  await openTool(page, id)
  await selectFiles(page, c.files)
  await c.fill(page)
}

test('submission checks every A4 page and the actual byte count in mixed file order @mobile', async ({ page }) => {
  await prepare(page, 'submission')
  await page.getByRole('button', { name: 'Move landscape.png up' }).click()
  const out = await runAndDownload(page)
  const bytes = readFileSync(out.path)
  const pdf = await PDFDocument.load(bytes)
  expect(pdf.getPageCount()).toBe(4)
  for (const sheet of pdf.getPages()) {
    expect(sheet.getWidth()).toBeCloseTo(595.276, 1)
    expect(sheet.getHeight()).toBeCloseTo(841.89, 1)
  }
  expect(await readPdfTexts(out.path)).toEqual(['', ...[1, 2, 3].map(n => `Page ${n} ${LEAK_MARKER}`)])
  expect(bytes.length).toBeLessThanOrEqual(200 * 1024)
  await expect(page.locator('.results')).toContainText(`Within the 200 KB limit. Final PDF: ${bytes.length} bytes.`)
  await expect(page.locator('.results')).toContainText('A4 confirmed on 4 pages')
})

test('submission reports a missed limit and offers the best copy', async ({ page }) => {
  await openTool(page, 'submission')
  await selectFiles(page, [fx('big-100p.pdf')])
  await choose(page, 'Target size', 'Custom')
  await page.getByLabel('Custom target (KB)').fill('1')
  const out = await runAndDownload(page)
  const over = readFileSync(out.path).length - 1024
  expect(over).toBeGreaterThan(0)
  await expect(page.locator('.results')).toContainText(`Over the 1 KB limit by ${over} bytes`)
  expect((await pdfDoc(out.path)).getPageCount()).toBe(100)
})

test('workflow reorders steps, encrypts last and limits handoffs to compatible tools @mobile', async ({ page }) => {
  await prepare(page, 'workflows')
  await page.getByRole('button', { name: 'Move Watermark up' }).click()
  await expect(page.locator('.workflow-steps h3')).toHaveText(['Resize pages', 'Watermark', 'Page numbers', 'Add password'])
  await expect(page.getByRole('button', { name: 'Move Add password up' })).toBeDisabled()
  const out = await runAndDownload(page)
  const pages = await readPdfTexts(out.path, LEAK_PASSWORD)
  expect(pages).toHaveLength(4)
  for (const text of pages) expect(text).toContain('DRAFT')
  await expect(page.getByLabel('Password', { exact: true })).toHaveValue('')
  await expect(page.locator('.use-in a')).toHaveCount(2)
  await expect(page.locator('.use-in summary')).toHaveCount(0)
  await page.locator('.use-in').getByRole('link', { name: 'Remove password' }).click()
  // The previous tool also has a Password input until the hash change is handled.
  await expect(page.locator('main h1')).toHaveText('Remove password')
  await page.getByLabel('Password', { exact: true }).fill(LEAK_PASSWORD)
  expect(await readPdfTexts((await runAndDownload(page)).path)).toEqual(pages)
})

test('workflows preserve Gujarati OCR and source bookmarks through compression', async ({ page }) => {
  await openTool(page, 'workflows')
  await selectFiles(page, [fx('scan-guj.pdf'), fx('three-pages.pdf')])
  await page.getByRole('button', { name: 'Study notes' }).click()
  await page.getByRole('button', { name: 'Edit Make searchable (OCR)' }).click()
  await choose(page, 'OCR language', 'Gujarati')
  await page.getByLabel('Pages to read').fill('1')
  await page.getByRole('button', { name: 'Deskew scans', exact: true }).click()
  await page.getByLabel('Pages to straighten').fill('1')
  await page.getByRole('button', { name: 'Compress', exact: true }).click()
  const out = await runAndDownload(page, { timeout: 80_000 })
  const text = await readPdfTexts(out.path)
  expect(text[0]).toContain('ગુજરાત')
  expect(text[3]).toContain('Page 3')
  const task = openDownloadedPdf(out.path)
  try {
    const doc = await task.promise
    const outline = await doc.getOutline()
    expect(outline.map(entry => entry.title)).toEqual(['Section 1', 'Section 2'])
    const dest = outline[1]!.dest
    expect(Array.isArray(dest) && await doc.getPageIndex(dest[0])).toBe(1)
  } finally { await task.destroy() }
})

test('reader finds text, navigates in full screen and saves just the current page @mobile', async ({ page }) => {
  await openTool(page, 'reader')
  await selectFiles(page, [fx('three-pages.pdf')])
  const stage = page.getByRole('region', { name: 'PDF page' })
  await expect(stage.locator('img')).toBeVisible()
  await page.getByRole('button', { name: 'Zoom in' }).click()
  await page.getByRole('button', { name: 'Fit width' }).click()
  await stage.press('/')
  const find = page.getByLabel('Find text', { exact: true })
  await find.fill('page 2')
  await find.press('Enter')
  await expect(page.locator('.reader-context mark')).toHaveText('Page 2')
  await page.getByRole('button', { name: 'Full screen', exact: true }).click()
  await expect(page.getByRole('dialog', { name: 'Full screen PDF reader' })).toBeVisible()
  await stage.press('ArrowRight')
  await expect(page.locator('.reader-position')).toHaveText('Page 3 of 3')
  await page.getByRole('button', { name: 'Exit full screen' }).click()
  await expect(runButton(page)).toHaveText('Save current page')
  expect(await readPdfTexts((await runAndDownload(page)).path)).toEqual(['Page 3'])
})

test('multi-document search previews, excludes and copies matching pages in order', async ({ page }) => {
  await openTool(page, 'search')
  await selectFiles(page, [fx('three-pages.pdf'), fx('inserted.pdf')])
  await page.getByLabel('Find text', { exact: true }).fill('PAGE')
  await page.getByRole('button', { name: 'Search', exact: true }).click()
  await expect(page.locator('.pdf-find-status')).toContainText('6 matching pages')
  await page.getByRole('button', { name: 'Select none' }).click()
  await page.getByLabel('Select page 3 of document 2').check()
  await page.getByLabel('Select page 1 of document 1').check()
  await page.getByRole('button', { name: 'Preview page 3 of document 2' }).click()
  await expect(page.locator('.pdf-search-preview img')).toBeVisible()
  expect(await readPdfTexts((await runAndDownload(page)).path)).toEqual(['Page 1', 'Page 2'])
})

test('duplicate removal requires a choice and leaves distinct pages intact', async ({ page }) => {
  const c = caseFor('duplicates')
  await openTool(page, c.id)
  await selectFiles(page, c.files)
  await expect(page.getByLabel('Remove page 3')).not.toBeChecked()
  await expect(page.locator('.duplicate-pair canvas')).toHaveCount(2)
  await run(page)
  await expect(status(page)).toContainText('Select at least one duplicate')
  await c.fill(page)
  expect(await readPdfTexts((await runAndDownload(page)).path)).toEqual([`First chapter ${LEAK_MARKER}`, `Appendix ${LEAK_MARKER}`])
})

test('comparison aligns the pages after a middle insertion', async ({ page }) => {
  await openTool(page, 'compare')
  await selectFiles(page, [fx('three-pages.pdf'), fx('inserted.pdf')])
  await choose(page, 'Compare', 'Text only')
  const report = readFileSync((await runAndDownload(page)).path, 'utf8')
  expect(report).toContain('Added: 1. Removed: 0.')
  expect(report).toContain('Revised page 2: added')
  expect(report).toContain('Original page 2 → Revised page 3')
  expect(report).not.toContain('text changed')
})

test('split by size measures each downloaded PDF and accounts for every page', async ({ page }) => {
  await openTool(page, 'split-size')
  await selectFiles(page, [fx('big-100p.pdf')])
  await page.getByLabel('Maximum file size (KB)').fill('6')
  const files = Object.values(readZip((await runAndDownload(page)).path))
  expect(files.length).toBeGreaterThan(1)
  let total = 0
  for (const file of files) {
    expect(file.byteLength).toBeLessThanOrEqual(6144)
    total += (await PDFDocument.load(file)).getPageCount()
  }
  expect(total).toBe(100)
})

test('split book scans respects direction, off-centre cuts and unselected pages', async ({ page }) => {
  await openTool(page, 'split-spreads')
  await selectFiles(page, [fx('three-pages.pdf')])
  await page.getByLabel('Pages to split').fill('2')
  await choose(page, 'Reading order', 'Right to left')
  await page.getByLabel('Split position (%)').fill('40')
  const pages = (await pdfDoc((await runAndDownload(page)).path)).getPages()
  expect(pages.map(p => Math.round(p.getWidth()))).toEqual([595, 357, 238, 595])
  expect(pages[1]!.getCropBox().x).toBeCloseTo(238)
})

test('contact sheets keep the source page labels in the requested order', async ({ page }) => {
  await openTool(page, 'contact-sheet')
  await selectFiles(page, [fx('two-pages.pdf')])
  await page.getByLabel('Pages to include').fill('2,1')
  await page.getByLabel('Columns').fill('1')
  await page.getByLabel('Rows').fill('1')
  const pages = await readPdfTexts((await runAndDownload(page)).path)
  expect(pages).toEqual(['Second 2 Page 2', 'Second 1 Page 1'])
})

test('bookmark edits write a real nested outline with resolvable destinations', async ({ page }) => {
  await prepare(page, 'bookmarks')
  await page.getByRole('button', { name: 'Add child' }).click()
  await page.getByLabel('Bookmark title').fill('અધ્યાય')
  await page.getByLabel('Target page').fill('2')
  const task = openDownloadedPdf((await runAndDownload(page)).path)
  try {
    const pdf = await task.promise
    const outline = await pdf.getOutline()
    expect(outline.map(o => o.title)).toEqual([`Chapter ${LEAK_MARKER}`, 'Appendix'])
    const child = outline[0]!.items[0]!
    expect(child.title).toBe('અધ્યાય')
    expect(Array.isArray(child.dest)).toBe(true)
    if (Array.isArray(child.dest)) expect(await pdf.getPageIndex(child.dest[0])).toBe(1)
  } finally { await task.destroy() }
})

test('table preview edits, quotes and protects spreadsheet cells @mobile', async ({ page }) => {
  await prepare(page, 'tables')
  const cell = page.getByLabel('Row 2, column 1')
  await cell.fill('a, "quoted" item')
  await cell.press('Control+ArrowRight')
  await expect(page.getByLabel('Row 2, column 2')).toBeFocused()
  const out = await runAndDownload(page)
  expect(out.name).toMatch(/\.csv$/)
  expect(readFileSync(out.path, 'utf8')).toBe([
    '"Item","Quantity","Unit"', '"a, ""quoted"" item","12","box"', '"Paper","4","ream"', '"\'=1+2","1","test"', '',
  ].join('\r\n'))
})

test('repair rebuilds a missing index but refuses unrelated bytes and locked files', async ({ page }) => {
  await prepare(page, 'repair')
  expect(await readPdfTexts((await runAndDownload(page)).path)).toEqual([1, 2, 3].map(i => `Page ${i} ${LEAK_MARKER}`))
  await expect(page.locator('.results')).toContainText('structural problems')
  for (const [file, error] of [['not-a-pdf.pdf', 'No readable PDF'], ['encrypted.pdf', 'Remove password']] as const) {
    await selectFiles(page, [fx(file)])
    await run(page)
    await expect(status(page)).toContainText(error)
    await expect(page.locator('.download')).toHaveCount(0)
  }
})

test('camera intake appends photos and keeps manual corrections on the right image @mobile', async ({ page }) => {
  await openTool(page, 'photo-scan')
  const camera = page.getByLabel('Take a photo')
  await expect(camera).toHaveAttribute('capture', 'environment')
  await camera.setInputFiles(fx('landscape.png'))
  await choose(page, 'Perspective', 'Whole photo, as it is')
  const after = page.getByRole('img', { name: 'After', exact: true })
  await expect(after).toHaveAttribute('aria-busy', 'false')
  await page.getByRole('button', { name: 'Adjust corners' }).click()
  await page.getByRole('button', { name: 'Top left corner' }).press('Shift+ArrowRight')
  await expect(page.locator('.scan-help')).toContainText('5% across')
  for (const name of ['Brightness', 'Contrast', 'Shadow removal']) {
    const slider = page.getByRole('slider', { name })
    await slider.press('ArrowRight')
    await expect(slider).toHaveValue('1')
  }
  await expect(after).toHaveAttribute('aria-busy', 'false')
  await expect(page.locator('.scan-preview')).toContainText('Using manual corners')
  await camera.setInputFiles(fx('landscape-orient6.jpg'))
  await expect(page.locator('.scan-row strong')).toHaveText('Photo 2 of 2')
  await page.getByRole('button', { name: 'Previous photo' }).click()
  await expect(page.locator('.scan-help')).toContainText('5% across')
  await expect(page.getByRole('button', { name: 'Reset corners' })).toBeVisible()
  expect(await pageImageCounts((await runAndDownload(page)).path)).toEqual([1, 1])
})

test('editor layers select, align and move a group; export follows stacking order @mobile', async ({ page }) => {
  await prepare(page, 'editor')
  await page.getByRole('button', { name: 'Duplicate', exact: true }).click()
  await page.getByLabel('Text', { exact: true }).fill('Second annotation')
  const layers = page.getByRole('listbox', { name: 'Layers' })
  await expect(layers.getByRole('option').first()).toContainText('Second annotation')
  await page.getByRole('button', { name: 'Send to back' }).click()
  await expect(layers.getByRole('option').last()).toContainText('Second annotation')
  await page.getByRole('button', { name: 'Select all', exact: true }).click()
  await expect(layers.getByRole('option', { selected: true })).toHaveCount(2)
  await page.getByRole('button', { name: 'Align left' }).click()
  await page.getByRole('button', { name: 'Move right', exact: true }).click()
  await page.getByRole('button', { name: 'Undo', exact: true }).click()
  await page.getByRole('button', { name: 'Redo', exact: true }).click()
  const task = openDownloadedPdf((await runAndDownload(page)).path)
  try {
    const text = await (await (await task.promise).getPage(1)).getTextContent()
    const annotations = text.items.filter(it => 'str' in it && /^(Edited|Second annotation)/.test(it.str))
    expect(annotations.map(it => 'str' in it && it.str)).toEqual(['Second annotation', `Edited ${LEAK_MARKER}`])
    expect(annotations.map(it => 'transform' in it && it.transform[4])).toEqual([expect.any(Number), expect.any(Number)])
    const [a, b] = annotations
    if (a && b && 'transform' in a && 'transform' in b) expect(a.transform[4]).toBeCloseTo(b.transform[4])
  } finally { await task.destroy() }
})

test('keyboard palette hands home files to a tool and respects text entry and live previews', async ({ page }) => {
  await page.goto('/#/')
  await page.locator('.drop input').setInputFiles(fx('three-pages.pdf'))
  await page.keyboard.press('/')
  const search = page.getByLabel('Search tools', { exact: true })
  await expect(search).toBeFocused()
  await search.fill('rotate')
  await search.press('ArrowDown')
  await expect(page.locator('.commands a[href="#/rotate"]')).toBeFocused()
  await page.keyboard.press('Enter')
  await expect(page.locator('main h1')).toHaveText('Rotate pages')
  const pages = page.getByLabel('Pages', { exact: true })
  await pages.fill('2')
  await pages.press('/')
  await expect(page.locator('.commands')).not.toBeVisible()
  await pages.fill('2')
  await page.getByRole('button', { name: 'Preview changes' }).click()
  const preview = page.locator('.preview-holder img')
  await expect(preview).toHaveCount(2)
  await expect(preview.last()).toHaveAttribute('alt', 'Page 2 of the result')
  await pages.fill('3')
  await expect(preview.last()).toHaveAttribute('alt', 'Page 3 of the result')
  await page.keyboard.press('Escape')
  await expect(preview).toHaveCount(0)
  await page.keyboard.press('Control+k')
  await expect(search).toBeFocused()
  await page.keyboard.press('Escape')
  await expect(page.locator('.commands')).not.toBeVisible()
  await page.keyboard.press('Control+Enter')
  await expect(page.locator('section.results a.download')).toHaveCount(1)
})
