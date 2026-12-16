import { test, expect, type Page } from '@playwright/test'
import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { PDFDocument } from 'pdf-lib'
import { caseFor } from './cases'
import { choose, downloadResults, fx, LEAK_MARKER, openDownloadedPdf, openTool, pageImageCounts, pdfDoc, pngSize, readPdfTexts, readZip, run, runAndDownload, runButton, selectFiles, status, tmpDir } from './helpers'

// Exercise the public form and worker boundary. Inspect downloaded content, not
// just the presence of a result link or success message.
async function prepare(page: Page, id: string) {
  const c = caseFor(id)
  await openTool(page, id)
  await selectFiles(page, c.files)
  await c.fill(page)
}

test('organise: preserve edits while inserting another PDF and a blank @mobile', async ({ page }) => {
  await openTool(page, 'organise')
  await selectFiles(page, [fx('three-pages.pdf')])
  const card = page.locator('.organise-grid button')
  await card.nth(1).press('Space')
  await page.getByRole('button', { name: 'Duplicate' }).click()
  await page.getByRole('button', { name: 'Rotate right' }).click()
  await page.getByRole('button', { name: 'Undo' }).click()
  await expect(card.nth(2)).not.toHaveAccessibleName(/rotated/)
  await page.getByRole('button', { name: 'Redo' }).click()
  await page.locator('.drop input').setInputFiles(fx('two-pages.pdf'))
  await expect(card).toHaveCount(4)
  await page.getByLabel('Pages to insert').fill('2,1')
  await page.getByRole('button', { name: 'Insert pages', exact: true }).click()
  await page.getByRole('button', { name: 'Insert blank pages' }).click()
  await expect(card).toHaveCount(7)
  const out = await runAndDownload(page)
  expect(await readPdfTexts(out.path)).toEqual(['Page 1', 'Page 2', 'Page 2', 'Second 2', 'Second 1', '', 'Page 3'])
  expect((await pdfDoc(out.path)).getPages().map(p => p.getRotation().angle)).toEqual([0, 0, 90, 0, 0, 0, 0])
})

test('organise: keyboard reordering and selected-only export across windows', async ({ page }) => {
  await openTool(page, 'organise')
  await selectFiles(page, [fx('big-100p.pdf')])
  const grid = page.locator('.organise-grid')
  await grid.locator('button').first().press('Space')
  await page.keyboard.press('Control+ArrowRight')
  await expect(grid.locator('button').nth(1)).toHaveAccessibleName(/Page 1, position 2/)
  await page.keyboard.press('End')
  await page.keyboard.press('Space')
  await choose(page, 'Export', 'Selected pages only')
  const out = await runAndDownload(page)
  expect(await readPdfTexts(out.path)).toEqual(['Big page 1', 'Big page 100'])
})

test('crop: the interactive rectangle follows the rotated page and typed margins @mobile', async ({ page }) => {
  await openTool(page, 'crop')
  await selectFiles(page, [fx('rotated.pdf')])
  await page.getByRole('button', { name: 'Next page' }).click()
  const stage = page.locator('.crop-stage')
  await expect(stage.locator('img')).toHaveAttribute('alt', /Page 2/)
  await page.getByRole('button', { name: 'Crop this page only' }).click()
  await page.getByRole('button', { name: 'Reset margins' }).click()
  await choose(page, 'Margins in', 'Percent of the page')
  await page.getByLabel('Left margin').fill('10')
  await page.getByLabel('Right margin').fill('10')
  await stage.press('ArrowRight')
  expect(Number(await page.getByLabel('Left margin').inputValue())).toBeGreaterThan(10)
  const { x, y, width, height } = (await stage.boundingBox())!
  await page.mouse.move(x + width * 0.9, y + height / 2)
  await page.mouse.down()
  await page.mouse.move(x + width * 0.8, y + height / 2, { steps: 4 })
  await page.mouse.up()
  const right = Number(await page.getByLabel('Right margin').inputValue())
  expect(right).toBeGreaterThan(18)
  const left = Number(await page.getByLabel('Left margin').inputValue())
  const out = await runAndDownload(page)
  const [first, second] = (await pdfDoc(out.path)).getPages()
  expect(first!.getCropBox()).toMatchObject({ width: 595, height: 842 })
  expect(second!.getCropBox().height).toBeCloseTo(842 * (1 - (left + right) / 100))
  expect(second!.getCropBox().width).toBe(595)
})

