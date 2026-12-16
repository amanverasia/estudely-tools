import { readFileSync } from 'node:fs'
import { loadImage } from '@napi-rs/canvas'
import { expect, type Page, test } from '@playwright/test'
import { PDFDocument } from 'pdf-lib'
import { cspViolations, downloadResults, expectInjectionBlocked, fx, LEAK_MARKER, openTool, readZip, run, selectFiles, watchNetwork } from './helpers'

const photo = 'Photograph: 200 × 230 pixels, JPEG, 20–50 KB.'
const instructions = `${photo} Signature: 140 × 60 pixels, 10–20 KB. Certificates: PDF, maximum 500 KB.`
const item = (page: Page, role: string) => page.getByRole('article', { name: role, exact: true })
const fits = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)

// Observe the real lazy chunks and worker traffic, including the second run.
async function privacy(page: Page) {
  const net = watchNetwork(page), csp = await cspViolations(page)
  const logs: string[] = []
  page.on('console', message => { if (message.text().includes(LEAK_MARKER)) logs.push(message.type()) })
  return async () => {
    for (const r of net.requests) {
      expect(new URL(r.url).origin).toBe(new URL(page.url()).origin)
      expect(['GET', 'HEAD']).toContain(r.method)
      expect(r.postData).toBeNull()
      expect(JSON.stringify(r)).not.toContain(LEAK_MARKER)
    }
    expect([...net.pageUrls, page.url()].join('\n')).not.toContain(LEAK_MARKER)
    expect(logs).toEqual([])
    await expectInjectionBlocked(net)
    expect(await csp.violations()).toEqual([])
    expect(csp.pageErrors).toEqual([])
    expect(csp.consoleProblems).toEqual([])
    expect(await page.evaluate(async () => [
      ...Object.keys(localStorage).filter(k => k !== 'theme'), ...Object.keys(sessionStorage), ...await caches.keys(),
      ...await navigator.serviceWorker.getRegistrations(), ...(indexedDB.databases ? await indexedDB.databases() : []),
    ])).toEqual([])
  }
}

test('packet: check mixed files, correct a misleading label and reassign by keyboard @mobile', async ({ page }) => {
  const check = await privacy(page)
  await openTool(page, 'packet')
  const original = readFileSync(fx('landscape-orient6.jpg'))
  await page.locator('.drop input').setInputFiles([
    { name: `${LEAK_MARKER}.png`, mimeType: 'image/png', buffer: original },
    { name: 'broken.jpg', mimeType: 'image/jpeg', buffer: Buffer.from([255, 216, 255]) },
    { name: 'certificate.pdf', mimeType: 'application/pdf', buffer: readFileSync(fx('two-pages.pdf')) },
    { name: 'extra.txt', mimeType: 'text/plain', buffer: Buffer.from(LEAK_MARKER) },
  ])
  const slots = page.locator('.packet-slot')
  const portrait = slots.first()
  await portrait.locator('summary').filter({ hasText: 'Edit rules' }).press('Enter')
  await portrait.getByLabel('Image width (px)').fill('20')
  await portrait.getByLabel('Image height (px)').fill('40')
  await portrait.getByLabel('Minimum KB').fill('0')
  await run(page)
  const report = item(page, 'Photograph')
  await expect(report).toContainText('Mislabeled')
  await expect(report).toContainText('Actual: JPEG')
  await expect(report).toContainText('Actual: 20 × 40 px')
  await expect(item(page, 'Signature')).toContainText('Unreadable')
  await expect(item(page, 'Certificates')).toContainText('Actual: 2')
  await expect(item(page, 'Unassigned file')).toContainText('extra.txt')
  expect(await fits(page)).toBe(true)
  await report.getByRole('button', { name: 'Correct file label and recheck' }).press('Enter')
  await expect(report).toContainText('Rechecked copy')
  await expect(report.locator('h4')).toContainText('Pass')
  const results = readZip((await downloadResults(page)).path)
  expect(Buffer.from(results[`${LEAK_MARKER}-corrected-1.jpg`]!)).toEqual(original)
  expect(Buffer.from(results['packet-checklist.txt']!).toString()).toContain('Unreadable')
  const signature = slots.nth(1)
  await signature.locator('.packet-file summary').press('Enter')
  await signature.getByRole('radio', { name: 'None' }).press('Space')
  await expect(page.locator('.results')).toHaveCount(0)
  await signature.getByRole('button', { name: 'Move role up' }).press('Enter')
  await expect(slots.first().getByLabel('Document role')).toHaveValue('Signature')
  await run(page)
  await expect(item(page, 'Signature').locator('h4')).toContainText('Missing')
  await expect(report).toContainText('Rechecked copy')
  await expect(item(page, 'Unassigned file')).toHaveCount(2)
  page.once('dialog', dialog => void dialog.accept())
  await page.getByRole('button', { name: 'Clear', exact: true }).click()
  await expect(page.locator('.results, .files li')).toHaveCount(0)
  await expect(page.locator('main')).not.toContainText(LEAK_MARKER)
  await check()
})

