import { readFileSync } from 'node:fs'
import { Canvas } from '@napi-rs/canvas'
import { expect, type Page, test } from '@playwright/test'
import qrcode from 'qrcode-generator'
import { cspViolations, downloadResults, expectInjectionBlocked, LEAK_MARKER, openTool, run, status, watchNetwork } from './helpers'

// Synthetic EAN-8, 96385074. Neither fallback test depends on native support.
const bars = '101 0001011 0101111 0111101 0110111 01010 1001110 1110010 1000100 1011100 101'.replaceAll(' ', '')
const start = (page: Page) => page.getByRole('button', { name: 'Start camera' })
const result = (page: Page) => page.getByRole('textbox', { name: 'Result text' })
const stops = (page: Page) => page.evaluate(() => window.__scanner.stops)

declare global {
  interface Window {
    __scanner: { frame: HTMLCanvasElement; requests: MediaStreamConstraints[]; stops: number[][] }
  }
}

test.beforeEach(async ({ page }) => {
  // Replace only the camera/preview boundary. Sample real pixels from a
  // synthetic frame; the decoders, still encoder and results UI run normally.
  await page.addInitScript(() => {
    Object.defineProperty(window, 'BarcodeDetector', { value: undefined })
    const frame = document.createElement('canvas')
    frame.width = frame.height = 480
    window.__scanner = { frame, requests: [], stops: [] }
    Object.defineProperty(navigator, 'mediaDevices', { value: {
      async getUserMedia(request: MediaStreamConstraints) {
        const counts = [0, 0]
        window.__scanner.requests.push(request)
        window.__scanner.stops.push(counts)
        const tracks = counts.map((_, i) => Object.assign(new EventTarget(), { stop() { counts[i]!++ } }))
        return { getTracks: () => tracks }
      },
    } })
    Object.defineProperties(HTMLVideoElement.prototype, {
      srcObject: { writable: true, value: null },
      videoWidth: { value: frame.width }, videoHeight: { value: frame.height },
      play: { value: async () => {} },
    })
    const proto = CanvasRenderingContext2D.prototype
    proto.drawImage = new Proxy(proto.drawImage, {
      apply(target, receiver, args) {
        if (args[0] instanceof HTMLVideoElement) args[0] = frame
        return Reflect.apply(target, receiver, args)
      },
    })
  })
})

async function show(page: Page, rows: string[]) {
  await page.evaluate(rows => {
    const { frame } = window.__scanner
    const g = frame.getContext('2d')!
    g.fillStyle = '#fff'
    g.fillRect(0, 0, frame.width, frame.height)
    g.fillStyle = '#000'
    const size = Math.floor(frame.width / (rows[0]!.length + 10))
    const height = rows.length === 1 ? 160 : size
    for (const [y, row] of rows.entries()) {
      for (const [x, bit] of [...row].entries()) {
        if (bit === '1') g.fillRect((x + 5) * size, (frame.height - rows.length * height) / 2 + y * height, size, height)
      }
    }
  }, rows)
}

test('selected JPEG and camera both read EAN-8 without BarcodeDetector; a blank replacement clears the match', async ({ page }) => {
  await openTool(page, 'read-qr')
  const canvas = new Canvas(400, 160)
  const g = canvas.getContext('2d')
  g.fillStyle = 'white'
  g.fillRect(0, 0, 400, 160)
  const blank = canvas.toBuffer('image/png')
  g.fillStyle = 'black'
  for (const [i, bit] of [...bars].entries()) if (bit === '1') g.fillRect(50 + i * 4, 20, 4, 120)
  const picker = page.locator('.drop input[type=file]')
  await picker.setInputFiles({ name: `${LEAK_MARKER}.jpg`, mimeType: 'image/jpeg', buffer: canvas.toBuffer('image/jpeg') })
  await run(page)
  await expect(page.locator('.results')).toContainText('Symbology: EAN-8')
  await expect(result(page)).toHaveValue('96385074')
  expect(readFileSync((await downloadResults(page)).path, 'utf8')).toBe('96385074')
  expect(await stops(page)).toEqual([])
  await show(page, [bars])
  await start(page).click()
  await expect(page.locator('.files')).toContainText('camera.png')
  await expect(result(page)).toHaveValue('96385074')
  expect(await stops(page)).toEqual([[1, 1]])
  await picker.setInputFiles({ name: 'blank.png', mimeType: 'image/png', buffer: blank })
  await run(page)
  await expect(status(page)).toContainText('No code found')
  await expect(page.locator('.results')).toHaveCount(0)
})