test('resize, n-up and booklet: rendered sheets have the expected dimensions and content', async ({ page }) => {
  for (const [id, layout] of [
    ['resize', [[1], [2], [3]]], ['n-up', [[1, 2, 3]]], ['booklet', [[1], [2, 3]]],
  ] as const) {
    await prepare(page, id)
    const out = await runAndDownload(page)
    const sheets = await readPdfTexts(out.path)
    expect(sheets).toHaveLength(layout.length)
    for (const [i, onSheet] of layout.entries()) for (const n of onSheet) expect(sheets[i]).toContain(`Page ${n}`)
    const sheet = (await pdfDoc(out.path)).getPage(0)
    expect(Math.round(sheet.getWidth())).toBe(id === 'n-up' ? 595 : 842)
  }
})

test('interleave: keep the extra front page in order', async ({ page }) => {
  await openTool(page, 'interleave')
  await selectFiles(page, [fx('three-pages.pdf'), fx('two-pages.pdf')])
  expect(await readPdfTexts((await runAndDownload(page)).path)).toEqual(['Page 1', 'Second 1', 'Page 2', 'Second 2', 'Page 3'])
})

test('split by bookmarks: two named PDFs include every page', async ({ page }) => {
  await prepare(page, 'split-bookmarks')
  const zip = readZip((await runAndDownload(page)).path)
  expect(Object.keys(zip)).toHaveLength(2)
  for (const [part, pages] of [['Introduction', 2], ['Appendix', 1]] as const) {
    const doc = await PDFDocument.load(zip[`${LEAK_MARKER}-workspace-${part}.pdf`]!)
    expect(doc.getPageCount()).toBe(pages)
  }
})

test('blank pages: review detected candidates and reject non-blank additions', async ({ page }) => {
  await prepare(page, 'blank-pages')
  await expect(page.getByRole('option', { selected: true })).toHaveAccessibleName('Page 2')
  await page.getByLabel('Blank pages to remove').fill('1-2')
  await run(page)
  await expect(status(page)).toContainText('only pages marked')
  await page.getByLabel('Blank pages to remove').fill('2')
  const out = await runAndDownload(page)
  expect(await readPdfTexts(out.path)).toEqual(['Introduction', 'Appendix'])
})

test('PDF to text: a range valid only in a later file still produces its text', async ({ page }) => {
  await openTool(page, 'pdf-to-text')
  await selectFiles(page, [fx('two-pages.pdf'), fx('three-pages.pdf')])
  await page.getByLabel('Pages', { exact: true }).fill('3-')
  const out = await runAndDownload(page)
  expect(readFileSync(out.path, 'utf8')).toContain('Page 3')
  await expect(page.locator('section.results .notice')).toContainText('File 1:')
  await expect(page.locator('section.results .notice')).not.toContainText('two-pages.pdf')
})

for (const [fixture, count] of [['encrypted.pdf', 'unavailable'], ['encrypted-classic.pdf', '2']] as const) {
  test(`inspector: reports readable structure without a password (${fixture})`, async ({ page }) => {
    await openTool(page, 'inspect')
    await selectFiles(page, [fx(fixture)])
    const out = await runAndDownload(page)
    const report = readFileSync(out.path, 'utf8')
    expect(report).toContain(`Pages: ${count}`)
    expect(report).toContain('password-protected')
    expect(report).toContain('Encrypted (revision 6)')
    expect(report).not.toContain('Form fields:')
    await expect(page.locator('.inspect-report')).toContainText('Password-protected')
  })
}

test('metadata: edit a title while keeping the author', async ({ page }) => {
  await prepare(page, 'metadata')
  const doc = await pdfDoc((await runAndDownload(page)).path)
  expect(doc.getTitle()).toBe(`${LEAK_MARKER} edited`)
  expect(doc.getAuthor()).toBe(LEAK_MARKER)
})

test('extract images: embedded resolution is preserved and the images can be reused', async ({ page }) => {
  await prepare(page, 'extract-images')
  const zip = readZip((await runAndDownload(page)).path)
  expect(Object.values(zip).map(pngSize)).toEqual([{ w: 800, h: 600 }, { w: 800, h: 600 }])
  await page.locator('.use-in').getByRole('link', { name: 'Images to PDF' }).click()
  await expect(page.locator('ul.files li')).toHaveCount(2)
  expect(await pageImageCounts((await runAndDownload(page)).path)).toEqual([1, 1])
})

test('attachments: bytes and filename are preserved', async ({ page }) => {
  await prepare(page, 'attachments')
  const out = await runAndDownload(page)
  expect(out.name).toBe('notes.txt')
  expect(readFileSync(out.path, 'utf8')).toBe(`Enclosed: ${LEAK_MARKER}\n`)
})

