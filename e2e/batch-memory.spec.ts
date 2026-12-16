import { createCanvas } from '@napi-rs/canvas'
import { expect, test, type Page } from '@playwright/test'
import { choose, cspViolations, downloadResults, fx, LEAK_MARKER, openTool, pngSize, readZip,
  run, runAndDownload, runButton, selectFiles, status, watchNetwork } from './helpers'
import { sampleMemory } from './mem'

const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true })

// Hold one real browser encoder callback so even a very fast machine exercises
// Clear while the cancelled operation still owns native work.
async function cancelAndClear(page: Page) {
  await page.evaluate(() => {
    const proto = HTMLCanvasElement.prototype
    const encode = proto.toBlob
    proto.toBlob = function (callback, type, quality) {
      proto.toBlob = encode
      encode.call(this, blob => {
        window.addEventListener('finish-test-encode', () => callback(blob), { once: true })
        document.body.dataset.encoded = 'yes'
      }, type, quality)
    }
  })
  await runButton(page).click()
  await expect(page.locator('body')).toHaveAttribute('data-encoded', 'yes')
  await expect(page.locator('.run-row .run-progress')).toHaveText(/Preparing image|Reading page/)
  await button(page, 'Cancel').click()
  await expect(status(page)).toHaveText('Cancelled.')
  await button(page, 'Clear').click()
  await expect(status(page)).toContainText('Cleared.')
  await page.evaluate(() => { window.dispatchEvent(new Event('finish-test-encode')) })
  await expect(page.locator('.files li, .results, img[src^="blob:"], a[href^="blob:"]')).toHaveCount(0)
}

// Delay a real CRC read. Resolving it explicitly lets the test check that
// abandoned reads cannot cause an automatic save on the next page.
async function holdZipRead(page: Page, nth = 1) {
  await page.evaluate(n => {
    const read = Blob.prototype.arrayBuffer
    Blob.prototype.arrayBuffer = async function () {
      if (--n) return read.call(this)
      Blob.prototype.arrayBuffer = read
      const bytes = await read.call(this)
      document.body.dataset.readReady = 'yes'
      await new Promise(resolve => window.addEventListener('finish-test-read', resolve, { once: true }))
      return bytes
    }
  }, nth)
  const zip = button(page, 'Download all (.zip)')
  await zip.click()
  await expect(page.locator('body')).toHaveAttribute('data-read-ready', 'yes')
  await expect(page.getByRole('progressbar', { name: 'ZIP progress' })).toBeVisible()
  return zip
}

test('bulk photos: cancel, clear, save groups without renumbering and cancel a ZIP at 320px @mobile', async ({ page }) => {
  const net = watchNetwork(page)
  const csp = await cspViolations(page)
  await page.setViewportSize({ width: 320, height: 720 })
  await page.emulateMedia({ colorScheme: 'dark' })
  await openTool(page, 'bulk-images')
  const files = [fx('landscape-orient1.jpg'), fx('landscape-orient6.jpg'), fx(`${LEAK_MARKER}.png`)]
  await selectFiles(page, files)
  await expect(page.locator('.preview-holder img')).toBeVisible()
  await cancelAndClear(page)
  await selectFiles(page, files)
  await choose(page, 'Save as', 'PNG')
  await page.getByLabel('Longest side (px)').fill('20')
  await page.getByLabel('Sequential name prefix').fill('kept')
  await page.getByLabel('Work in smaller groups').check()
  await page.getByLabel('Last photo').fill('2')
  await run(page)
  await expect(page.locator('.preview-holder img')).toHaveCount(0)
  const links = page.locator('.results a.download')
  await expect(links).toHaveText(['kept-001.png', 'kept-002.png'])
  const zip = await holdZipRead(page)
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
  await button(page, 'Cancel ZIP').press('Enter')
  await expect(zip).toBeFocused()
  await expect(page.locator('.results')).toContainText('ZIP cancelled')
  await page.evaluate(() => { window.dispatchEvent(new Event('finish-test-read')) })
  const entries = readZip((await downloadResults(page)).path)
  expect(Object.keys(entries)).toEqual(['kept-001.png', 'kept-002.png'])
  expect(pngSize(entries['kept-001.png']!).w).toBe(20)
  expect(pngSize(entries['kept-002.png']!).h).toBe(20)
  await button(page, 'Next group').click()
  await expect(page.getByLabel('First photo')).toHaveValue('3')
  expect((await runAndDownload(page)).name).toBe('kept-003.png')
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
  expect(JSON.stringify([net.requests, net.pageUrls])).not.toContain(LEAK_MARKER)
  net.stop()
  expect(await csp.violations()).toEqual([])
  expect(csp.pageErrors).toEqual([])
})

