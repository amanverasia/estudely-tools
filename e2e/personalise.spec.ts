import { Canvas } from '@napi-rs/canvas'
import { expect, type Page, test } from '@playwright/test'
import { degrees, PDFDocument, PDFName, PDFNumber, rgb } from 'pdf-lib'
import { OPS } from 'pdfjs-dist/legacy/build/pdf.mjs'
import { choose, cspViolations, expectInjectionBlocked, fx, LEAK_MARKER, openDownloadedPdf, openTool, pdfDoc,
  readZip, runAndDownload, runButton, selectFiles, status, watchNetwork } from './helpers'

const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true })
const value = (page: Page, name: string) => page.getByRole('textbox', { name, exact: true })
const csv = (page: Page, text: string) => page.getByLabel('Select CSV', { exact: true }).setInputFiles({
  name: `${LEAK_MARKER}.csv`, mimeType: 'text/csv', buffer: Buffer.from(text),
})

async function design(page: Page) {
  const doc = await PDFDocument.create()
  doc.setTitle(LEAK_MARKER)
  const sheet = doc.addPage([400, 600])
  sheet.setCropBox(20, 30, 300, 500)
  sheet.setRotation(degrees(90))
  sheet.node.set(PDFName.of('UserUnit'), PDFNumber.of(1.2))
  sheet.drawRectangle({ x: 20, y: 30, width: 100, height: 12, color: rgb(0, 0, 0) })
  await page.locator('.drop input[type=file]').setInputFiles({
    name: `${LEAK_MARKER}.pdf`, mimeType: 'application/pdf', buffer: Buffer.from(await doc.save()),
  })
  await expect(page.locator('.personalise')).toContainText('211.67 × 127.00 mm')
}

