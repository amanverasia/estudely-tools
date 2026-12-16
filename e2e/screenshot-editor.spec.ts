import { readFileSync } from 'node:fs'
import { createCanvas, loadImage } from '@napi-rs/canvas'
import { expect, type Page, test } from '@playwright/test'
import { choose, openTool, run, runAndDownload, runButton, status } from './helpers'

const board = (page: Page) => page.locator('canvas.draw-board')
const add = (page: Page) => page.getByRole('button', { name: 'Add mark' }).click()

async function open(page: Page, buffer: Buffer) {
  await openTool(page, 'annotate')
  await page.locator('.drop input').setInputFiles({ name: 'screenshot.png', mimeType: 'image/png', buffer })
  await expect(board(page)).toBeVisible()
}

async function mark(page: Page, kind: string, x: number, y: number, endX: number, endY: number) {
  await choose(page, 'Mark', kind)
  await page.getByLabel('Start X (%)').fill(String(x))
  await page.getByLabel('Start Y (%)').fill(String(y))
  await page.getByLabel('End X (%)').fill(String(endX))
  await page.getByLabel('End Y (%)').fill(String(endY))
  await add(page)
}

test('blur keeps white and saturated ink at transparent edges and mixes opaque colours in the preview and PNG', async ({ page }) => {
  const image = createCanvas(100, 100)
  const g = image.getContext('2d')
  g.fillStyle = '#fff'; g.fillRect(0, 0, 50, 30)
  g.fillStyle = '#f00'; g.fillRect(0, 30, 50, 70)
  g.fillStyle = '#00f'; g.fillRect(50, 60, 50, 40)
  await open(page, image.toBuffer('image/png'))
  await mark(page, 'Blur', 0, 0, 100, 100)
  const preview = await board(page).evaluate((c: HTMLCanvasElement) =>
    [15, 45, 80].map(y => [...c.getContext('2d')!.getImageData(45, y, 10, 1).data]))
  const png = await loadImage(readFileSync((await runAndDownload(page)).path))
  const saved = createCanvas(100, 100).getContext('2d')
  saved.drawImage(png, 0, 0)
  for (const rows of [preview, [15, 45, 80].map(y => [...saved.getImageData(45, y, 10, 1).data])]) {
    const white = rows[0]!, red = rows[1]!, opaque = rows[2]!
    for (let i = 0; i < white.length; i += 4) {
      const alpha = white[i + 3]! / 255
      for (let ch = 0; ch < 3; ch++) expect(white[i + ch]! * alpha + 255 * (1 - alpha)).toBeGreaterThan(254)
    }
    expect(white.slice(16, 24)).toEqual([255, 255, 255, 142, 255, 255, 255, 113])
    expect(red.slice(16, 24)).toEqual([255, 0, 0, 142, 255, 0, 0, 113])
    expect(red.slice(-4)).toEqual([0, 0, 0, 0])
    expect(opaque.slice(16, 24)).toEqual([142, 0, 113, 255, 113, 0, 142, 255])
  }
})

test('drag uses the committed image, Undo rebuilds it, and Cancel interrupts filtering before encoding', async ({ page }) => {
  const image = createCanvas(1024, 1024)
  image.getContext('2d').fillRect(0, 0, 512, 1024)
  await open(page, image.toBuffer('image/png'))
  const counts = await page.evaluateHandle(() => {
    const n = { preview: 0, reads: 0, encodes: 0 }
    const read = CanvasRenderingContext2D.prototype.getImageData
    const encode = HTMLCanvasElement.prototype.toBlob
    CanvasRenderingContext2D.prototype.getImageData = function (...args) {
      if (this.canvas.width < 1024) n.preview++
      else if (++n.reads === 1) setTimeout(() => {
        const cancel = [...document.querySelectorAll<HTMLButtonElement>('.run-row button')].find(b => b.textContent === 'Cancel')
        cancel!.click()
      }, 0)
      return read.apply(this, args)
    }
    HTMLCanvasElement.prototype.toBlob = function (...args) {
      if (this.width === 1024) n.encodes++
      encode.apply(this, args)
    }
    return n
  })
  await mark(page, 'Blur', 0, 0, 100, 100)
  await add(page); await add(page)
  const pixels = () => board(page).evaluate((c: HTMLCanvasElement) => c.toDataURL())
  const three = await pixels()
  await add(page)
  const four = await pixels()
  expect(four).not.toBe(three)
  expect((await counts.jsonValue()).preview).toBe(4)
  await choose(page, 'Mark', 'Arrow')
  await board(page).scrollIntoViewIfNeeded()
  const box = (await board(page).boundingBox())!
  await page.mouse.move(box.x + box.width * 0.2, box.y + box.height * 0.4)
  await page.mouse.down()
  await page.mouse.move(box.x + box.width * 0.7, box.y + box.height * 0.6, { steps: 5 })
  expect(await pixels()).not.toBe(four)
  await page.mouse.up()
  expect((await counts.jsonValue()).preview).toBe(4)
  const undo = page.getByRole('button', { name: 'Undo', exact: true })
  await undo.click()
  expect(await pixels()).toBe(four)
  await undo.click()
  expect(await pixels()).toBe(three)
  await runButton(page).click()
  await expect(status(page)).toHaveText('Cancelled.')
  await expect(page.locator('.results')).toHaveCount(0)
  expect(await counts.jsonValue()).toMatchObject({ reads: 1, encodes: 0 })
  await run(page)
  await expect(page.locator('.results a.download')).toHaveCount(1)
  expect(await counts.jsonValue()).toMatchObject({ reads: 4, encodes: 1 })
  await counts.dispose()
})

