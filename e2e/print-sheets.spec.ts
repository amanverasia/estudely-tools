import { Canvas } from '@napi-rs/canvas'
import { expect, type Page, test } from '@playwright/test'
import { choose, cspViolations, downloadResults, expectInjectionBlocked, fx, LEAK_MARKER, openDownloadedPdf,
  openTool, readPdfTexts, runAndDownload, runButton, selectFiles, watchNetwork } from './helpers'

async function narrow(page: Page) {
  await page.setViewportSize({ width: 320, height: 760 })
  await expect(page.locator('.sheet-preview canvas')).toBeVisible()
  const layout = await page.evaluate(() => {
    const targets = [...document.querySelectorAll('.sheet-editor :is(button, input[type=number], .choice)')]
      .map(el => el.getBoundingClientRect()).filter(r => r.width && r.height)
    return { fits: document.documentElement.scrollWidth <= innerWidth,
      touch: targets.every(r => r.height >= 44 && r.width >= 44) }
  })
  expect(layout).toEqual({ fits: true, touch: true })
}

test('photo sheets: oriented fit, per-photo copies, overflow and actual-size PDF stay local @mobile', async ({ page, baseURL }) => {
  const net = watchNetwork(page), csp = await cspViolations(page)
  await openTool(page, 'photo-sheets')
  await selectFiles(page, [fx(`${LEAK_MARKER}.png`), fx('landscape-orient6.jpg')])
  await page.getByLabel('Copies for photo 2').fill('2')
  await page.getByRole('button', { name: 'Move landscape-orient6.jpg up' }).click()
  await expect(page.getByLabel('Copies for photo 1')).toHaveValue('2')
  await choose(page, 'Paper size', '4 × 6 in')
  await choose(page, 'Orientation', 'Landscape')
  const width = page.getByLabel('Photo width (mm)')
  await width.fill('140')
  await expect(page.locator('.utility-form')).toContainText('No photo fits')
  await expect(runButton(page)).toBeDisabled()
  await width.fill('60')
  await page.getByLabel('Photo height (mm)').fill('80')
  await choose(page, 'Framing', 'Fit whole photo')
  const figure = page.locator('.sheet-preview')
  await expect(figure).toContainText('2 per page (2 × 1)')
  await expect(figure).toContainText('1 copy on later pages')
  await expect(figure).toContainText('Page 1 of 2')
  await narrow(page)

  // The fixture has a red left half and blue right half before EXIF 6.
  // Fitting the upright image in 60 × 80 mm leaves 10 mm white on each side.
  const preview = await figure.locator('canvas').evaluate((canvas: HTMLCanvasElement) => {
    const g = canvas.getContext('2d')!
    const pixel = (x: number, y: number) => [...g.getImageData(canvas.width * x / 152.4, canvas.height * y / 101.6, 1, 1).data]
    return [pixel(40, 30), pixel(40, 70), pixel(15, 30), pixel(103, 30)]
  })
  await page.getByRole('button', { name: 'Next page' }).click()
  await expect(figure).toContainText('Page 2 of 2 · Copy 3')
  const { path } = await runAndDownload(page)
  await expect(page.locator('.results')).toContainText('actual size (100%)')
  const task = openDownloadedPdf(path)
  try {
    const doc = await task.promise
    expect(doc.numPages).toBe(2)
    const first = await doc.getPage(1)
    const viewport = first.getViewport({ scale: 25.4 * 5 / 72 })
    expect(viewport.width / 5).toBeCloseTo(152.4, 4)
    expect(viewport.height / 5).toBeCloseTo(101.6, 4)
    const canvas = new Canvas(762, 508)
    await first.render({ canvas: canvas as unknown as HTMLCanvasElement, viewport }).promise
    const pixel = (x: number, y: number) => [...canvas.getContext('2d').getImageData(5 * x, 5 * y, 1, 1).data]
    for (const samples of [preview, [pixel(40, 30), pixel(40, 70), pixel(15, 30), pixel(103, 30)]]) {
      for (const red of [samples[0]!, samples[3]!]) expect(red[0]! - red[2]!).toBeGreaterThan(80)
      expect(samples[1]![2]! - samples[1]![0]!).toBeGreaterThan(80)
      expect(Math.min(...samples[2]!)).toBeGreaterThan(235)
    }
  } finally { await task.destroy() }
  await page.getByLabel('Show cut guides').uncheck()
  await expect(page.locator('.results a.download')).toHaveCount(0)
  expect(JSON.stringify([...net.requests, ...net.pageUrls, page.url()])).not.toContain(LEAK_MARKER)
  for (const req of net.requests) {
    expect(new URL(req.url).origin).toBe(new URL(baseURL!).origin)
    expect(['GET', 'HEAD']).toContain(req.method)
    expect(req.postData).toBeNull()
  }
  expect(await page.evaluate(() => JSON.stringify([localStorage, sessionStorage]))).not.toContain(LEAK_MARKER)
  await expectInjectionBlocked(net)
  expect(await csp.violations()).toEqual([])
  expect(csp.consoleProblems).toEqual([])
  expect(csp.pageErrors).toEqual([])
})

