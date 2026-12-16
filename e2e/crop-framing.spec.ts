import { readFileSync } from 'node:fs'
import { createCanvas, loadImage } from '@napi-rs/canvas'
import { expect, type Page, test } from '@playwright/test'
import { choose, fx, openTool, readZip, runAndDownload, selectFiles } from './helpers'

const frame = (page: Page) => page.getByRole('group', { name: 'Crop frame', exact: true })
const zoom = (page: Page) => page.getByLabel('Zoom (%)')
const x = (page: Page) => page.getByLabel('Horizontal position (%)')
const y = (page: Page) => page.getByLabel('Vertical position (%)')

// The fixture is red at the left and blue at the right (top and bottom
// respectively for the orientation-6 JPEG).
async function checkPhoto(page: Page, bytes: Uint8Array, width: number, height: number, colour: 'red' | 'blue') {
  const preview = await frame(page).locator('img').evaluate(async (img: HTMLImageElement) => {
    await img.decode()
    const g = document.createElement('canvas').getContext('2d')!
    g.drawImage(img, -Math.floor(img.naturalWidth / 2), -Math.floor(img.naturalHeight / 2))
    return [...g.getImageData(0, 0, 1, 1).data]
  })
  const image = await loadImage(Buffer.from(bytes))
  expect([image.width, image.height]).toEqual([width, height])
  const g = createCanvas(1, 1).getContext('2d')
  g.drawImage(image, -Math.floor(width / 2), -Math.floor(height / 2))
  for (const pixel of [preview, g.getImageData(0, 0, 1, 1).data]) {
    expect(colour === 'red' ? pixel[0]! - pixel[2]! : pixel[2]! - pixel[0]!).toBeGreaterThan(80)
  }
}

test('dragging an application photo updates the measured JPEG and keyboard edits discard stale results', async ({ page }) => {
  await openTool(page, 'form-photo')
  await selectFiles(page, [fx('landscape.png')])
  await page.getByLabel('Photo width (px)').fill('96')
  await page.getByLabel('Photo height (px)').fill('96')
  const stage = frame(page)
  await expect(stage.locator('img')).toBeVisible()
  await stage.evaluate(el => el.scrollIntoView({ block: 'center' }))
  const box = (await stage.boundingBox())!
  const mid = box.y + box.height / 2
  await page.mouse.move(box.x + box.width * 0.75, mid)
  await page.mouse.down()
  await page.mouse.move(box.x - 8, mid, { steps: 5 })
  await page.mouse.up()
  await expect(x(page)).toHaveValue('100')
  await expect(y(page)).toHaveValue('50')
  const caption = page.locator('.photo-framing figcaption')
  await expect(caption).toContainText('96 × 96 px · Below minimum')
  const jpeg = readFileSync((await runAndDownload(page)).path)
  await checkPhoto(page, jpeg, 96, 96, 'blue')
  await expect(caption).toContainText(`${jpeg.length.toLocaleString('en-IN')} bytes (`)
  await stage.press('ArrowRight')
  await expect(page.locator('.results a.download')).toHaveCount(0)
  expect(Number(await x(page).inputValue())).toBeLessThan(100)
  await zoom(page).fill('200')
  await stage.press('ArrowUp')
  expect(Number(await y(page).inputValue())).toBeGreaterThan(50)
  await page.getByRole('button', { name: 'Reset crop' }).click()
  await expect(zoom(page)).toHaveValue('100')
  await expect(x(page)).toHaveValue('50')
  await expect(y(page)).toHaveValue('50')
})

test('passport photo: two touch pointers, one-finger continuation and cancellation @mobile', async ({ page }) => {
  await openTool(page, 'passport')
  await selectFiles(page, [fx('landscape-orient6.jpg')])
  const stage = frame(page)
  await expect(page.locator('.photo-framing figcaption')).toContainText('20 × 40 px')
  await expect(stage).toHaveCSS('touch-action', 'none')
  await expect(page.locator('.utility-options')).toHaveCSS('touch-action', 'auto')
  // Playwright's touchscreen API only taps. Exercise the two concurrent
  // PointerEvent streams against the actual rendered frame on each engine.
  await stage.evaluate(el => {
    const r = el.getBoundingClientRect()
    const cx = Math.round(r.left + r.width / 2), cy = Math.round(r.top + r.height / 2)
    function touch(type: string, pointerId: number, dx: number, dy = 0) {
      el.dispatchEvent(new PointerEvent(type, { pointerId, pointerType: 'touch', clientX: cx + dx, clientY: cy + dy, bubbles: true }))
    }
    touch('pointerdown', 7, -30); touch('pointerdown', 8, 30)
    touch('pointermove', 7, -60); touch('pointermove', 8, 60)
    touch('pointerup', 7, -60)
    touch('pointermove', 8, 60, Math.round(r.height * 0.45))
    touch('pointercancel', 8, 60)
    touch('pointermove', 8, 60, -100)
  })
  await expect(zoom(page)).toHaveValue('200')
  expect(Number(await y(page).inputValue())).toBeLessThan(35)
  await expect(stage.locator('img')).toBeVisible()
  const zip = readZip((await runAndDownload(page)).path)
  await checkPhoto(page, zip['photo.jpg']!, 413, 531, 'red')
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
})

test('exam kit: adding a certificate keeps framing; replacing the photo resets it', async ({ page }) => {
  await openTool(page, 'exam-pack')
  await selectFiles(page, [fx('landscape.png'), fx('landscape-orient6.jpg')])
  await page.getByRole('button', { name: 'Zoom in' }).click()
  await frame(page).press('ArrowLeft')
  await page.locator('.drop input').setInputFiles(fx('two-pages.pdf'))
  await expect(zoom(page)).toHaveValue('120')
  expect(Number(await x(page).inputValue())).toBeGreaterThan(50)
  await page.getByRole('button', { name: 'Move landscape-orient6.jpg up' }).click()
  await expect(zoom(page)).toHaveValue('100')
  await expect(x(page)).toHaveValue('50')
  await expect(page.locator('.photo-framing figcaption')).toContainText('20 × 40 px')
  await expect(page.locator('.utility-options .preview img')).toHaveCount(2)
})

test('Crop image keeps preset framing in sync with the batch output', async ({ page }) => {
  await openTool(page, 'crop-image')
  await selectFiles(page, [fx('landscape.png'), fx('landscape-orient6.jpg')])
  await choose(page, 'Aspect ratio', '1:1')
  await page.getByLabel('Keep width (%)').fill('50')
  await page.getByRole('button', { name: 'Zoom in' }).click()
  await expect(page.getByLabel('Keep width (%)')).toHaveValue('41.67')
  await expect(page.locator('.photo-framing figcaption')).toContainText('8 × 8 px')
  const images = Object.values(readZip((await runAndDownload(page)).path))
  expect(images).toHaveLength(2)
  for (const bytes of images) {
    const image = await loadImage(Buffer.from(bytes))
    expect([image.width, image.height]).toEqual([8, 8])
  }
})
