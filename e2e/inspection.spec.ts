import { readFileSync } from 'node:fs'
import { createCanvas } from '@napi-rs/canvas'
import { expect, test, type Page } from '@playwright/test'
import { gpsJpeg } from '../src/lib/inspection.fixture'
import { cspViolations, expectInjectionBlocked, fx, LEAK_MARKER, tabKey, watchNetwork } from './helpers'

const picker = (page: Page) => page.locator('.drop input[type=file]')
const panel = (page: Page) => page.getByRole('region', { name: 'File inspection' })
const inspect = (page: Page) => page.getByRole('button', { name: 'Inspect my files' })
const finished = (page: Page) => expect(panel(page).getByRole('status')).toContainText('Inspection complete')

test('dropping a file waits for explicit inspection, which can be cancelled and restarted from the keyboard', async ({ page }) => {
  await page.goto('/#/')
  await expect(picker(page)).toBeAttached()
  await expect(inspect(page)).toHaveCount(0)
  await page.evaluate(() => {
    // Hold the first read until after cancellation so even very fast browsers
    // exercise the running state and the disposal of a late reply.
    const read = Blob.prototype.arrayBuffer
    let count = 0
    document.documentElement.dataset.reads = '0'
    Blob.prototype.arrayBuffer = function () {
      document.documentElement.dataset.reads = String(++count)
      if (count !== 1) return read.call(this)
      return new Promise<ArrayBuffer>(resolve => {
        document.addEventListener('release-read', () => resolve(read.call(this)), { once: true })
      })
    }
    const dataTransfer = new DataTransfer()
    dataTransfer.items.add(new File(['PK\x03\x04synthetic'], 'wrong.pdf', { type: 'application/pdf' }))
    document.querySelector('h1')!.dispatchEvent(new DragEvent('drop', { dataTransfer, bubbles: true, cancelable: true }))
  })
  await expect(inspect(page)).toBeVisible()
  await expect(page.locator('html')).toHaveAttribute('data-reads', '0')
  await inspect(page).press('Enter')
  await expect(page.locator('html')).toHaveAttribute('data-reads', '1')
  await expect(panel(page).getByRole('progressbar')).toBeVisible()
  await expect(panel(page).getByRole('status')).toContainText('file 1 of 1')
  await panel(page).getByRole('button', { name: 'Cancel inspection' }).press('Space')
  await expect(inspect(page)).toBeFocused()
  await expect(panel(page)).toContainText('Inspection cancelled')
  await page.evaluate(() => document.dispatchEvent(new Event('release-read')))
  await expect(panel(page).getByRole('link')).toHaveCount(0)
  await inspect(page).press('Enter')
  await finished(page)
  await expect(panel(page)).toContainText('ZIP header · PDF extension')
  await expect(panel(page).getByRole('link', { name: 'Identify file type' })).toBeVisible()
  await page.locator('.prompt-drop').getByRole('button', { name: 'Clear' }).click()
  await expect(panel(page)).toHaveCount(0)
  await expect(picker(page)).toBeFocused()
})

test('duplicate inspection on a narrow screen passes the matching files in selection order @mobile', async ({ page, hasTouch, browserName }) => {
  await page.setViewportSize({ width: 320, height: 720 })
  await page.goto('/#/files')
  const name = `${'long'.repeat(32)}.txt`
  const text = (name: string, value: string) => ({ name, mimeType: 'text/plain', buffer: Buffer.from(value) })
  await picker(page).setInputFiles([text(name, 'same'), text('unique.txt', 'else'), text('copy.txt', 'same')])
  if (hasTouch) await inspect(page).tap()
  else await inspect(page).press('Enter')
  await finished(page)
  const region = panel(page)
  await expect(region).toContainText('High confidence')
  await expect(region).toContainText('SHA-256')
  await expect(region.locator('bdi')).toHaveText([name, 'copy.txt'])
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true)
  expect(await region.locator('button,a').evaluateAll(nodes => nodes.every(node =>
    node.getBoundingClientRect().height >= 44 && node.getBoundingClientRect().width >= 44))).toBe(true)
  const link = region.getByRole('link', { name: 'Find duplicate files' })
  if (hasTouch) await link.tap()
  else {
    await expect(inspect(page)).toBeFocused()
    await page.keyboard.press(tabKey(browserName))
    await expect(link).toBeFocused()
    await page.keyboard.press('Enter')
  }
  await expect(page).toHaveURL(/#\/duplicate-files$/)
  await expect(page.locator('.files .name')).toHaveText([name, 'copy.txt'])
})

