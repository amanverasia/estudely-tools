import { createCanvas } from '@napi-rs/canvas'
import { expect, type Locator, type Page, test } from '@playwright/test'
import { PDFDocument } from 'pdf-lib'
import {
  choose, cspViolations, downloadResults, expectInjectionBlocked, LEAK_MARKER, openTool, pdfDoc, readZip,
  run, runAndDownload, watchNetwork,
} from './helpers'

function scan(kind: 'dark' | 'clean' | 'clipped' | 'blank') {
  const c = createCanvas(360, 480), g = c.getContext('2d')
  g.fillStyle = kind === 'dark' ? '#484848' : '#e4e4e4'
  g.fillRect(0, 0, c.width, c.height)
  g.fillStyle = '#151515'
  if (kind !== 'blank') for (let y = 36; y < 452; y += 24) {
    for (let x = kind === 'clipped' ? -12 : 32; x < 300; x += 42) g.fillRect(x, y, 32, 6)
  }
  return { name: `${LEAK_MARKER}.png`, mimeType: 'image/png', buffer: c.toBuffer('image/png') }
}

async function certificates() {
  const pdf = await PDFDocument.create()
  for (const kind of ['dark', 'clean', 'clipped', 'clean', 'blank'] as const) {
    const image = await pdf.embedPng(scan(kind).buffer)
    pdf.addPage([360, 480]).drawImage(image, { x: 0, y: 0, width: 360, height: 480 })
  }
  return { name: `${LEAK_MARKER}.pdf`, mimeType: 'application/pdf', buffer: Buffer.from(await pdf.save()) }
}

const article = (page: Page, name: string) => page.getByRole('article', { name, exact: true })
const button = (root: Locator, name: string) => root.getByRole('button', { name, exact: true })
const done = (root: Locator) => expect(root.getByRole('status')).toHaveText('Scan check complete.')
const fits = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)

test('Photo to scan: compare, correct and recheck one of two same-name photos before saving @mobile', async ({ page, hasTouch }) => {
  await page.setViewportSize({ width: 320, height: 740 })
  await page.emulateMedia({ colorScheme: 'dark' })
  await openTool(page, 'photo-scan')
  await page.locator('.drop input').setInputFiles([scan('dark'), scan('clean')])
  await choose(page, 'Perspective', 'Whole photo, as it is')
  await choose(page, 'Clean-up', 'None')
  const advice = page.locator('.scan-quality')
  const start = button(advice, 'Check scan quality')
  await expect(start).toBeEnabled()
  await expect(advice.locator('.scan-quality-report')).toHaveCount(0)
  await start.press('Enter')
  await done(advice)
  await expect(advice).toContainText('Photo 1 of 2')
  const reports = advice.locator('.scan-quality-report')
  await expect(reports.first()).toContainText('Likely underexposure')
  await expect(reports.last()).toContainText('Likely underexposure')
  await button(advice, 'Zoom comparison').press('Enter')
  const corner = button(advice, 'Bottom right')
  if (hasTouch) await corner.tap()
  else await corner.press('Space')
  await expect(corner).toHaveAttribute('aria-pressed', 'true')
  await expect(advice.locator('canvas')).toHaveCount(2)
  expect(await fits(page)).toBe(true)
  expect(await advice.locator('button:visible').evaluateAll(nodes => nodes.every(node =>
    node.getBoundingClientRect().width >= 44 && node.getBoundingClientRect().height >= 44))).toBe(true)
  await button(advice, 'Straighten with corners').press('Enter')
  const handle = page.getByRole('button', { name: 'Top left corner' })
  await expect(handle).toBeFocused()
  await handle.press('Shift+ArrowRight')
  await expect(reports).toHaveCount(0)
  await expect(advice.locator('canvas')).toHaveCount(0)
  await expect(page.locator('.scan-help')).toContainText('5% across')
  await page.getByRole('slider', { name: 'Brightness' }).fill('85')
  const recheck = button(advice, 'Recheck corrected preview')
  await expect(recheck).toBeEnabled()
  await recheck.press('Enter')
  await done(advice)
  await expect(reports.first()).toContainText('Likely underexposure')
  await expect(reports.last()).not.toContainText('Likely underexposure')
  await page.getByRole('button', { name: 'Reset adjustments' }).click()
  await page.getByRole('button', { name: 'Next photo' }).click()
  await expect(start).toBeEnabled()
  await expect(reports).toHaveCount(0)
  await start.click()
  await done(advice)
  await expect(advice).toContainText('Photo 2 of 2')
  await expect(advice).not.toContainText('underexposure')
  await page.getByRole('button', { name: 'Previous photo' }).click()
  await expect(page.locator('.scan-help')).toContainText('5% across')
  await start.click()
  await done(advice)
  await expect(advice).toContainText('Likely underexposure')
  const pages = (await pdfDoc((await runAndDownload(page)).path)).getPages()
  expect(pages).toHaveLength(2)
  expect(pages[0]!.getWidth()).toBeLessThan(pages[1]!.getWidth())
  expect(pages[1]!.getWidth()).toBe(270)
})

