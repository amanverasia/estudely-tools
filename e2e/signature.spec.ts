import { readFileSync } from 'node:fs'
import { createCanvas, loadImage } from '@napi-rs/canvas'
import { expect, type Page, test } from '@playwright/test'
import { PDFName, PDFRawStream } from 'pdf-lib'
import { fx, openTool, pdfDoc, readZip, runAndDownload } from './helpers'

function signature() {
  const canvas = createCanvas(240, 100)
  const g = canvas.getContext('2d')
  const paper = g.createLinearGradient(0, 0, 240, 0)
  paper.addColorStop(0, '#787878')
  paper.addColorStop(1, '#f0f0f0')
  g.fillStyle = paper
  g.fillRect(0, 0, 240, 100)
  g.fillStyle = '#132fa4'
  g.fillRect(15, 32, 210, 6)
  g.fillStyle = '#121212'
  g.fillRect(15, 55, 210, 3)
  g.fillStyle = 'rgba(0, 0, 0, 0.12)'
  g.fillRect(15, 80, 210, 1)
  return { name: 'ink.png', mimeType: 'image/png', buffer: canvas.toBuffer('image/png') }
}

const before = (page: Page) => page.getByRole('img', { name: 'Signature before cleanup' })
const strength = (page: Page) => page.getByRole('slider', { name: 'Shadow removal' })

// Decode the preview and the downloaded JPEG in the same browser so colour
// management and JPEG rounding don't depend on the test runner's decoder.
async function compareDownload(page: Page, width: number, kit = false) {
  const preview = page.locator('.application-step').filter({ has: strength(page) }).locator('.preview-holder')
  await expect(preview).toContainText(`${width} × 100 px`)
  const path = (await runAndDownload(page)).path
  const bytes = kit ? readZip(path)['signature.jpg']! : readFileSync(path)
  const size = `${bytes.length.toLocaleString('en-IN')} bytes (`
  await expect(preview).toContainText(size)
  await expect(page.locator('.results')).toContainText(size)
  const output = await preview.locator('img').evaluate(async (shown: HTMLImageElement, data: number[]) => {
    const saved = new Image()
    saved.src = URL.createObjectURL(new Blob([Uint8Array.from(data)], { type: 'image/jpeg' }))
    try {
      await Promise.all([shown.decode(), saved.decode()])
      const canvas = document.createElement('canvas')
      canvas.width = saved.naturalWidth
      canvas.height = saved.naturalHeight
      const g = canvas.getContext('2d')!
      const pixels = (image: HTMLImageElement) => {
        g.drawImage(image, 0, 0)
        return g.getImageData(0, 0, canvas.width, canvas.height).data
      }
      const a = pixels(shown), b = pixels(saved)
      const at = (x: number, y: number) => 4 * (y * canvas.width + x)
      return {
        dimensions: [shown.naturalWidth, shown.naturalHeight, saved.naturalWidth, saved.naturalHeight],
        same: a.every((v, i) => v === b[i]), margin: b[at(5, 10)]!, paper: b[at(90, 10)]!,
        blue: b[at(90, 35) + 2]! - b[at(90, 35)]!, black: b[at(90, 56)]!, faint: b[at(90, 80)]!,
      }
    } finally { URL.revokeObjectURL(saved.src) }
  }, [...bytes])
  expect(output.dimensions).toEqual([width, 100, width, 100])
  expect(output.same).toBe(true)
  expect(output.margin).toBeGreaterThan(249)
  expect(output.blue).toBeGreaterThan(90)
  expect(output.black).toBeLessThan(40)
  expect(output.paper - output.faint).toBeGreaterThan(8)
  return output.paper
}

