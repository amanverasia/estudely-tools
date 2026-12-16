import { readFileSync } from 'node:fs'
import { expect, type Page, test } from '@playwright/test'
import { cspViolations, expectInjectionBlocked, fx, LEAK_MARKER, pngSize, watchNetwork } from './helpers'

const picker = (page: Page) => page.locator('.drop input[type=file]')
const selection = (page: Page) => page.locator('.drop-selection')
const triggers = (page: Page) => selection(page).getByRole('button', { name: /^Preview/ })
const preview = (page: Page) => page.getByRole('dialog', { name: 'File preview' })
const next = (page: Page) => preview(page).getByRole('button', { name: 'Next file' })

test('check two dropped namesakes at 320 px, return to the batch and open just the second original @mobile', async ({ page, hasTouch, baseURL }) => {
  const net = watchNetwork(page), csp = await cspViolations(page)
  const logs: string[] = []
  page.on('console', m => logs.push(m.text()))
  await page.setViewportSize({ width: 320, height: 740 })
  await page.goto('/#/')
  await expect(picker(page)).toBeAttached()
  const name = `${LEAK_MARKER}-${'long'.repeat(20)}.txt`
  const value = `<img src="/${LEAK_MARKER}">` + 'b'.repeat(4100)
  await page.evaluate(({ name, value }) => {
    const original = Blob.prototype.arrayBuffer
    let reads = 0
    document.documentElement.dataset.reads = '0'
    Blob.prototype.arrayBuffer = function () {
      document.documentElement.dataset.reads = String(++reads)
      return original.call(this)
    }
    const transfer = new DataTransfer()
    for (const contents of ['First original', value])
      transfer.items.add(new File([contents], name, { type: 'text/plain' }))
    document.querySelector('h1')!.dispatchEvent(new DragEvent('drop', { dataTransfer: transfer, bubbles: true, cancelable: true }))
  }, { name, value })
  const summary = selection(page).locator('summary')
  if (hasTouch) await summary.tap()
  else await summary.press('Enter')
  const first = triggers(page).first(), second = triggers(page).last()
  await expect(triggers(page)).toHaveCount(2)
  await expect(first).toHaveAccessibleName(/File 1 of 2/)
  await expect(second).toHaveAccessibleName(/File 2 of 2/)
  await expect(page.locator('html')).toHaveAttribute('data-reads', '0')
  if (hasTouch) await first.tap()
  else await first.press('Space')
  const dialog = preview(page), close = dialog.getByRole('button', { name: 'Close' })
  await expect(close).toBeFocused()
  await expect(dialog.locator('pre')).toHaveText('First original')
  await expect(page.locator('html')).toHaveAttribute('data-reads', '1')
  if (hasTouch) await next(page).tap()
  else await next(page).press('Enter')
  await expect(dialog.locator('pre')).toHaveText(value.slice(0, 4096))
  await expect(dialog).toContainText('First 4 KiB only.')
  await expect(dialog).toContainText(`text/plain · ${value.length} bytes`)
  await expect(dialog.locator('img, iframe, object')).toHaveCount(0)
  for (const theme of ['light', 'dark']) {
    await page.evaluate(theme => { document.documentElement.dataset.theme = theme }, theme)
    expect(await dialog.evaluate(el => el.scrollWidth <= el.clientWidth && document.documentElement.scrollWidth <= innerWidth &&
      [...el.querySelectorAll('button, a')].every(control => {
        const { width, height } = control.getBoundingClientRect()
        return width >= 44 && height >= 44
      }))).toBe(true)
  }
  if (hasTouch) await close.tap()
  else await page.keyboard.press('Escape')
  await expect(first).toBeFocused()
  await expect(selection(page).locator('li bdi')).toHaveText([name, name])
  await expect(page.locator('.home-preview pre, .workspace-bar:visible')).toHaveCount(0)
  if (hasTouch) await second.tap()
  else await second.press('Enter')
  const action = dialog.getByRole('region', { name: 'This file only' }).getByRole('link', { name: 'Word counter' })
  if (hasTouch) await action.tap()
  else await action.press('Enter')
  await expect(page).toHaveURL(/#\/word-count$/)
  await expect(page.getByLabel('Input text', { exact: true })).toHaveValue(value)
  for (const request of net.requests) {
    expect(new URL(request.url).origin).toBe(new URL(baseURL!).origin)
    expect(['GET', 'HEAD']).toContain(request.method)
    expect(request.postData).toBeNull()
  }
  expect(JSON.stringify([net.requests, net.pageUrls, page.url(), logs])).not.toContain(LEAK_MARKER)
  expect(net.requests.some(r => /pdf\.worker|\/ocr\//.test(r.url))).toBe(false)
  await expectInjectionBlocked(net)
  expect(await csp.violations()).toEqual([])
  expect(csp.consoleProblems).toEqual([])
  expect(csp.pageErrors).toEqual([])
  expect(await page.evaluate(async () => [
    ...Object.keys(localStorage).filter(k => k !== 'theme'), ...Object.keys(sessionStorage),
    ...await caches.keys(), ...(typeof indexedDB.databases === 'function' ? await indexedDB.databases() : []),
  ])).toEqual([])
})

test('inspect the image and first PDF page, then send only the two matching originals to Merge in list order @mobile', async ({ page }) => {
  const net = watchNetwork(page)
  const logs: string[] = []
  page.on('console', m => logs.push(m.text()))
  await page.goto('/#/pdf')
  const image = readFileSync(fx('landscape.png'))
  const { w, h } = pngSize(image)
  const pdf = (source: string) => ({ name: 'same.pdf', mimeType: 'application/pdf', buffer: readFileSync(fx(source)) })
  await picker(page).setInputFiles([pdf('two-pages.pdf'), { name: 'image.png', mimeType: 'image/png', buffer: image }, pdf(`${LEAK_MARKER}.pdf`)])
  await selection(page).locator('summary').click()
  await triggers(page).nth(1).click()
  const dialog = preview(page)
  await expect(dialog).toContainText(`${w} × ${h} px`)
  await expect(dialog).toContainText(`image/png · ${image.length} bytes`)
  const thumbnail = await dialog.locator('canvas').elementHandle()
  await next(page).click()
  await expect(dialog).toContainText('Page 1 of 3')
  await expect(dialog).toContainText('595 × 842 pt')
  await expect(dialog.locator('canvas')).toHaveCount(1)
  expect(await thumbnail.evaluate(node => [(node as HTMLCanvasElement).width, (node as HTMLCanvasElement).height])).toEqual([0, 0])
  expect(await dialog.locator('canvas').evaluate((node: HTMLCanvasElement) => Math.max(node.width, node.height))).toBe(640)
  await dialog.getByRole('region', { name: 'Matching PDFs (2)' }).getByRole('link', { name: 'Merge PDFs' }).click()
  await expect(page).toHaveURL(/#\/merge$/)
  await expect(page.locator('.files .name')).toHaveText(['same.pdf', 'same.pdf'])
  await expect(page.locator('.files .meta')).toHaveText([/2 pages/, /3 pages/])
  await expect(page.locator('.home-preview')).toHaveCount(0)
  expect(JSON.stringify([net.requests, net.pageUrls, page.url(), logs])).not.toContain(LEAK_MARKER)
  expect(net.requests.some(r => r.url.includes('/ocr/'))).toBe(false)
})

test('switch during a slow real PDF render and open only the protected original without requesting a password on Home', async ({ page }) => {
  const csp = await cspViolations(page)
  let release!: () => void
  const hold = new Promise<void>(resolve => { release = resolve })
  const path = '**/pdfjs/cmaps/**'
  await page.route(path, async route => { await hold; await route.continue() }, { times: 1 })
  await page.goto('/#/')
  await picker(page).setInputFiles(['cmap-needed.pdf', 'encrypted.pdf', 'owner-only.pdf'].map(fx))
  await selection(page).locator('summary').press('Enter')
  const dialog = preview(page)
  try {
    const requested = page.waitForRequest(path)
    await triggers(page).first().press('Enter')
    await requested
    await expect(dialog.getByRole('status')).toHaveText('Preparing preview…')
    await next(page).press('Enter')
    await expect(dialog).toContainText('encrypted.pdf')
  } finally { release() }
  await expect(dialog.getByRole('status')).toContainText('Protected PDF')
  await expect(dialog.locator('canvas, input')).toHaveCount(0)
  await next(page).press('Enter')
  await expect(dialog).toContainText('owner-only.pdf')
  await expect(dialog.getByRole('status')).toContainText('Protected PDF')
  await expect(dialog.locator('canvas, input, a[href="#/merge"]')).toHaveCount(0)
  await dialog.getByRole('link', { name: 'Remove password' }).press('Enter')
  await expect(page).toHaveURL(/#\/unlock$/)
  await expect(page.locator('.files .name')).toHaveText(['owner-only.pdf'])
  expect(csp.pageErrors).toEqual([])
})

test('a pasted JSON file stays literal under the Gujarati interface', async ({ page }) => {
  await page.goto('/#/')
  await page.locator('.language-menu summary').click()
  await page.locator('.language-menu button[lang="gu"]').click()
  await page.evaluate(() => {
    const clip = new DataTransfer()
    clip.items.add(new File(['"Run"'], 'clipboard.json', { type: 'application/json' }))
    const event = new Event('paste', { bubbles: true, cancelable: true })
    Object.defineProperty(event, 'clipboardData', { value: clip })
    document.body.dispatchEvent(event)
  })
  await selection(page).getByRole('button', { name: 'પૂર્વદર્શન' }).press('Enter')
  const dialog = page.getByRole('dialog', { name: 'ફાઇલનું પૂર્વદર્શન' })
  await expect(dialog.locator('pre')).toHaveText('"Run"')
  await expect(dialog).toContainText('application/json')
  await expect(dialog.locator('a[href="#/json-workbench"]')).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(selection(page).getByRole('button', { name: 'પૂર્વદર્શન' })).toBeFocused()
})

test('a cold text-only offline copy explains the missing PDF renderer and still previews the next file', async ({ page, context }) => {
  await page.goto('/#/offline')
  await expect(page.locator('.offline-total')).toContainText('To download')
  await page.getByRole('button', { name: 'Clear selection' }).click()
  await page.locator('.offline-picker input[data-part="text"]').check()
  await page.getByRole('button', { name: 'Make available offline' }).click()
  await expect(page.locator('p.offline-status')).toContainText('Available offline.', { timeout: 60_000 })
  expect(await page.evaluate(async () => {
    const cache = await caches.open((await caches.keys())[0]!)
    return (await cache.keys()).some(request => /\/assets\/(?:home-preview-pdf-|pdf\.worker)/.test(request.url))
  })).toBe(false)
  await page.close()
  await context.setOffline(true)
  const cold = await context.newPage()
  expect((await cold.goto('/#/'))?.fromServiceWorker()).toBe(true)
  await picker(cold).setInputFiles([
    { name: 'notes.txt', mimeType: 'text/plain', buffer: Buffer.from('Offline text') },
    { name: 'paper.pdf', mimeType: 'application/pdf', buffer: readFileSync(fx('three-pages.pdf')) },
    { name: 'more.txt', mimeType: 'text/plain', buffer: Buffer.from('More offline text') },
  ])
  await selection(cold).locator('summary').click()
  await triggers(cold).first().click()
  const dialog = preview(cold)
  await expect(dialog.locator('pre')).toHaveText('Offline text')
  // Firefox can still fetch unsaved modules via the service worker under
  // setOffline(). Block the renderer after the saved preview UI has loaded.
  const renderer = '**/assets/home-preview-pdf-*.js'
  await cold.route(renderer, route => route.abort('internetdisconnected'))
  await next(cold).click()
  await expect(dialog.getByRole('status')).toContainText('Reconnect and save PDF tools for offline use.')
  await cold.unroute(renderer)
  await next(cold).click()
  await expect(dialog.locator('pre')).toHaveText('More offline text')
  await dialog.getByRole('link', { name: 'Word counter' }).click()
  await expect(cold.getByLabel('Input text', { exact: true })).toHaveValue('More offline text')
  await context.setOffline(false)
})