test('packet: fit a copy to the role, remeasure the actual JPEG and keep the original', async ({ page }) => {
  await openTool(page, 'packet')
  await selectFiles(page, [fx('landscape.png')])
  const slot = page.locator('.packet-slot').first()
  await slot.locator('summary').filter({ hasText: 'Edit rules' }).click()
  await slot.getByLabel('Image width (px)').fill('80')
  await slot.getByLabel('Image height (px)').fill('45')
  await slot.getByLabel('Minimum KB').fill('0')
  await page.locator('.packet-slot').nth(1).getByLabel('Required', { exact: true }).uncheck()
  await run(page)
  const report = item(page, 'Photograph')
  await expect(report).toContainText('Actual: PNG')
  await expect(item(page, 'Signature').locator('h4')).toContainText('Optional')
  await report.getByRole('button', { name: 'Make JPEG and recheck' }).click()
  await expect(report.locator('h4')).toContainText('Pass')
  const zip = readZip((await downloadResults(page)).path)
  const jpeg = zip['landscape-corrected-1.jpg']!
  const image = await loadImage(Buffer.from(jpeg))
  expect([image.width, image.height]).toEqual([80, 45])
  await expect(report).toContainText(`Actual: ${jpeg.length} bytes`)
  await expect(report).toContainText('Actual: 80 × 45 px')
  await slot.getByRole('button', { name: 'Use original instead' }).click()
  await run(page)
  await expect(report).toContainText('Actual: PNG')
  await expect(page.locator('a.download')).toHaveCount(1)
})

test('packet: identical source names stay distinct in the checklist and ZIP after moving a corrected role', async ({ page }) => {
  await openTool(page, 'packet')
  const names = ['landscape-orient1.jpg', 'landscape-orient6.jpg']
  await page.locator('.drop input').setInputFiles(names.map(name => ({
    name: 'duplicate.png', mimeType: 'image/png', buffer: readFileSync(fx(name)),
  })))
  await run(page)
  const correct = async (role: string) => {
    const article = item(page, role)
    await article.getByRole('button', { name: 'Correct file label and recheck' }).click()
    await expect(article).toContainText('Rechecked copy')
    await expect(article.getByRole('button', { name: 'Correct file label and recheck' })).toHaveCount(0)
  }
  await correct('Photograph')
  await page.locator('.packet-slot').first().getByRole('button', { name: 'Move role down' }).click()
  await run(page)
  await correct('Signature')
  const zip = readZip((await downloadResults(page)).path)
  const report = Buffer.from(zip['packet-checklist.txt']!).toString()
  for (const [index, role] of ['Photograph', 'Signature'].entries()) {
    const name = `duplicate-corrected-${index + 1}.jpg`
    expect(report).toContain(`${role} · ${name}`)
    expect(Buffer.from(zip[name]!)).toEqual(readFileSync(fx(names[index]!)))
    await expect(item(page, role).locator('h4')).toContainText(name)
  }
})

test('packet: signed paper changes need confirmation and are checked on the final PDF', async ({ page }) => {
  await openTool(page, 'packet')
  await selectFiles(page, [fx('signed-like.pdf')])
  const slot = page.locator('.packet-slot').nth(2)
  await slot.locator('summary').filter({ hasText: 'Edit rules' }).click()
  await slot.getByLabel('Page width (mm)').fill('135')
  await slot.getByLabel('Page height (mm)').fill('190')
  await slot.getByLabel('Maximum pages').fill('1')
  await run(page)
  const report = item(page, 'Certificates')
  await expect(report).toContainText('Signed PDF detected')
  const fix = report.getByRole('button', { name: 'Make PDF and recheck' })
  await fix.click()
  await expect(page.locator('a.download')).toHaveCount(1)
  await report.getByLabel('I understand that changing this signed PDF').check()
  await fix.click()
  await expect(report).toContainText('Rechecked copy')
  await expect(report).toContainText('Page 1: 135 × 190 mm')
  await expect(report).toContainText('The original is signed')
  const zip = readZip((await downloadResults(page)).path)
  const pdf = await PDFDocument.load(zip['signed-like-corrected-3.pdf']!)
  expect(pdf.getPage(0).getWidth() * 25.4 / 72).toBeCloseTo(135, 2)
})