test('Application packet: cancel a read, inspect sampled PDF pages, then compare a corrected photo separately from the rules @mobile', async ({ page }) => {
  const net = watchNetwork(page), csp = await cspViolations(page)
  const logs: string[] = []
  page.on('console', event => { if (event.text().includes(LEAK_MARKER)) logs.push(event.type()) })
  await page.setViewportSize({ width: 320, height: 740 })
  await openTool(page, 'packet')
  await page.locator('.drop input').setInputFiles([scan('dark'), scan('clean'), await certificates()])
  await run(page)
  const cert = article(page, 'Certificates'), advice = cert.locator('.scan-quality')
  const verdict = await cert.locator('h4').textContent()
  await expect(advice.locator('canvas')).toHaveCount(0)
  // Hold one real header read to exercise cancellation regardless of device speed.
  await page.evaluate(() => {
    const read = Blob.prototype.arrayBuffer
    Blob.prototype.arrayBuffer = function () {
      Blob.prototype.arrayBuffer = read
      document.documentElement.dataset.qualityRead = 'pending'
      return new Promise<ArrayBuffer>(resolve => {
        document.addEventListener('finish-quality-read', () => resolve(read.call(this)), { once: true })
      })
    }
  })
  await button(advice, 'Check scan quality').press('Enter')
  await expect(page.locator('html')).toHaveAttribute('data-quality-read', 'pending')
  await button(advice, 'Cancel scan check').press('Space')
  await page.evaluate(() => document.dispatchEvent(new Event('finish-quality-read')))
  await expect(advice).toContainText('Scan check cancelled.')
  await expect(button(advice, 'Check scan quality')).toBeFocused()
  await button(advice, 'Check scan quality').click()
  await done(advice)
  await expect(advice).toContainText('Page 1 of 5')
  await expect(advice).toContainText('outside this sample are skipped')
  await expect(advice).toContainText('Likely underexposure')
  await expect(button(advice, 'Page 2')).toHaveCount(0)
  await button(advice, 'Page 3').click()
  await done(advice)
  await expect(advice).toContainText('Left edge')
  await expect(advice).not.toContainText('underexposure')
  await button(advice, 'Zoom comparison').click()
  await expect(advice.getByRole('img', { name: 'Zoomed detail' })).toBeVisible()
  expect(await fits(page)).toBe(true)
  await button(advice, 'Page 5').click()
  await done(advice)
  await expect(advice).toContainText('Uncertain.')
  await expect(advice).not.toContainText('Left edge')
  expect(await cert.locator('h4').textContent()).toBe(verdict)
  const photo = article(page, 'Photograph'), photoCheck = photo.locator('.scan-quality')
  await button(photoCheck, 'Check scan quality').click()
  await done(photoCheck)
  await expect(advice.locator('canvas')).toHaveCount(0)
  await expect(photoCheck).toContainText('Likely underexposure')
  await button(photo, 'Make JPEG and recheck').click()
  await expect(photo).toContainText('Rechecked copy')
  await expect(photoCheck.locator('canvas')).toHaveCount(0)
  await button(photoCheck, 'Check scan quality').click()
  await done(photoCheck)
  await expect(photoCheck.locator('figcaption')).toHaveText(['Original', 'Corrected copy'])
  const zip = readZip((await downloadResults(page)).path)
  expect(Buffer.from(zip['packet-checklist.txt']!).toString()).not.toMatch(/underexposure|Scan quality|Uncertain/)
  for (const req of net.requests) {
    expect(new URL(req.url).origin).toBe(new URL(page.url()).origin)
    expect(['GET', 'HEAD']).toContain(req.method)
    expect(req.postData).toBeNull()
    expect(req.url).not.toContain('/ocr/')
    expect(JSON.stringify(req)).not.toContain(LEAK_MARKER)
  }
  expect(logs).toEqual([])
  expect([...net.pageUrls, page.url()].join(' ')).not.toContain(LEAK_MARKER)
  await expectInjectionBlocked(net)
  expect(await csp.violations()).toEqual([])
  expect(csp.consoleProblems).toEqual([])
  expect(csp.pageErrors).toEqual([])
  expect(await page.evaluate(async () => [
    ...Object.keys(localStorage).filter(k => k !== 'theme'), ...Object.keys(sessionStorage),
    ...await caches.keys(), ...(indexedDB.databases ? await indexedDB.databases() : []),
  ])).toEqual([])
})

test('Exam kit: compare the measured JPEG with its original and switch interface language without losing the review', async ({ page }) => {
  await openTool(page, 'exam-pack')
  await page.locator('.drop input').setInputFiles([scan('dark'), scan('clean')])
  await run(page)
  const photo = article(page, 'Photo').locator('.scan-quality')
  await button(photo, 'Check scan quality').click()
  await done(photo)
  await expect(photo.locator('figcaption')).toHaveText(['Original', 'Corrected copy'])
  await expect(photo.locator('canvas').first()).toHaveAttribute('width', '360')
  await expect(photo.locator('canvas').last()).toHaveAttribute('width', '413')
  await page.locator('.language-menu summary').click()
  await page.locator('.language-menu button[lang=gu]').click()
  await button(photo, 'મોટું કરીને સરખાવો').click()
  await expect(photo.locator('canvas')).toHaveCount(2)
  await page.locator('.language-menu summary').click()
  await page.locator('.language-menu button[lang=hi]').click()
  await button(photo, 'स्कैन की जाँच बंद करें').click()
  await expect(button(photo, 'स्कैन की गुणवत्ता जाँचें')).toBeFocused()
  await expect(photo.locator('canvas')).toHaveCount(0)
})