test('keyboard live QR at 320 px stops on success, keeps URLs and markup inert and clears the task @mobile', async ({ page, baseURL }) => {
  const net = watchNetwork(page), csp = await cspViolations(page)
  const value = `https://example.invalid/${LEAK_MARKER}\n<img src="/${LEAK_MARKER}">`
  const qr = qrcode(0, 'M')
  qr.addData(value, 'Byte')
  qr.make()
  const size = qr.getModuleCount()
  await page.setViewportSize({ width: 320, height: 640 })
  await openTool(page, 'read-qr')
  expect(await stops(page)).toEqual([])
  await start(page).press('Space')
  const video = page.locator('.scanner-camera video')
  await expect(video).toBeVisible()
  const stop = page.getByRole('button', { name: 'Stop camera' })
  await expect(stop).toBeFocused()
  expect((await stop.boundingBox())!.height).toBeGreaterThanOrEqual(44)
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
  expect(await page.evaluate(() => window.__scanner.requests)).toEqual([{ audio: false, video: { facingMode: { ideal: 'environment' } } }])
  await show(page, Array.from({ length: size }, (_, y) =>
    Array.from({ length: size }, (_, x) => qr.isDark(y, x) ? '1' : '0').join('')))
  await expect(result(page)).toHaveValue(value)
  await expect(page.locator('.results')).toContainText('Symbology: QR code')
  await expect(page.getByRole('heading', { name: 'Ready', exact: true })).toBeFocused()
  await expect(video).toBeHidden()
  expect(await video.evaluate(el => (el as HTMLVideoElement).srcObject === null)).toBe(true)
  expect(await stops(page)).toEqual([[1, 1]])
  await expect(page).toHaveURL(/#\/read-qr$/)
  await expect(page.locator(`a[href*="${LEAK_MARKER}"], img[src*="${LEAK_MARKER}"]`)).toHaveCount(0)
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
  page.once('dialog', dialog => void dialog.accept())
  await page.getByRole('button', { name: 'Clear', exact: true }).press('Enter')
  await expect(page.locator('.files li, .results, [href^="blob:"]')).toHaveCount(0)
  expect(await page.evaluate(async () => [
    ...Object.keys(localStorage).filter(key => key !== 'theme'), ...Object.keys(sessionStorage), ...await caches.keys(),
    ...(typeof indexedDB.databases === 'function' ? await indexedDB.databases() : []),
  ])).toEqual([])
  for (const request of net.requests) {
    expect(new URL(request.url).origin).toBe(new URL(baseURL!).origin)
    expect(['GET', 'HEAD']).toContain(request.method)
    expect(request.postData).toBeNull()
  }
  expect(JSON.stringify([net.requests, net.pageUrls, page.url()])).not.toContain(LEAK_MARKER)
  await expectInjectionBlocked(net)
  expect(await csp.violations()).toEqual([])
  expect(csp.consoleProblems).toEqual([])
  expect(csp.pageErrors).toEqual([])
})

test('Escape, background, Clear and leaving stop every track and never restart capture', async ({ page }) => {
  await openTool(page, 'read-qr')
  const begin = async () => {
    await start(page).press('Enter')
    await expect(page.locator('.scanner-camera video')).toBeVisible()
  }
  await begin()
  await page.keyboard.press('Escape')
  await expect(start(page)).toBeFocused()
  expect(await stops(page)).toEqual([[1, 1]])
  await begin()
  await page.evaluate(() => {
    Object.defineProperty(document, 'hidden', { configurable: true, value: true })
    document.dispatchEvent(new Event('visibilitychange'))
    Reflect.deleteProperty(document, 'hidden')
    document.dispatchEvent(new Event('visibilitychange'))
  })
  await expect(start(page)).toBeEnabled()
  expect(await stops(page)).toEqual([[1, 1], [1, 1]])
  await begin()
  await page.getByRole('button', { name: 'Clear', exact: true }).click()
  expect(await stops(page)).toEqual([[1, 1], [1, 1], [1, 1]])
  await begin()
  await page.locator('a.breadcrumb').click()
  await expect(page).toHaveURL(/#\/qr$/)
  await expect(page.locator('.scanner-camera')).toHaveCount(0)
  expect(await stops(page)).toEqual([[1, 1], [1, 1], [1, 1], [1, 1]])
})