test('fill then flatten: field values become page content @mobile', async ({ page }) => {
  await prepare(page, 'fill-forms')
  const form = (await pdfDoc((await runAndDownload(page)).path)).getForm()
  expect(form.getTextField('Full name').getText()).toBe(`New ${LEAK_MARKER}`)
  expect(form.getCheckBox('Confirmed').isChecked()).toBe(true)
  await page.locator('.use-in').getByRole('link', { name: 'Flatten forms' }).click()
  await expect(page.getByRole('heading', { name: 'Flatten forms' })).toBeVisible()
  const flat = await runAndDownload(page)
  expect((await pdfDoc(flat.path)).getForm().getFields()).toHaveLength(0)
  expect((await readPdfTexts(flat.path))[0]).toContain(`New ${LEAK_MARKER}`)
})

test('editor: save selectable text and a shape without replacing original content @mobile', async ({ page }) => {
  await prepare(page, 'editor')
  await choose(page, 'Tool', 'Rectangle')
  await page.getByRole('button', { name: 'Add shape' }).click()
  await page.getByRole('button', { name: 'Undo' }).click()
  await page.getByRole('button', { name: 'Redo' }).click()
  const out = await runAndDownload(page)
  const text = await readPdfTexts(out.path)
  expect(text[0]).toContain(`Edited ${LEAK_MARKER}`)
  expect(text[0]).toContain('Page 1')
  expect(text[1]).not.toContain('Edited')
})

test('editor: moved and resized multiline text matches the preview on a rotated page @mobile', async ({ page, hasTouch }) => {
  await openTool(page, 'editor')
  await selectFiles(page, [fx('rotated.pdf')])
  const stage = page.getByRole('application', { name: 'Page preview' })
  await expect(stage).toHaveAttribute('aria-busy', 'false')
  await stage.press('PageDown')
  await expect(stage).toHaveAttribute('viewBox', '0 0 842 595')
  await choose(page, 'Tool', 'Place text')
  await page.getByLabel('Text', { exact: true }).fill('Alpha\nBeta')
  await page.getByLabel('Rotation', { exact: true }).fill('30')
  if (hasTouch) await stage.tap()
  else await stage.click()
  const lines = stage.locator('text')
  await expect(lines).toHaveCount(2)
  const startX = Number(await lines.first().getAttribute('x'))
  await stage.press('Shift+ArrowRight')
  await stage.press('Alt+ArrowUp')
  await expect(page.getByLabel('Text size', { exact: true })).toHaveValue('17')
  await stage.press('Control+z')
  expect(Number(await lines.first().getAttribute('x'))).toBeCloseTo(startX + 10)
  await stage.press('Control+Shift+z')
  await expect(page.getByLabel('Text size', { exact: true })).toHaveValue('17')

  // Read the actual preview baselines in displayed-page points, independent
  // of the worker's /Rotate handling and the device's screen scale.
  const preview = await lines.evaluateAll(nodes => nodes.map(node => {
    const text = node as SVGTextElement
    const pt = new DOMPoint(Number(text.getAttribute('x')), Number(text.getAttribute('y')))
    const { x, y } = pt.matrixTransform(text.transform.baseVal.getItem(0).matrix)
    return { label: text.textContent, x, y }
  }))
  const out = await runAndDownload(page)
  const task = openDownloadedPdf(out.path)
  try {
    const sheet = await (await task.promise).getPage(2)
    const view = sheet.getViewport({ scale: 1 })
    const { items } = await sheet.getTextContent()
    for (const { label, x, y } of preview) {
      const item = items.find(t => 'str' in t && t.str === label)
      if (!item || !('transform' in item)) throw new Error('Missing editor line in the saved PDF')
      const [a, b, , , tx, ty] = item.transform
      const [left, top] = view.convertToViewportPoint(tx, ty)
      expect(left).toBeCloseTo(x, 3)
      expect(top).toBeCloseTo(y, 3)
      expect(Math.hypot(a, b)).toBeCloseTo(17, 3)
      expect(Math.atan2(b, a) * 180 / Math.PI - sheet.rotate).toBeCloseTo(30, 3)
    }
  } finally { await task.destroy() }
})

test('image watermark: preview and stamp only the requested page', async ({ page }) => {
  await prepare(page, 'image-watermark')
  await page.getByLabel('Pages', { exact: true }).fill('2')
  await page.getByRole('button', { name: 'Preview selected page' }).click()
  await expect(page.locator('.preview-holder img')).toHaveAttribute('alt', /Page 2/)
  await page.getByLabel('Pages', { exact: true }).fill('3')
  await expect(page.locator('.preview-holder')).toHaveCount(0)
  expect(await pageImageCounts((await runAndDownload(page)).path)).toEqual([0, 0, 1])
})