for (const [width, height] of [[1080, 5400], [5400, 1080]] as const) {
  test(`text, arrow and blur scale with a ${width} × ${height} screenshot`, async ({ page }) => {
    const image = createCanvas(width, height)
    const g = image.getContext('2d')
    g.fillStyle = '#fff'; g.fillRect(0, 0, width, height)
    g.fillStyle = '#000'; g.fillRect(width / 2, height * 0.6, width / 2, height * 0.4)
    await open(page, image.toBuffer('image/png'))
    await mark(page, 'Text', 20, 10, 70, 55)
    await mark(page, 'Arrow', 20, 40, 60, 40)
    await mark(page, 'Blur', 0, 75, 100, 90)
    await run(page)
    const { preview, output } = await page.locator('.results .preview img').evaluate(async (png: HTMLImageElement) => {
      await png.decode()
      const saved = document.createElement('canvas')
      saved.width = png.naturalWidth; saved.height = png.naturalHeight
      saved.getContext('2d')!.drawImage(png, 0, 0)
      function measure(c: HTMLCanvasElement) {
        const { width: w, height: h } = c
        const ctx = c.getContext('2d')!
        function ink(start: number, end: number) {
          const y = Math.floor(h * start), rows = Math.ceil(h * end) - y
          const data = ctx.getImageData(0, y, w, rows).data
          let left = w, right = -1, top = h, bottom = -1
          for (let i = 0; i < data.length; i += 4) {
            if (data[i]! - data[i + 1]! < 10) continue
            const x = (i / 4) % w, row = y + Math.floor(i / 4 / w)
            left = Math.min(left, x); right = Math.max(right, x)
            top = Math.min(top, row); bottom = Math.max(bottom, row)
          }
          return { x: left / w, y: top / h, width: (right + 1 - left) / w, height: (bottom + 1 - top) / h }
        }
        const edge = ctx.getImageData(0, Math.floor(h * 0.8), w, 1).data
        let grey = 0
        for (let i = 0; i < edge.length; i += 4) if (edge[i]! > 16 && edge[i]! < 239) grey++
        return { w, h, text: ink(0.05, 0.2), arrow: ink(0.3, 0.5), blur: grey / w }
      }
      return { preview: measure(document.querySelector<HTMLCanvasElement>('canvas.draw-board')!), output: measure(saved) }
    })
    expect([output.w, output.h]).toEqual([width, height])
    for (const kind of ['text', 'arrow'] as const) {
      const a = preview[kind], b = output[kind]
      expect(a.width).toBeGreaterThan(0)
      expect(a.height).toBeGreaterThan(0)
      // Compare in thumbnail pixels to allow for rasterisation at either edge.
      for (const key of ['x', 'width'] as const) expect(Math.abs(a[key] - b[key]) * preview.w).toBeLessThanOrEqual(2.5)
      for (const key of ['y', 'height'] as const) expect(Math.abs(a[key] - b[key]) * preview.h).toBeLessThanOrEqual(2.5)
    }
    expect(preview.blur).toBeGreaterThan(0)
    expect(Math.abs(preview.blur - output.blur) * preview.w).toBeLessThanOrEqual(2)
  })
}
