import { Canvas, loadImage } from '@napi-rs/canvas'
import { expect, type Page, test } from '@playwright/test'
import { cspViolations, downloadResults, expectInjectionBlocked, LEAK_MARKER, openTool, run, runButton, status, watchNetwork } from './helpers'

const model = '/models/matte.json'
const consent = (page: Page) => page.getByRole('checkbox', { name: /Load the colour model/ })

// A black ring with a known half-tone boundary and a white interior.
async function selectPicture(page: Page) {
  const picture = new Canvas(360, 216)
  const g = picture.getContext('2d')
  g.fillStyle = '#fff'; g.fillRect(0, 0, 360, 216)
  g.fillStyle = '#808080'; g.fillRect(40, 20, 280, 176)
  g.fillStyle = '#000'; g.fillRect(41, 21, 278, 174)
  g.fillStyle = '#fff'; g.fillRect(140, 88, 80, 40)
  await page.locator('.drop input').setInputFiles({
    name: `${LEAK_MARKER}.png`, mimeType: 'image/png', buffer: picture.toBuffer('image/png'),
  })
}

async function checkDownload(page: Page, inside: number) {
  const file = await downloadResults(page)
  expect(file.name).toBe(`${LEAK_MARKER}-cutout.png`)
  const png = await loadImage(file.path)
  expect([png.width, png.height]).toEqual([360, 216])
  const g = new Canvas(360, 216).getContext('2d')
  g.drawImage(png, 0, 0)
  const alpha = (x: number) => g.getImageData(x, 108, 1, 1).data[3]!
  expect(alpha(3)).toBe(0)
  expect(alpha(40)).toBeGreaterThan(115)
  expect(alpha(40)).toBeLessThan(140)
  expect(alpha(60)).toBe(255)
  expect(alpha(180)).toBe(inside)
}

test('background: opt in, inspect the exported alpha and refine offline by keyboard at 320 px @mobile', async ({ page, context }) => {
  const net = watchNetwork(page), csp = await cspViolations(page)
  await page.setViewportSize({ width: 320, height: 700 })
  await openTool(page, 'background')
  const origin = new URL(page.url()).origin
  const models = () => net.requests.filter(r => new URL(r.url).pathname === model)
  await selectPicture(page)
  await expect(runButton(page)).toBeDisabled()
  await expect(consent(page)).toHaveAccessibleName(/about 2 KB/)
  await consent(page).press('Space')
  await expect(runButton(page)).toBeEnabled()
  expect(models()).toHaveLength(0)
  await consent(page).press('Control+Enter')
  await expect(page.getByRole('heading', { name: 'Ready', exact: true })).toBeFocused()
  expect(models().map(r => r.url)).toEqual([origin + model])

  await page.getByRole('radio', { name: 'Alpha mask' }).press('Space')
  const preview = page.locator('.results figure.preview')
  await expect(preview.locator('img')).not.toHaveCSS('filter', 'none')
  await page.getByRole('radio', { name: 'Actual size' }).press('Space')
  await expect(preview).toHaveAttribute('tabindex', '0')
  expect(await preview.evaluate(el => el.scrollWidth > el.clientWidth)).toBe(true)
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
  await checkDownload(page, 255)

  await context.setOffline(true)
  await page.getByRole('button', { name: 'Refine cutout' }).press('Enter')
  await expect(page.getByLabel('Background tolerance')).toBeFocused()
  const enclosed = page.getByRole('checkbox', { name: /Also remove matching/ })
  await enclosed.press('Space')
  await expect(page.locator('.results')).toHaveCount(0)
  await enclosed.press('Control+Enter')
  await expect(status(page)).toHaveAttribute('data-state', 'done')
  await checkDownload(page, 0)
  await context.setOffline(false)
  expect(models()).toHaveLength(1)
  page.once('dialog', dialog => void dialog.accept())
  await page.getByRole('button', { name: 'Clear', exact: true }).click()
  await expect(consent(page)).not.toBeChecked()
  await expect(page.locator('.results')).toHaveCount(0)
  for (const request of net.requests) {
    expect(new URL(request.url).origin).toBe(origin)
    expect(['GET', 'HEAD']).toContain(request.method)
    expect(request.postData).toBeNull()
  }
  expect(JSON.stringify([net.requests, net.pageUrls, page.url()])).not.toContain(LEAK_MARKER)
  expect(await page.evaluate(async () => [
    ...Object.keys(localStorage).filter(k => k !== 'theme'), ...Object.keys(sessionStorage),
    ...await caches.keys(), ...await navigator.serviceWorker.getRegistrations(),
    ...(typeof indexedDB.databases === 'function' ? await indexedDB.databases() : []),
  ])).toEqual([])
  await expectInjectionBlocked(net)
  expect(await csp.violations()).toEqual([])
  expect(csp.consoleProblems).toEqual([])
  expect(csp.pageErrors).toEqual([])
})

test('background: missing offline model, cancel a pending load, retry with the same selection', async ({ page, context }) => {
  await openTool(page, 'background')
  await selectPicture(page)
  await consent(page).check()
  await context.setOffline(true)
  await run(page)
  await expect(status(page)).toContainText('Reconnect')
  await expect(page.locator('a.download')).toHaveCount(0)
  await context.setOffline(false)

  let release!: () => void
  const hold = new Promise<void>(resolve => { release = resolve })
  await page.route(`**${model}`, async route => { await hold; await route.abort() }, { times: 1 })
  try {
    const requested = page.waitForRequest(`**${model}`)
    await runButton(page).click()
    await requested
    await expect(status(page)).toContainText('Loading colour model')
    await page.keyboard.press('Escape')
    await expect(status(page)).toContainText('Cancelled')
    await expect(runButton(page)).toBeFocused()
    await expect(page.locator('a.download')).toHaveCount(0)
  } finally { release() }
  await run(page)
  await expect(status(page)).toHaveAttribute('data-state', 'done')
})

test('background: a separately saved model and worker run from a cold offline start', async ({ page, context }) => {
  await page.goto('/#/offline')
  const extra = page.getByRole('checkbox', { name: 'Background removal model' })
  await expect(extra).toBeVisible()
  await expect(extra).not.toBeChecked()
  await page.getByRole('button', { name: 'Clear selection' }).click()
  await extra.check()
  await expect(page.locator('input[data-part="images"]')).toBeChecked()
  await page.getByRole('button', { name: 'Make available offline' }).click()
  await expect(page.locator('p.offline-status')).toContainText('Available offline.', { timeout: 60_000 })
  expect(await page.evaluate(async path => !!await caches.match(path), model)).toBe(true)
  await page.close()
  await context.setOffline(true)
  const cold = await context.newPage()
  const nav = await cold.goto('/#/background')
  expect(nav?.fromServiceWorker()).toBe(true)
  await selectPicture(cold)
  await consent(cold).check()
  await run(cold)
  await expect(status(cold)).toHaveAttribute('data-state', 'done')
  await checkDownload(cold, 255)
  await context.setOffline(false)
})

test('background: unavailable image decoding blocks Run without fetching the model', async ({ page }) => {
  const net = watchNetwork(page)
  await page.addInitScript(() => { Object.defineProperty(window, 'createImageBitmap', { value: undefined }) })
  await openTool(page, 'background')
  await expect(page.locator('.utility-form')).toContainText('unavailable in this browser')
  await selectPicture(page)
  await expect(runButton(page)).toBeDisabled()
  await expect(page.locator('.utility-form')).toContainText('image decoding')
  expect(net.requests.some(r => new URL(r.url).pathname === model)).toBe(false)
})