test('PDF to images: cancel, clear, keyboard preview, ordered page selection and ZIP @mobile', async ({ page }) => {
  await page.emulateMedia({ colorScheme: 'light' })
  await openTool(page, 'pdf-to-images')
  const files = [fx('big-100p.pdf')]
  await selectFiles(page, files)
  await expect(page.locator('.page-grid')).toHaveCount(0)
  await cancelAndClear(page)
  await selectFiles(page, files)
  const show = button(page, 'Show page previews')
  await show.press('Enter')
  const grid = page.getByRole('listbox', { name: 'Page thumbnails' })
  await grid.getByRole('option').first().press('End')
  await expect(grid.getByRole('option').last()).toBeFocused()
  await expect(grid.locator('li').last().locator('img')).toBeVisible()
  expect(await grid.locator('img').count()).toBeLessThanOrEqual(24)
  await page.getByRole('textbox', { name: 'Pages', exact: true }).fill('100, 2, 1')
  await choose(page, 'Resolution', 'Screen (72 dpi)')
  const entries = readZip((await runAndDownload(page)).path)
  expect(Object.keys(entries)).toEqual(['big-100p-page-100.png', 'big-100p-page-002.png', 'big-100p-page-001.png'])
  for (const bytes of Object.values(entries)) expect(pngSize(bytes)).toEqual({ w: 595, h: 842 })
  await expect(grid).toHaveCount(0)
  await expect(show).toBeVisible()
  await show.click()
  await expect(grid.locator('[aria-selected=true]')).toHaveCount(3)
  page.once('dialog', d => void d.accept())
  await button(page, 'Clear').click()
  await expect(page.locator('.page-grid, .results, a[href^="blob:"]')).toHaveCount(0)
})

test('leaving while a ZIP is being prepared discards the archive and revokes result links', async ({ page }) => {
  await openTool(page, 'pdf-to-images')
  await selectFiles(page, [fx('two-pages.pdf')])
  await choose(page, 'Resolution', 'Screen (72 dpi)')
  await run(page)
  // Observe only URL lifetimes, never file contents.
  await page.evaluate(() => {
    const pending = new Set([...document.querySelectorAll<HTMLAnchorElement>('.results a.download')].map(a => a.href))
    const revoke = URL.revokeObjectURL
    URL.revokeObjectURL = url => {
      pending.delete(url)
      document.body.dataset.remaining = String(pending.size)
      revoke(url)
    }
    const create = URL.createObjectURL
    URL.createObjectURL = blob => {
      if (blob instanceof Blob && blob.type === 'application/zip') document.body.dataset.savedZip = 'yes'
      return create(blob)
    }
  })
  await holdZipRead(page, 2) // the last slice: no more I/O before the save
  page.once('dialog', d => void d.accept())
  await page.locator('a.breadcrumb').click()
  await expect(page).toHaveURL(/#\/pdf$/)
  await expect(page.locator('body')).toHaveAttribute('data-remaining', '0')
  await page.evaluate(() => { window.dispatchEvent(new Event('finish-test-read')) })
  await expect(page.locator('.results, [data-saved-zip]')).toHaveCount(0)
})

function largePhotos() {
  const c = createCanvas(4096, 3072)
  const g = c.getContext('2d')
  for (let y = 0; y < c.height; y += 16) for (let x = 0; x < c.width; x += 16) {
    g.fillStyle = `rgb(${(x * 7 + y) % 255},${(x + y * 11) % 255},${(x * y) % 251})`
    g.fillRect(x, y, 16, 16)
  }
  const buffer = c.toBuffer('image/jpeg', 90)
  return Array.from({ length: 8 }, (_, i) => ({ name: `synthetic-${i}.jpg`, mimeType: 'image/jpeg', buffer }))
}

// Repeat on the same local build host, project and engine to compare elapsed
// times. The browser/device fields describe Playwright, not physical phones.
for (const workload of ['photos', '150 dpi', '300 dpi'] as const) {
  test(`@stress @mobile batch memory: ${workload} through ZIP`, async ({ page, browser }, info) => {
    test.setTimeout(15 * 60_000)
    const bulk = workload === 'photos'
    const photos = bulk ? largePhotos() : []
    await openTool(page, bulk ? 'bulk-images' : 'pdf-to-images')
    const mem = sampleMemory()
    const start = Date.now()
    let completed = false
    try {
      if (bulk) {
        await choose(page, 'Save as', 'JPEG')
        await page.locator('.drop input[type=file]').setInputFiles(photos)
      } else {
        await selectFiles(page, [fx('big-100p.pdf')])
        await choose(page, 'Resolution', workload === '150 dpi' ? 'Standard (150 dpi)' : 'Print (300 dpi)')
      }
      const file = await runAndDownload(page, { timeout: 12 * 60_000 })
      const entries = Object.entries(readZip(file.path))
      expect(entries).toHaveLength(bulk ? 8 : 100)
      expect(entries.every(([, bytes]) => bytes.length > 0)).toBe(true)
      completed = true
    } finally {
      console.log('STRESS', JSON.stringify({
        op: `batch to ZIP: ${workload}`, project: info.project.name, browser: browser.version(),
        completed, ms: Date.now() - start, peakMiB: mem.stop() || 'unmeasured',
      }))
    }
  })
}