test('signature: compare the fitted original with the cleaned JPEG, then switch cleanup off @mobile', async ({ page }) => {
  await openTool(page, 'signature')
  await page.locator('.drop input').setInputFiles(signature())
  await strength(page).press('ArrowRight')
  await expect(strength(page)).toHaveAttribute('aria-valuetext', '91%')
  await strength(page).fill('100')
  await expect(before(page)).toBeVisible()
  const original = await before(page).evaluate((c: HTMLCanvasElement) => c.getContext('2d')!.getImageData(90, 10, 1, 1).data[0]!)
  expect(original).toBeLessThan(160)
  expect(await compareDownload(page, 300)).toBeGreaterThan(245)
  await page.getByLabel('Whiten pale paper behind the signature').uncheck()
  await expect(strength(page)).toBeDisabled()
  await expect(page.locator('.results a.download')).toHaveCount(0)
  expect(Math.abs(await compareDownload(page, 300) - original)).toBeLessThan(5)
  await page.getByRole('button', { name: 'Reset cleanup' }).click()
  await expect(strength(page)).toHaveValue('90')
  await expect(strength(page)).toBeEnabled()
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
  await page.getByRole('button', { name: 'Clear', exact: true }).click()
  await expect(before(page)).toBeHidden()
})

test('exam kit: a partial correction matches the signature in the ZIP and resets when the roles change', async ({ page }) => {
  await openTool(page, 'exam-pack')
  await page.locator('.drop input').setInputFiles([
    { name: 'photo.png', mimeType: 'image/png', buffer: readFileSync(fx('landscape.png')) }, signature(),
  ])
  await page.getByLabel('Signature width (px)').fill('320')
  await strength(page).fill('50')
  const paper = await compareDownload(page, 320, true)
  expect(paper).toBeGreaterThan(190)
  expect(paper).toBeLessThan(210)
  await page.getByRole('button', { name: 'Move ink.png up' }).click()
  await expect(strength(page)).toHaveValue('90')
  await expect(page.locator('.utility-options .preview img')).toHaveCount(2)
  await expect(before(page)).toBeVisible()
})

test('the A4 sheet preserves broad and thin grey strokes like a plain JPEG on white', async ({ page }) => {
  await openTool(page, 'photo-signature')
  // The 50 × 18 mm box at 300 dpi is an exact fit for this signature.
  const ink = createCanvas(591, 213)
  const g = ink.getContext('2d')
  g.fillStyle = '#fff'
  g.fillRect(0, 0, ink.width, ink.height)
  g.fillStyle = '#999'
  const strokes = [[48, 24], [152, 4]] as const
  for (const [y, h] of strokes) g.fillRect(64, y, 463, h)
  await page.locator('.drop input').setInputFiles([
    { name: 'photo.png', mimeType: 'image/png', buffer: createCanvas(413, 531).toBuffer('image/png') },
    { name: 'ink.png', mimeType: 'image/png', buffer: ink.toBuffer('image/png') },
  ])
  const doc = await pdfDoc((await runAndDownload(page)).path)
  const images = doc.context.enumerateIndirectObjects().map(([, obj]) => obj)
    .filter((obj): obj is PDFRawStream => obj instanceof PDFRawStream && obj.dict.get(PDFName.of('Filter')) === PDFName.of('DCTDecode'))
  expect(images).toHaveLength(1)
  const sheet = await loadImage(Buffer.from(images[0]!.contents))
  expect([sheet.width, sheet.height]).toEqual([2480, 3508])
  const control = await loadImage(ink.toBuffer('image/jpeg', 96))
  const sample = createCanvas(ink.width, ink.height).getContext('2d')
  function means() {
    return strokes.map(([y, h]) => {
      const pixels = sample.getImageData(96, y, 399, h).data
      let sum = 0
      for (let i = 0; i < pixels.length; i += 4) sum += pixels[i]!
      return sum / (399 * h)
    })
  }
  sample.drawImage(control, 0, 0)
  const expected = means()
  // Centred horizontally, 16 mm top margin + 45 mm photo + 12 mm gap.
  sample.drawImage(sheet, -Math.round((sheet.width - ink.width) / 2), -Math.round(73 * 300 / 25.4))
  for (const [i, mean] of means().entries()) expect(Math.abs(mean - expected[i]!)).toBeLessThan(4)
})