test('packet: convert one selected PDF page to an image at the role’s pixel dimensions', async ({ page }) => {
  const check = await privacy(page)
  await openTool(page, 'packet')
  await selectFiles(page, [fx('two-pages.pdf')])
  await page.getByRole('button', { name: 'Assign in file order' }).click()
  await run(page)
  const report = item(page, 'Photograph')
  await report.getByLabel('PDF page to use as an image').fill('2')
  await report.getByRole('button', { name: 'Make JPEG and recheck' }).click()
  await expect(report).toContainText('Actual: 413 × 531 px')
  await expect(page.locator('.results')).toContainText('Only PDF page 2 was converted')
  const zip = readZip((await downloadResults(page)).path)
  const jpeg = await loadImage(Buffer.from(zip['two-pages-corrected-1.jpg']!))
  expect([jpeg.width, jpeg.height]).toEqual([413, 531])
  await check()
})

test('exam kit: review, correct or discard a paste; fix only the missed photo and check the final ZIP @mobile', async ({ page }) => {
  const check = await privacy(page)
  await openTool(page, 'exam-pack')
  const input = page.getByLabel('Paste requirements (optional)')
  const preview = page.getByRole('button', { name: 'Preview requirements' })
  const width = page.getByLabel('Photo width (px)', { exact: true })
  await input.fill('Photograph: 120 × 90 px or 240 × 180 px, PNG/JPEG, 50–10 KB.')
  await preview.press('Enter')
  await expect(page.locator('.packet-review')).toContainText('Contradictory size limits')
  await page.getByRole('button', { name: 'Discard requirements' }).press('Enter')
  await expect(input).toHaveValue('')
  await expect(width).toHaveValue('413')
  await input.fill(`${LEAK_MARKER}\n${instructions}`)
  await preview.press('Enter')
  await expect(width).toHaveValue('413')
  const review = page.getByRole('group', { name: 'Photograph · proposed settings', exact: true })
  await expect(review.getByLabel('Proposed width (px)')).toHaveValue('200')
  await review.getByLabel('Proposed width (px)').fill('201')
  await expect(page.locator('.packet-review')).toContainText('Format not specified')
  expect(await fits(page)).toBe(true)
  await page.getByRole('button', { name: 'Apply reviewed requirements' }).press('Enter')
  await expect(width).toHaveValue('201')
  await expect(page.getByLabel('Signature height (px)')).toHaveValue('60')
  await selectFiles(page, [fx(`${LEAK_MARKER}.png`), fx('landscape-orient6.jpg'), fx('two-pages.pdf')])
  await run(page)
  const before = readZip((await downloadResults(page)).path)
  await expect(item(page, 'Photo')).toContainText(`Below minimum by ${20480 - before['photo.jpg']!.length} bytes`)
  await item(page, 'Photo').getByRole('button', { name: 'Fix photo' }).press('Enter')
  const low = page.getByRole('group', { name: 'Photo · JPEG', exact: true }).getByLabel('Minimum KB', { exact: true })
  await expect(low).toBeFocused()
  await page.getByLabel('Replacement photo').setInputFiles(fx('landscape-orient6.jpg'))
  await expect(page.locator('.photo-framing figcaption')).toContainText('20 × 40 px')
  await low.fill('0')
  await width.fill('222')
  await expect(page.locator('.results')).toHaveCount(0)
  await page.getByRole('button', { name: 'Recheck kit' }).press('Enter')
  await expect(item(page, 'Photo')).toContainText('Actual: 222 × 230 px')
  await expect(item(page, 'Signature')).toContainText('Reused the previous output')
  await expect(item(page, 'Certificates')).toContainText('Reused the previous output')
  const after = readZip((await downloadResults(page)).path)
  expect(after['signature.jpg']).toEqual(before['signature.jpg'])
  expect(after['certificates.pdf']).toEqual(before['certificates.pdf'])
  expect((await loadImage(Buffer.from(after['photo.jpg']!))).width).toBe(222)
  await expect(item(page, 'Photo')).toContainText(`Actual: ${after['photo.jpg']!.length} bytes`)
  expect(await fits(page)).toBe(true)
  await check()
})
