import { test, expect, type Locator } from '@playwright/test'
import { LEAK_PASSWORD, choose, fx, openTool, pageImageCounts, pdfDoc, pngSize, readPdfTexts, readZip, run, runAndDownload, selectFiles } from './helpers'
import { execFileSync } from 'node:child_process'
import { readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'

// Functional rows of spec section 10. Every output is checked with pdf.js in
// Node (an implementation independent of the pdf-lib code that wrote it).

// Count direct row changes separately from lazy thumbnails inside the cards.
async function listChanges(list: Locator, action: () => Promise<void>) {
  const watch = await list.evaluateHandle(root => {
    const counts = { added: 0, removed: 0, tab: 0, disabled: 0 }
    const observer = new MutationObserver(records => {
      for (const r of records) {
        if (r.target === root && r.type === 'childList') {
          counts.added += r.addedNodes.length
          counts.removed += r.removedNodes.length
        } else if (r.attributeName === 'tabindex') counts.tab++
        else if (r.attributeName === 'disabled') counts.disabled++
      }
    })
    observer.observe(root, { childList: true, subtree: true, attributeFilter: ['tabindex', 'disabled'] })
    return { observer, counts }
  })
  await action()
  const changes = await watch.evaluate(({ observer, counts }) => { observer.disconnect(); return counts })
  await watch.dispose()
  return changes
}

test('file metadata: moving, running and removing keep the other 999 rows in place', async ({ page }) => {
  await openTool(page, 'file-info')
  await page.locator('.drop input').evaluate((input: HTMLInputElement) => {
    const files = new DataTransfer()
    for (let i = 0; i < 1000; i++) files.items.add(new File(['x'], `file-${i}.txt`, { type: 'text/plain' }))
    input.files = files.files
    input.dispatchEvent(new Event('change', { bubbles: true }))
  })
  const list = page.locator('ul.files')
  await expect(list.locator('li')).toHaveCount(1000)
  const down = list.locator('[aria-label="Move file-0.txt down"]')
  expect(await listChanges(list, () => down.click())).toMatchObject({ added: 1, removed: 1 })
  await expect(down).toBeFocused()
  await expect(list.locator('.name').first()).toHaveText('file-1.txt')
  await expect(list.locator('.name').nth(1)).toHaveText('file-0.txt')
  expect(await listChanges(list, () => run(page))).toMatchObject({ added: 0, removed: 0 })
  await expect(page.locator('.results a.download')).toBeVisible()
  const remove = list.locator('[aria-label="Remove file-0.txt"]')
  expect(await listChanges(list, () => remove.click())).toMatchObject({ added: 0, removed: 1 })
  await expect(list.locator('[aria-label="Remove file-2.txt"]')).toBeFocused()
  await expect(list.locator('li')).toHaveCount(999)
})

test('merge 3+2 pages, order respected after Move up @mobile', async ({ page }) => {
  await openTool(page, 'merge')
  await selectFiles(page, [fx('three-pages.pdf'), fx('two-pages.pdf')])
  const out = await runAndDownload(page)
  expect(await readPdfTexts(out.path)).toEqual(['Page 1', 'Page 2', 'Page 3', 'Second 1', 'Second 2'])

  await page.getByRole('button', { name: 'Move two-pages.pdf up' }).click()
  const out2 = await runAndDownload(page)
  expect(await readPdfTexts(out2.path)).toEqual(['Second 1', 'Second 2', 'Page 1', 'Page 2', 'Page 3'])
})

test('split every 2 pages gives a zip with 2 entries', async ({ page }) => {
  await openTool(page, 'split')
  await selectFiles(page, [fx('three-pages.pdf')])
  await choose(page, 'Split', 'Every N pages')
  await page.getByLabel('Pages per file').fill('2')
  const out = await runAndDownload(page)
  expect(out.name).toMatch(/\.zip$/)
  const entries = Object.entries(readZip(out.path))
  expect(entries).toHaveLength(2)
  const texts: string[][] = []
  for (const [i, [, bytes]] of entries.entries()) {
    const p = join(dirname(out.path), `part-${i}.pdf`)
    writeFileSync(p, bytes)
    texts.push(await readPdfTexts(p))
  }
  expect(texts).toEqual([['Page 1', 'Page 2'], ['Page 3']])
})

test('extract "3,1"', async ({ page }) => {
  await openTool(page, 'extract')
  await selectFiles(page, [fx('three-pages.pdf')])
  await page.getByLabel('Pages to keep').fill('3,1')
  const out = await runAndDownload(page)
  expect(await readPdfTexts(out.path)).toEqual(['Page 3', 'Page 1'])
})

test('extract saves ascending, reversed and sparse ranges with compact names and the exact typed page order', async ({ page }) => {
  await openTool(page, 'extract')
  await page.locator('.drop input').setInputFiles({
    name: '資料.pdf', mimeType: 'application/pdf', buffer: readFileSync(fx('big-100p.pdf')),
  })
  const odd = Array.from({ length: 50 }, (_, i) => 2 * i + 1)
  for (const { range, name, pages } of [
    { range: '1-2', name: '資料-pages-1-2.pdf', pages: [1, 2] },
    { range: '100-1', name: '資料-pages-100-1.pdf', pages: Array.from({ length: 100 }, (_, i) => 100 - i) },
    { range: odd.join(','), name: '資料-extracted.pdf', pages: odd },
  ]) {
    await page.getByLabel('Pages to keep').fill(range)
    const out = await runAndDownload(page)
    expect(out.name).toBe(name)
    await expect(page.locator('.results a.download')).toHaveAttribute('download', out.name)
    expect(await readPdfTexts(out.path)).toEqual(pages.map(n => `Big page ${n}`))
  }
})

test('delete "2"', async ({ page }) => {
  await openTool(page, 'delete')
  await selectFiles(page, [fx('three-pages.pdf')])
  await page.getByLabel('Pages to delete').fill('2')
  const out = await runAndDownload(page)
  expect(await readPdfTexts(out.path)).toEqual(['Page 1', 'Page 3'])
})

test('delete 𝟙 selects and removes page one, keeping page nine in the downloaded PDF', async ({ page }) => {
  await openTool(page, 'delete')
  await selectFiles(page, [fx('big-100p.pdf')])
  await page.getByLabel('Pages to delete').fill('𝟙')
  await expect(page.getByRole('option', { selected: true })).toHaveAttribute('aria-label', 'Page 1')
  const out = await runAndDownload(page)
  expect(await readPdfTexts(out.path)).toEqual(Array.from({ length: 99 }, (_, i) => `Big page ${i + 2}`))
})

test('reorder with the page-grid buttons: 3,1,2', async ({ page }) => {
  await openTool(page, 'reorder')
  await selectFiles(page, [fx('three-pages.pdf')])
  const moveEarlier = page.getByRole('button', { name: 'Move earlier: page 3' })
  await moveEarlier.click()
  await moveEarlier.click()
  const out = await runAndDownload(page)
  expect(await readPdfTexts(out.path)).toEqual(['Page 3', 'Page 1', 'Page 2'])
})

test('reorder: page thumbnails are rendered by pdf.js', async ({ page }) => {
  await openTool(page, 'reorder')
  await selectFiles(page, [fx('three-pages.pdf')])
  await expect(page.locator('.page-grid li img')).toHaveCount(3)
  await expect.poll(() => page.locator('.page-grid li img').first().evaluate((i: HTMLImageElement) => i.naturalWidth)).toBeGreaterThan(0)
})

test('reorder: a 500-page file gets a cell for every page and thumbnails as it scrolls', async ({ page }) => {
  test.slow()
  await openTool(page, 'reorder')
  await selectFiles(page, [fx('big-500p.pdf')])
  await expect(page.locator('.page-grid li')).toHaveCount(500)
  await expect(page.locator('.page-grid + .notice, .page-grid-wrap .notice')).toHaveCount(0)
  // Only what is near the viewport is rendered up front.
  const grid = page.locator('ul.page-grid')
  const thumbnail = grid.locator('li[data-page="0"] img')
  await expect(thumbnail).toBeVisible()
  const url = await thumbnail.getAttribute('src')
  const later = page.getByRole('button', { name: 'Move later: page 1', exact: true })
  const move = await listChanges(grid, () => later.click())
  expect(move).toMatchObject({ removed: 1, added: 1, tab: 0 })
  expect(move.disabled).toBeLessThanOrEqual(2)
  await expect(later).toBeFocused()
  await expect(grid.locator('li').first()).toHaveAttribute('data-page', '1')
  await expect(thumbnail).toHaveAttribute('src', url!)
  const arrow = await listChanges(grid, () => page.keyboard.press('ArrowRight'))
  expect(arrow).toMatchObject({ removed: 0, added: 0, disabled: 0 })
  expect(arrow.tab).toBeLessThanOrEqual(4)
  await expect(page.getByRole('button', { name: 'Move earlier: page 3', exact: true })).toBeFocused()
  await expect(later).toHaveAttribute('tabindex', '-1')
  expect(await page.locator('.page-grid li img').count()).toBeLessThan(250)
  const last = page.locator('.page-grid li[data-page="499"]')
  await last.scrollIntoViewIfNeeded()
  await expect(last.locator('img')).toBeVisible({ timeout: 60_000 })
  await expect.poll(() => last.locator('img').evaluate((i: HTMLImageElement) => i.naturalWidth)).toBeGreaterThan(0)
  const middle = page.locator('.page-grid li[data-page="300"]')
  await middle.scrollIntoViewIfNeeded()
  await expect(middle.locator('img')).toBeVisible({ timeout: 60_000 })
  const out = await runAndDownload(page)
  expect(await readPdfTexts(out.path)).toEqual(['Huge page 2', 'Huge page 1', ...Array.from({ length: 498 }, (_, i) => `Huge page ${i + 3}`)])
})

test('rotate 90 on all pages (rotated.pdf: 0,90 becomes 90,180)', async ({ page }) => {
  await openTool(page, 'rotate')
  await selectFiles(page, [fx('rotated.pdf')])
  const out = await runAndDownload(page)
  const doc = await pdfDoc(out.path)
  expect(doc.getPages().map(p => p.getRotation().angle)).toEqual([90, 180])
})

test('images to PDF: orientation-6 JPEG ends up portrait @mobile', async ({ page }) => {
  await openTool(page, 'images-to-pdf')
  await selectFiles(page, [fx('landscape-orient1.jpg'), fx('landscape-orient6.jpg')])
  const out = await runAndDownload(page)
  const pages = (await pdfDoc(out.path)).getPages().map(p => p.getSize())
  expect(pages).toHaveLength(2)
  expect(pages[0]!.width).toBeGreaterThan(pages[0]!.height)
  expect(pages[1]!.height).toBeGreaterThan(pages[1]!.width)
})

test('images to PDF: a mirrored (orientation-5) JPEG is redrawn upright as portrait', async ({ page }) => {
  await openTool(page, 'images-to-pdf')
  await selectFiles(page, [fx('landscape-orient5.jpg')])
  const out = await runAndDownload(page)
  const size = (await pdfDoc(out.path)).getPages()[0]!.getSize()
  expect(size.height).toBeGreaterThan(size.width)
  // Redrawn by the browser (a flate-compressed image), not embedded as the original JPEG.
  expect(readFileSync(out.path).includes('DCTDecode')).toBe(false)
})

test('PDF to images at 72 dpi: PNGs of about 595x842 in page order', async ({ page }) => {
  await openTool(page, 'pdf-to-images')
  await selectFiles(page, [fx('three-pages.pdf')])
  await choose(page, 'Resolution', 'Screen (72 dpi)')
  const out = await runAndDownload(page)
  const entries = Object.entries(readZip(out.path))
  expect(entries.map(([n]) => n)).toEqual(entries.map(([n]) => n).slice().sort())
  expect(entries.map(([n]) => n.match(/page-(\d)/)?.[1])).toEqual(['1', '2', '3'])
  for (const [, bytes] of entries) {
    const { w, h } = pngSize(bytes)
    expect(Math.abs(w - 595)).toBeLessThanOrEqual(2)
    expect(Math.abs(h - 842)).toBeLessThanOrEqual(2)
  }
})

test('watermark text is present on every page', async ({ page }) => {
  await openTool(page, 'watermark')
  await selectFiles(page, [fx('three-pages.pdf')])
  await page.getByLabel('Text', { exact: true }).fill('CONFIDENTIAL')
  const out = await runAndDownload(page)
  const texts = await readPdfTexts(out.path)
  expect(texts).toHaveLength(3)
  for (const t of texts) expect(t).toContain('CONFIDENTIAL')
})

for (const [label, text] of [['Hindi', 'गोपनीय'], ['Chinese', '机密'], ['Cyrillic', 'ДОКУМЕНТ']] as const) {
  test(`watermark in ${label} is drawn as an image on every page @mobile`, async ({ page }) => {
    await openTool(page, 'watermark')
    await selectFiles(page, [fx('three-pages.pdf')])
    await page.getByLabel('Text', { exact: true }).fill(text)
    const out = await runAndDownload(page)
    expect(await pageImageCounts(out.path)).toEqual([1, 1, 1])
    // The original page text is intact and no Latin vector text was added.
    expect(await readPdfTexts(out.path)).toEqual(['Page 1', 'Page 2', 'Page 3'])
  })
}

test('Latin watermark stays vector text (no image)', async ({ page }) => {
  await openTool(page, 'watermark')
  await selectFiles(page, [fx('three-pages.pdf')])
  await page.getByLabel('Text', { exact: true }).fill('CONFIDENTIAL')
  const out = await runAndDownload(page)
  expect(await pageImageCounts(out.path)).toEqual([0, 0, 0])
})

test('page numbers: "1 of 3"', async ({ page }) => {
  await openTool(page, 'page-numbers')
  await selectFiles(page, [fx('three-pages.pdf')])
  await choose(page, 'Format', '1 of N')
  const out = await runAndDownload(page)
  const texts = await readPdfTexts(out.path)
  expect(texts[0]).toContain('1 of 3')
  expect(texts[2]).toContain('3 of 3')
})

test('page numbers in Devanagari digits are drawn as pictures and visible when rasterised', async ({ page }) => {
  await openTool(page, 'page-numbers')
  await selectFiles(page, [fx('three-pages.pdf')])
  await choose(page, 'Digits', '० १ २ ३ (Devanagari)')
  const out = await runAndDownload(page)
  expect(await pageImageCounts(out.path)).toEqual([1, 1, 1])
  expect(await readPdfTexts(out.path)).toEqual(['Page 1', 'Page 2', 'Page 3'])
  // Sanity check with an independent renderer (poppler), when installed: the
  // bottom-centre strip must hold ink.
  let ppm: Buffer | null = null
  try {
    const dir = dirname(out.path)
    execFileSync('pdftoppm', ['-r', '72', '-f', '1', '-l', '1', '-x', '248', '-y', '800', '-W', '100', '-H', '40', out.path, join(dir, 'p')])
    ppm = readFileSync(join(dir, 'p-1.ppm'))
  } catch { /* poppler not installed: skip the pixel check */ }
  if (ppm) {
    let dark = 0
    for (let i = ppm.length - 100 * 40 * 3; i < ppm.length; i++) if (ppm[i]! < 200) dark++
    expect(dark).toBeGreaterThan(20)
  }
})

test('page numbers: custom word and Arabic-Indic digits', async ({ page }) => {
  await openTool(page, 'page-numbers')
  await selectFiles(page, [fx('three-pages.pdf')])
  await choose(page, 'Format', 'Page 1')
  await choose(page, 'Digits', '٠ ١ ٢ ٣ (Arabic-Indic)')
  await page.getByLabel('Word for “Page”').fill('صفحة')
  const out = await runAndDownload(page)
  expect(await pageImageCounts(out.path)).toEqual([1, 1, 1])
})

test('protect: output is encrypted, opens only with the password', async ({ page }) => {
  await openTool(page, 'protect')
  await selectFiles(page, [fx('three-pages.pdf')])
  await page.getByLabel('Password', { exact: true }).fill('s3cret-pw')
  await page.getByLabel('Confirm password').fill('s3cret-pw')
  const out = await runAndDownload(page)
  expect(readFileSync(out.path).toString('latin1')).toContain('/Encrypt')
  await expect(readPdfTexts(out.path)).rejects.toThrow()
  expect(await readPdfTexts(out.path, 's3cret-pw')).toEqual(['Page 1', 'Page 2', 'Page 3'])
})

test('unlock: password-protected fixture plus the password gives readable text', async ({ page }) => {
  await openTool(page, 'unlock')
  await selectFiles(page, [fx('encrypted.pdf')])
  await page.getByLabel('Password', { exact: true }).fill(LEAK_PASSWORD)
  const out = await runAndDownload(page)
  expect(readFileSync(out.path).toString('latin1')).not.toContain('/Encrypt')
  expect(await readPdfTexts(out.path)).toEqual(['Page 1', 'Page 2'])
})

test('rotate: "remove document information" drops title and author, and is off by default', async ({ page }) => {
  await openTool(page, 'rotate')
  await selectFiles(page, [fx('ESDY-LEAK-7f3a9c.pdf')])
  const kept = await runAndDownload(page)
  expect((await pdfDoc(kept.path)).getTitle()).toBe('ESDY-LEAK-7f3a9c')
  await page.getByLabel(/Remove the title, author and other document information/).check()
  const stripped = await runAndDownload(page)
  const doc = await pdfDoc(stripped.path)
  expect(doc.getTitle()).toBeUndefined()
  expect(doc.getAuthor()).toBeUndefined()
  expect(await readPdfTexts(stripped.path)).toHaveLength(3)
})

for (const [id, set] of [['watermark', async (_p: import('@playwright/test').Page) => {}], ['page-numbers', async (_p: import('@playwright/test').Page) => {}]] as const) {
  test(`${id}: page 1 of the result is shown under the download`, async ({ page }) => {
    await openTool(page, id)
    await selectFiles(page, [fx('three-pages.pdf')])
    await set(page)
    await runAndDownload(page)
    const img = page.locator('figure.preview img')
    await expect(img).toBeVisible()
    await expect.poll(() => img.evaluate((i: HTMLImageElement) => i.naturalWidth)).toBeGreaterThan(100)
  })
}

test('delete: clicking a page thumbnail fills the list, and the result lacks that page', async ({ page }) => {
  await openTool(page, 'delete')
  await selectFiles(page, [fx('three-pages.pdf')])
  await page.locator('li[data-page="1"]').click()
  await expect(page.getByLabel('Pages to delete')).toHaveValue('2')
  const out = await runAndDownload(page)
  expect(await readPdfTexts(out.path)).toEqual(['Page 1', 'Page 3'])
})

test('watermark: "Preview selected page" shows the stamp before Run and saves nothing', async ({ page }) => {
  await openTool(page, 'watermark')
  await selectFiles(page, [fx('three-pages.pdf')])
  await page.getByRole('button', { name: 'Preview selected page' }).click()
  const img = page.locator('figure.preview img')
  await expect(img).toBeVisible()
  await expect(page.locator('figure.preview figcaption')).toContainText('Nothing is saved until you press Run')
  await expect(page.locator('section.results, a.download')).toHaveCount(0)
})

test('rotate on several PDFs runs once per file and offers every result and a zip', async ({ page }) => {
  await openTool(page, 'rotate')
  await selectFiles(page, [fx('three-pages.pdf'), fx('two-pages.pdf')])
  const out = await runAndDownload(page) // with two results this is the zip
  await expect(page.locator('.results a.download')).toHaveCount(2)
  expect(Object.keys(readZip(out.path)).sort()).toEqual(['three-pages-rotated.pdf', 'two-pages-rotated.pdf'])
})

test('a batch where one file cannot take the options still returns the others, and says which failed', async ({ page }) => {
  await openTool(page, 'rotate')
  await selectFiles(page, [fx('three-pages.pdf'), fx('two-pages.pdf')])
  await page.getByRole('textbox', { name: 'Pages', exact: true }).fill('3')
  await runAndDownload(page)
  await expect(page.locator('.results a.download')).toHaveCount(1)
  await expect(page.locator('.results .notice')).toContainText("File 2: Page 3 doesn't exist")
})

test('protect: Printing not allowed sets the print bit off, with a random owner password and a note', async ({ page }) => {
  await openTool(page, 'protect')
  await selectFiles(page, [fx('three-pages.pdf')])
  await page.getByLabel('Password', { exact: true }).fill('s3cret-pw')
  await page.getByLabel('Confirm password').fill('s3cret-pw')
  await page.getByText('Advanced', { exact: true }).click()
  await choose(page, 'Printing', 'Not allowed')
  const out = await runAndDownload(page)
  await expect(page.locator('.results .notice')).toContainText('printing not allowed')
  const bytes = readFileSync(out.path).toString('latin1')
  const p = Number(/\/P (-?\d+)/.exec(bytes)![1]) >>> 0
  expect(p & 4).toBe(0)
  expect(await readPdfTexts(out.path, 's3cret-pw')).toEqual(['Page 1', 'Page 2', 'Page 3'])
})