test('correct, position, skip and sample a class list before exporting a ZIP and combined PDF @mobile', async ({ page, baseURL }) => {
  const net = watchNetwork(page), csp = await cspViolations(page)
  await page.setViewportSize({ width: 320, height: 740 })
  await openTool(page, 'personalise')
  await selectFiles(page, [fx('two-pages.pdf')])
  await expect(page.locator('.personalise')).toContainText('Choose a single-page PDF')
  await expect(runButton(page)).toBeDisabled()
  await design(page)
  await csv(page, 'Name, NAME \nA,B')
  await expect(page.locator('.personalise')).toContainText('Duplicate headers')
  await csv(page, `Name,ID,Note\r\n"Dua, A",0001,${LEAK_MARKER}\r\n"Dua, A",0002,\r\n,0003,\r\n${'Long '.repeat(32)},0004,\r\n\u0378,0005,`)
  await expect(value(page, 'Name')).toHaveValue('Dua, A')
  await expect(page.locator('.personalise-summary')).toContainText('Rows: 3, 4, 5')
  await expect(runButton(page)).toBeDisabled()
  await button(page, 'Add field').press('Enter')
  await expect(value(page, 'ID')).toHaveValue('0001')
  await choose(page, 'Text alignment', 'Right')
  await page.getByLabel('Field width (mm)').fill('70')
  await page.getByLabel('Left (mm)').fill('30')
  await page.getByLabel('Baseline from top (mm)').fill('95')
  const move = button(page, 'Move selected field')
  await move.press('ArrowRight')
  await move.press('Shift+ArrowUp')
  await expect(page.getByLabel('Left (mm)')).toHaveValue('31')
  await expect(page.getByLabel('Baseline from top (mm)')).toHaveValue('90')
  await button(page, 'Enlarge preview').press('Enter')
  await expect(page.getByRole('region', { name: 'Preview area' })).toHaveAttribute('tabindex', '0')
  await button(page, 'Fit page').press('Enter')
  const narrow = await page.evaluate(() => {
    const targets = Array.from(document.querySelectorAll('.personalise :is(.choice,button,textarea,input[type=number],.personalise-picker)'))
      .map(el => el.getBoundingClientRect()).filter(r => r.width && r.height)
    return { fits: document.documentElement.scrollWidth <= innerWidth, touch: targets.every(r => r.width >= 44 && r.height >= 44) }
  })
  expect(narrow).toEqual({ fits: true, touch: true })
  await button(page, 'Next flagged row').click()
  await expect(page.locator('.personalise-issues')).toContainText('Missing value')
  await value(page, 'Name').fill('Asha')
  await button(page, 'Next flagged row').click()
  await expect(page.locator('.personalise-issues')).toContainText('Text overflow')
  await page.getByLabel('Skip this row').check()
  await button(page, 'Next flagged row').click()
  await expect(page.locator('.personalise-issues')).toContainText('glyph')
  await page.getByLabel('Skip this row').check()
  await page.getByLabel('Preview row', { exact: true }).fill('3')
  await expect(value(page, 'Name')).toHaveValue('Asha')
  await button(page, 'Just this row').click()
  const sample = await runAndDownload(page)
  expect(sample.name).toBe('003-Asha.pdf')
  await expect(page.locator('.results')).toContainText('actual size (100%)')
  await button(page, 'All rows').click()
  await expect(page.locator('.results')).toHaveCount(0)
  const zip = readZip((await runAndDownload(page)).path)
  expect(Object.keys(zip)).toEqual(['001-Dua A.pdf', '002-Dua A.pdf', '003-Asha.pdf'])
  for (const bytes of Object.values(zip)) {
    const doc = await PDFDocument.load(bytes, { updateMetadata: false })
    expect(doc.getPageCount()).toBe(1)
    expect(doc.getTitle()).toBeUndefined()
    expect(doc.getPage(0).getWidth()).toBeCloseTo(600, 5)
    expect(doc.getPage(0).getHeight()).toBeCloseTo(360, 5)
  }
  expect(Buffer.from(zip['001-Dua A.pdf']!).equals(Buffer.from(zip['002-Dua A.pdf']!))).toBe(false)
  await choose(page, 'PDF output', 'Combined PDF')
  const task = openDownloadedPdf((await runAndDownload(page)).path)
  try {
    const pdf = await task.promise
    expect(pdf.numPages).toBe(3)
    const sheet = await pdf.getPage(1)
    const viewport = sheet.getViewport({ scale: 5 * 25.4 / 72 })
    const canvas = new Canvas(Math.round(viewport.width), Math.round(viewport.height))
    await sheet.render({ viewport, canvas: canvas as unknown as HTMLCanvasElement }).promise
    const g = canvas.getContext('2d')
    // The rotated black design strip stays at the top left. Check the actual
    // ink of the right-aligned identifier against its 101 mm field edge.
    expect(g.getImageData(10, 10, 1, 1).data[0]).toBeLessThan(30)
    const data = g.getImageData(0, 410, canvas.width, 55).data
    let right = 0
    for (let i = 0; i < data.length; i += 4) if (data[i]! < 100) right = Math.max(right, i / 4 % canvas.width)
    expect(right / 5).toBeGreaterThan(98)
    expect(right / 5).toBeLessThan(102)
  } finally { await task.destroy() }
  await expect(page.locator('.results')).toContainText('3 succeeded · 0 failed · 2 skipped')
  await page.getByText('Row report', { exact: true }).click()
  await expect(page.locator('.personalise-report li')).toHaveText(['Page 1', 'Page 2', 'Page 3', 'Skipped', 'Skipped'])
  expect(JSON.stringify([...net.requests, ...net.pageUrls, page.url()])).not.toContain(LEAK_MARKER)
  for (const req of net.requests) {
    expect(new URL(req.url).origin).toBe(new URL(baseURL!).origin)
    expect(['GET', 'HEAD']).toContain(req.method)
    expect(req.postData).toBeNull()
  }
  expect(await page.evaluate(async () => [
    ...Object.keys(localStorage).filter(key => key !== 'theme'), ...Object.keys(sessionStorage),
    ...await caches.keys(), ...(typeof indexedDB.databases === 'function' ? await indexedDB.databases() : []),
  ])).toEqual([])
  await expectInjectionBlocked(net)
  expect(await csp.violations()).toEqual([])
  expect(csp.consoleProblems).toEqual([])
  expect(csp.pageErrors).toEqual([])
})