test('GPS, large images and mismatched types have distinct actions; only the GPS original goes to Remove metadata', async ({ page }) => {
  await page.goto('/#/')
  const jpeg = createCanvas(20, 10).toBuffer('image/jpeg')
  await picker(page).setInputFiles([
    { name: 'untagged.jpg', mimeType: 'image/jpeg', buffer: jpeg },
    { name: 'wide.png', mimeType: 'image/png', buffer: createCanvas(5000, 8).toBuffer('image/png') },
    { name: 'tagged.jpg', mimeType: 'image/jpeg', buffer: gpsJpeg(jpeg) },
    { name: 'wrong.pdf', mimeType: 'application/pdf', buffer: readFileSync(fx('landscape.png')) },
  ])
  await inspect(page).click()
  await finished(page)
  await expect(panel(page)).toContainText('5000 × 8 px')
  await expect(panel(page)).toContainText('PNG header · PDF extension')
  await expect(panel(page)).toContainText('EXIF latitude and longitude')
  await expect(panel(page)).not.toContainText('untagged.jpg')
  await expect(panel(page)).not.toContainText(/23\.5|72\.75/)
  await expect(panel(page).getByRole('link', { name: 'Resize image' })).toBeVisible()
  await panel(page).getByRole('link', { name: 'Remove metadata' }).click()
  await expect(page).toHaveURL(/#\/strip-exif$/)
  await expect(page.locator('.files .name')).toHaveText('tagged.jpg')
})

test('PDF inspection distinguishes text, scans, unreadable and protected inputs without leaking data', async ({ page, baseURL }) => {
  const net = watchNetwork(page), csp = await cspViolations(page)
  const messages: string[] = []
  page.on('console', message => messages.push(message.text()))
  await page.goto('/#/')
  const scan = `${LEAK_MARKER}-scan.pdf`
  await picker(page).setInputFiles(['texty.pdf', 'encrypted.pdf', scan, 'not-a-pdf.pdf', 'photos.pdf', 'owner-only.pdf'].map(fx))
  await inspect(page).click()
  await finished(page)
  const region = panel(page)
  await expect(region).toContainText('Likely scan-only PDF')
  await expect(region).toContainText('Medium confidence')
  await expect(region).toContainText('2 of 2 pages checked')
  await expect(region).toContainText('File 4: Could not recognise')
  await expect(region).toContainText('Protected PDF')
  await expect(region.getByRole('link', { name: 'Remove password' })).toBeVisible()
  await expect(region.locator('#inspection-protected-files bdi')).toHaveText(['encrypted.pdf', 'owner-only.pdf'])
  await expect(region.locator('#inspection-scan-files bdi')).toHaveText([scan])
  await region.getByRole('link', { name: 'Make searchable' }).click()
  await expect(page).toHaveURL(/#\/ocr$/)
  await expect(page.locator('.files .name')).toHaveText(scan)
  for (const request of net.requests) {
    expect(new URL(request.url).origin).toBe(new URL(baseURL!).origin)
    expect(['GET', 'HEAD']).toContain(request.method)
    expect(request.postData).toBeNull()
    expect(JSON.stringify(request)).not.toContain(LEAK_MARKER)
  }
  expect([...net.pageUrls, ...messages, page.url()].join('\n')).not.toContain(LEAK_MARKER)
  await expectInjectionBlocked(net)
  expect(await csp.violations()).toEqual([])
  expect(csp.consoleProblems).toEqual([])
  expect(csp.pageErrors).toEqual([])
  expect(await page.evaluate(async () => [
    ...Object.keys(localStorage).filter(k => k !== 'theme'), ...Object.keys(sessionStorage),
    ...await caches.keys(), ...(typeof indexedDB.databases === 'function' ? await indexedDB.databases() : []),
  ])).toEqual([])
})