test('OMR: navigate the numbered preview and export by keyboard @mobile', async ({ page }) => {
  await page.goto('/#/omr')
  await page.getByLabel('Number of questions').fill('151')
  await page.getByLabel('Choices per question').fill('5')
  await page.getByRole('checkbox', { name: 'Name', exact: true }).uncheck()
  await page.getByRole('checkbox', { name: 'Date', exact: true }).check()
  await expect(page.locator('.sheet-controls')).toContainText('compatibility with OMR readers is not guaranteed')
  await narrow(page)
  await page.getByRole('button', { name: 'Enlarge preview' }).press('Enter')
  const viewport = page.getByRole('region', { name: 'Preview area' })
  await expect(viewport).toHaveAttribute('tabindex', '0')
  expect(await viewport.evaluate(el => el.scrollWidth > el.clientWidth && el.scrollHeight > el.clientHeight)).toBe(true)
  await page.getByRole('button', { name: 'Fit page' }).press('Enter')
  const next = page.getByRole('button', { name: 'Next page' })
  await next.focus()
  await page.keyboard.press('ArrowRight')
  await expect(page.locator('.sheet-pager')).toContainText('Page 2 of 3 · Questions 76–150')
  await page.keyboard.press('End')
  await expect(next).toBeFocused()
  await expect(page.getByRole('img', { name: /Question 151 · A–E/ })).toBeVisible()
  await page.keyboard.press('Control+Enter')
  await expect(page.locator('.results h2')).toBeFocused()
  const labels = await readPdfTexts((await downloadResults(page)).path)
  expect(labels).toHaveLength(3)
  for (const [i, text] of labels.entries()) {
    expect(text).toContain(`Page ${i + 1} of 3`)
    expect(text).toContain('Roll number')
    expect(text).toContain('Date')
    expect(text).not.toContain('Name')
    expect(text).toMatch(/Q\s*A\s*B\s*C\s*D\s*E/)
  }
  expect(labels[2]).toContain('151')
})

test('written answers: individual marks and space repaginate whole questions @mobile', async ({ page }) => {
  await page.goto('/#/answer-sheets')
  await page.getByLabel('Number of questions').fill('3')
  await page.getByLabel('Lines per answer').fill('14')
  await expect(page.locator('.sheet-pager')).toContainText('Questions 1–2')
  await choose(page, 'Writing area', 'Boxed')
  await page.getByRole('button', { name: 'Adjust a question' }).press('Enter')
  await expect(page.getByLabel('Question number')).toBeFocused()
  const lines = page.getByLabel('Lines', { exact: true })
  await lines.fill('32')
  await expect(page.locator('.utility-form')).toContainText('will not fit on one page')
  await expect(runButton(page)).toBeDisabled()
  await lines.fill('19')
  await page.getByLabel('Marks', { exact: true }).fill('7.5')
  await narrow(page)
  await page.getByRole('button', { name: 'Next page' }).click()
  await expect(page.locator('.sheet-pager')).toContainText('Page 2 of 2 · Questions 2–3')
  const labels = await readPdfTexts((await runAndDownload(page)).path)
  expect(labels).toHaveLength(2)
  expect(labels[0]).toMatch(/Page 1 of 2.*Question 1.*7\.5 marks/)
  expect(labels[0]).not.toContain('Question 2')
  expect(labels[1]).toMatch(/Page 2 of 2.*Question 2.*5 marks.*Question 3.*5 marks/)
  await page.getByRole('button', { name: 'Remove adjustment' }).click()
  await expect(page.locator('.results a.download')).toHaveCount(0)
  await expect(page.locator('.sheet-pager')).toContainText('Questions 1–2')
})