test('retyping or pasting the print width preserves a narrow right-aligned field in the exported PDF', async ({ page }) => {
  await openTool(page, 'personalise')
  const template = new Canvas(210, 210)
  const g = template.getContext('2d')
  g.fillStyle = '#fff'
  g.fillRect(0, 0, 210, 210)
  await page.locator('.drop input').setInputFiles({ name: 'square.png', mimeType: 'image/png', buffer: template.toBuffer('image/png') })
  const width = page.getByLabel('Image print width (mm)')
  await expect(width).toHaveValue('210')
  await csv(page, 'ID\n1\n2')
  const left = page.getByLabel('Left (mm)'), baseline = page.getByLabel('Baseline from top (mm)')
  const fieldWidth = page.getByLabel('Field width (mm)')
  await left.fill('11.3')
  await baseline.fill('51.7')
  await fieldWidth.fill('3.5')
  await page.getByLabel('Font size (pt)').fill('7')
  await choose(page, 'Text alignment', 'Right')
  await button(page, 'Just this row').click()
  async function placement() {
    const task = openDownloadedPdf((await runAndDownload(page)).path)
    try {
      const sheet = await (await task.promise).getPage(1)
      const { fnArray, argsArray } = await sheet.getOperatorList()
      // Only the text stamp is translated; the background starts at (0, 0).
      const moves = argsArray.filter((args, i) => fnArray[i] === OPS.transform && (args[4] || args[5]))
      expect(moves).toHaveLength(1)
      return moves[0]
    } finally { await task.destroy() }
  }
  const original = await placement()
  await width.fill('')
  await width.pressSequentially('210')
  await expect(left).toHaveValue('11.3')
  await expect(baseline).toHaveValue('51.7')
  await expect(fieldWidth).toHaveValue('3.5')
  expect(await placement()).toEqual(original)
  await width.fill('')
  await width.fill('210')
  expect(await placement()).toEqual(original)
})

test('drag a field on an image and review Indic names with the device fonts', async ({ page }) => {
  await page.emulateMedia({ colorScheme: 'dark' })
  await openTool(page, 'personalise')
  await selectFiles(page, [fx('landscape-orient6.jpg')])
  await page.getByLabel('Image print width (mm)').fill('60')
  await csv(page, 'Name\nअनिल\nકિરણ\nA')
  const handle = button(page, 'Move selected field')
  await handle.scrollIntoViewIfNeeded()
  const box = (await handle.boundingBox())!
  const preview = page.locator('.personalise-paper canvas')
  const width = (await preview.boundingBox())!.width
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2)
  await page.mouse.down()
  await page.mouse.move(box.x + box.width / 2 + width / 20, box.y + box.height / 2, { steps: 5 })
  await page.mouse.up()
  expect(Number(await page.getByLabel('Left (mm)').inputValue())).toBeCloseTo(9, 0)
  for (const name of ['अनिल', 'કિરણ']) {
    await expect(value(page, 'Name')).toHaveValue(name)
    // Availability depends on the test host. A missing font must be
    // reviewable without preventing export of the other rows.
    if ((await page.locator('.personalise-issues').textContent())?.includes('glyph')) {
      await expect(runButton(page)).toBeDisabled()
      await page.getByLabel('Skip this row').check()
    }
    await button(page, 'Next row').click()
  }
  await choose(page, 'PDF output', 'Combined PDF')
  const doc = await pdfDoc((await runAndDownload(page)).path)
  expect(doc.getPage(0).getWidth() * 25.4 / 72).toBeCloseTo(60, 4)
  expect(doc.getPage(0).getHeight() * 25.4 / 72).toBeCloseTo(120, 4)
})

test('cancel a real batch, clear and run again with a new list @mobile', async ({ page }) => {
  await openTool(page, 'personalise')
  await selectFiles(page, [fx('landscape.png')])
  await csv(page, 'Name\n' + Array.from({ length: 100 }, (_, i) => `Participant ${i + 1}`).join('\n'))
  await choose(page, 'PDF output', 'Combined PDF')
  await runButton(page).click()
  await expect(status(page)).toContainText('Preparing row')
  await button(page, 'Cancel').click()
  await expect(status(page)).toHaveText('Cancelled.')
  await expect(page.locator('.results')).toHaveCount(0)
  await button(page, 'Clear').click()
  await expect(page.locator('.personalise textarea')).toHaveCount(0)
  await expect(page.locator('ul.files li')).toHaveCount(0)
  await selectFiles(page, [fx('landscape.png')])
  await csv(page, 'Name\nNew')
  expect((await runAndDownload(page)).name).toBe('001-New.pdf')
})