test('compare: text changes, extra pages and visual maps correspond', async ({ page }) => {
  await prepare(page, 'compare')
  const zip = readZip((await runAndDownload(page)).path)
  const report = new TextDecoder().decode(zip[`${LEAK_MARKER}-compare-report.txt`])
  expect(report).toContain('- Page 1')
  expect(report).toContain('+ Second 1')
  expect(report).toContain('Page 3: removed')
  expect(pngSize(zip[`${LEAK_MARKER}-diff-page-1.png`]!)).toEqual({ w: 595, h: 842 })
  await page.getByRole('button', { name: 'Next change' }).click()
  await expect(page.locator('.compare-summary')).toContainText('Second 2')
})

test('deskew: only the chosen page is rasterised by clean-up', async ({ page }) => {
  await prepare(page, 'deskew')
  const out = await runAndDownload(page)
  expect(await pageImageCounts(out.path)).toEqual([0, 1, 0])
  expect(await readPdfTexts(out.path)).toEqual([`Page 1 ${LEAK_MARKER}`, '', `Page 3 ${LEAK_MARKER}`])
})

test('photo to scan: produce a single document in photo order @mobile', async ({ page }) => {
  await prepare(page, 'photo-scan')
  await choose(page, 'Perspective', 'Whole photo, as it is')
  const out = await runAndDownload(page)
  expect(await pageImageCounts(out.path)).toEqual([1, 1])
  expect((await pdfDoc(out.path)).getPages().map(p => p.getWidth() > p.getHeight())).toEqual([true, false])
})

test('OCR: review, search, save corrected text and pass on only the PDF @mobile', async ({ page }) => {
  await openTool(page, 'ocr')
  await selectFiles(page, [fx('scan.pdf')])
  await page.getByLabel('Pages to read').fill('1')
  await choose(page, 'Check the text', 'Let me correct it first')
  await page.getByLabel('Also save the recognised text').check()
  await runButton(page).click()
  const dialog = page.getByRole('dialog')
  const area = dialog.getByLabel('Recognised text, page 1')
  await expect(area).toHaveValue(/4821/, { timeout: 60000 })
  await dialog.getByRole('searchbox').fill('4821')
  await dialog.getByRole('button', { name: 'Next match' }).click()
  await page.keyboard.insertText('6843')
  await dialog.getByRole('button', { name: 'Save with this text' }).click()
  await page.locator('.ocr-words summary').click()
  await page.getByRole('searchbox').fill('6843')
  await expect(page.locator('.ocr-words mark')).toHaveText('6843')
  const zip = readZip((await downloadResults(page)).path)
  expect(new TextDecoder().decode(zip['scan-ocr.txt'])).toContain('6843')
  const pdf = join(tmpDir(), 'corrected.pdf')
  writeFileSync(pdf, zip['scan-ocr.pdf']!)
  const text = await readPdfTexts(pdf)
  expect(text[0]).toContain('6843')
  expect(text[1]).toBe('')
  await page.locator('.use-in summary').press('Enter')
  await page.locator('.use-in').getByRole('link', { name: 'Rotate pages' }).click()
  await expect(page.locator('ul.files li')).toHaveCount(1)
  await expect(page.locator('ul.files li')).toContainText('scan-ocr.pdf')
})

for (const tool of ['editor', 'crop']) {
  test(`${tool}: rapid navigation and Clear leave only the new document’s preview`, async ({ page }) => {
    const errors: Error[] = []
    page.on('pageerror', e => errors.push(e))
    await openTool(page, tool)
    await selectFiles(page, [fx('big-100p.pdf')])
    const next = page.getByRole('button', { name: 'Next page', exact: true })
    // Send several requests before the first thumbnail has time to settle.
    await next.evaluate((b: HTMLButtonElement) => { b.click(); b.click(); b.click() })
    if (tool === 'crop') {
      await expect(page.getByAltText('Page 4 before cropping')).toBeVisible()
    } else {
      await expect(page.locator('.editor-status')).toContainText('Page 4 of 100')
    }
    await next.evaluate((b: HTMLButtonElement) => {
      b.click()
      const clear = [...document.querySelectorAll('button')].find(btn => btn.textContent === 'Clear')!
      clear.click()
    })
    await expect(status(page)).toContainText('Cleared')
    await selectFiles(page, [fx('rotated.pdf')])
    await next.click()
    if (tool === 'crop') {
      await expect(page.locator('.crop-stage img')).toHaveAttribute('alt', 'Page 2 before cropping')
    } else {
      const stage = page.getByRole('application', { name: 'Page preview' })
      await expect(stage).toHaveAttribute('viewBox', '0 0 842 595')
      await expect(stage.locator('image')).toHaveAttribute('href', /^blob:/)
    }
    await expect(next).toBeDisabled()
    expect(errors).toEqual([])
  })
}
