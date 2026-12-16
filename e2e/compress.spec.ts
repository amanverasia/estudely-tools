import { test, expect, type Page } from '@playwright/test'
import { PDFDict, PDFDocument, PDFName, type PDFNumber, PDFRawStream, StandardFonts } from 'pdf-lib'
import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { choose, fx, openTool, readPdfTexts, runAndDownload, selectFiles, status, tmpDir } from './helpers'

// Compress (#21): images are re-saved by the browser's own JPEG encoder inside
// the ops worker (OffscreenCanvas), then qpdf rewrites the file. Outputs are
// checked with pdf.js (text, pages) and pdf-lib (image streams) in Node.

interface Img { filter: string; w: number; h: number; jpegOk: boolean }
async function images(path: string): Promise<Img[]> {
  const doc = await PDFDocument.load(readFileSync(path))
  const out: Img[] = []
  for (const p of doc.getPages()) {
    const xo = p.node.Resources()?.lookup(PDFName.of('XObject'))
    if (!(xo instanceof PDFDict)) continue
    for (const k of xo.keys()) {
      const s = xo.lookup(k)
      if (!(s instanceof PDFRawStream) || s.dict.get(PDFName.of('Subtype')) !== PDFName.of('Image')) continue
      const c = s.contents
      out.push({
        filter: (s.dict.lookup(PDFName.of('Filter')) as PDFName).decodeText(),
        w: (s.dict.lookup(PDFName.of('Width')) as PDFNumber).asNumber(),
        h: (s.dict.lookup(PDFName.of('Height')) as PDFNumber).asNumber(),
        jpegOk: c[0] === 0xff && c[1] === 0xd8 && c[c.length - 2] === 0xff && c[c.length - 1] === 0xd9,
      })
    }
  }
  return out
}

const notes = (page: Page) => page.locator('section.results p.notice')

test('compress: an image-heavy PDF gets smaller and keeps its pages and text @mobile', async ({ page }) => {
  await openTool(page, 'compress')
  await selectFiles(page, [fx('photos.pdf')])
  await expect(page.getByRole('group', { name: 'Image quality' }).getByLabel('Medium', { exact: true })).toBeChecked()
  const out = await runAndDownload(page)
  expect(out.name).toBe('photos-compressed.pdf')
  const before = readFileSync(fx('photos.pdf')).length
  const after = readFileSync(out.path).length
  expect(after).toBeLessThan(before / 2)
  await expect(notes(page).first()).toContainText(/^Before .+, after .+ \(\d+% smaller\)\.$/)
  expect(await readPdfTexts(out.path)).toEqual(['Photo 1', 'Photo 2'])
  const imgs = await images(out.path)
  expect(imgs).toHaveLength(2)
  // 800 x 600 is below a full A4 page at 150 dpi, so the size is kept.
  for (const im of imgs) expect(im).toEqual({ filter: 'DCTDecode', w: 800, h: 600, jpegOk: true })
})

test('compress: Low quality gives a smaller file than High', async ({ page }) => {
  await openTool(page, 'compress')
  await selectFiles(page, [fx('photos.pdf')])
  await choose(page, 'Image quality', 'High (best-looking)')
  const high = readFileSync((await runAndDownload(page)).path).length
  await choose(page, 'Image quality', 'Low (smallest file)')
  const low = await runAndDownload(page)
  expect(readFileSync(low.path).length).toBeLessThan(high)
  for (const im of await images(low.path)) expect(im.jpegOk).toBe(true)
  expect(await readPdfTexts(low.path)).toEqual(['Photo 1', 'Photo 2'])
})

test('compress: a high-quality JPEG is decoded and re-saved smaller, and scaled to the dpi cap', async ({ page }) => {
  await openTool(page, 'compress')
  // Make a large, high-quality JPEG with the browser itself (Node has no encoder),
  // then wrap it in a PDF with pdf-lib.
  const b64 = await page.evaluate(() => {
    const c = document.createElement('canvas')
    c.width = 2400; c.height = 1800
    const ctx = c.getContext('2d')!
    const g = ctx.createLinearGradient(0, 0, 2400, 1800)
    g.addColorStop(0, '#2a6'); g.addColorStop(1, '#c42')
    ctx.fillStyle = g; ctx.fillRect(0, 0, 2400, 1800)
    const d = ctx.getImageData(0, 0, 2400, 1800)
    let s = 1
    for (let i = 0; i < d.data.length; i += 4) { s = (s * 1103515245 + 12345) >>> 0; const n = (s >>> 27) - 16; d.data[i]! += n; d.data[i + 1]! -= n; d.data[i + 2]! += n }
    ctx.putImageData(d, 0, 0)
    return c.toDataURL('image/jpeg', 0.98).split(',')[1]!
  })
  const doc = await PDFDocument.create()
  const font = await doc.embedFont(StandardFonts.Helvetica)
  const jpg = await doc.embedJpg(Buffer.from(b64, 'base64'))
  const p = doc.addPage([595, 842])
  p.drawText('JPEG page', { x: 50, y: 800, size: 20, font })
  p.drawImage(jpg, { x: 20, y: 300, width: 555, height: 416 })
  const path = join(tmpDir(), 'jpeg-photo.pdf')
  writeFileSync(path, await doc.save())

  await selectFiles(page, [path])
  await choose(page, 'Image quality', 'Low (smallest file)')
  await choose(page, 'Image resolution', 'Standard (150 dpi)')
  const out = await runAndDownload(page)
  expect(readFileSync(out.path).length).toBeLessThan(readFileSync(path).length)
  expect(await readPdfTexts(out.path)).toEqual(['JPEG page'])
  const [im] = await images(out.path)
  // 842 pt at 150 dpi = 1755 px on the long side.
  expect(im).toEqual({ filter: 'DCTDecode', w: 1755, h: 1316, jpegOk: true })
})

test('compress: a PDF that can’t be made smaller is offered unchanged, and the page says so', async ({ page }) => {
  await openTool(page, 'compress')
  await selectFiles(page, [fx('three-pages.pdf')])
  const out = await runAndDownload(page)
  expect(out.name).toBe('three-pages.pdf')
  expect(readFileSync(out.path).equals(readFileSync(fx('three-pages.pdf')))).toBe(true)
  await expect(notes(page).first()).toContainText('couldn’t be made smaller with these settings, so the original is offered unchanged')
})

for (const name of ['encrypted.pdf', 'owner-only.pdf'] as const) {
  test(`compress refuses ${name} like the other tools`, async ({ page }) => {
    await openTool(page, 'compress')
    await selectFiles(page, [fx(name)], { wait: false })
    await expect(status(page)).toContainText('password-protected')
    await expect(page.locator('ul.files li')).toHaveCount(0)
    await expect(page.locator('section.results')).toHaveCount(0)
  })
}

// A phone photo is stored sideways with an EXIF orientation tag. PDF viewers ignore the tag, so the
// re-saved image must keep the stored layout: quadrant colours stay where they were stored.
for (const orientation of [1, 6, 8, 3] as const) {
  test(`compress: a JPEG with EXIF orientation ${orientation} is re-saved with its stored layout`, async ({ page }) => {
    await page.goto('/')
    const jpeg = await page.evaluate(async (orientation) => {
      const c = new OffscreenCanvas(800, 600)
      const x = c.getContext('2d')!
      const quads: [number, number, string][] = [[0, 0, '#f00'], [400, 0, '#0f0'], [0, 300, '#00f'], [400, 300, '#ff0']]
      for (const [qx, qy, col] of quads) { x.fillStyle = col; x.fillRect(qx, qy, 400, 300) }
      for (let i = 0; i < 4000; i++) { x.fillStyle = `rgba(${(i * 37) % 256},${(i * 91) % 256},${(i * 53) % 256},0.5)`; x.fillRect((i * 7919) % 790, (i * 104729) % 590, 6, 6) }
      const raw = new Uint8Array(await (await c.convertToBlob({ type: 'image/jpeg', quality: 1 })).arrayBuffer())
      const exif = [0xff, 0xe1, 0x00, 0x22, 0x45, 0x78, 0x69, 0x66, 0, 0, 0x4d, 0x4d, 0, 0x2a, 0, 0, 0, 8, 0, 1, 0x01, 0x12, 0, 3, 0, 0, 0, 1, 0, orientation, 0, 0, 0, 0, 0, 0]
      const out = new Uint8Array(raw.length + exif.length)
      out.set(raw.subarray(0, 2)); out.set(exif, 2); out.set(raw.subarray(2), 2 + exif.length)
      return [...out]
    }, orientation)
    const doc = await PDFDocument.create()
    const ref = doc.context.register(doc.context.stream(new Uint8Array(jpeg), { Type: 'XObject', Subtype: 'Image', Width: 800, Height: 600, BitsPerComponent: 8, ColorSpace: 'DeviceRGB', Filter: 'DCTDecode' }))
    const pg = doc.addPage([595, 842])
    pg.node.Resources()!.set(PDFName.of('XObject'), doc.context.obj({ Im0: ref }))
    const src = join(tmpDir(), 'oriented.pdf')
    writeFileSync(src, await doc.save())

    await openTool(page, 'compress')
    await selectFiles(page, [src])
    await choose(page, 'Image quality', 'Low (smallest file)')
    const out = await runAndDownload(page)
    const [img] = await images(out.path)
    expect(img).toMatchObject({ filter: 'DCTDecode', w: 800, h: 600, jpegOk: true })
    // Read the image back out of the result and sample the middle of each stored quadrant.
    const outDoc = await PDFDocument.load(readFileSync(out.path))
    let bytes: number[] = []
    for (const [, o] of outDoc.context.enumerateIndirectObjects()) if (o instanceof PDFRawStream && o.dict.get(PDFName.of('Subtype')) === PDFName.of('Image')) bytes = [...o.contents]
    const px = await page.evaluate(async (bytes) => {
      const bm = await createImageBitmap(new Blob([new Uint8Array(bytes)], { type: 'image/jpeg' }))
      const c = new OffscreenCanvas(bm.width, bm.height); const x = c.getContext('2d')!; x.drawImage(bm, 0, 0)
      return { size: [bm.width, bm.height], tl: [...x.getImageData(100, 100, 1, 1).data], tr: [...x.getImageData(700, 100, 1, 1).data], bl: [...x.getImageData(100, 500, 1, 1).data], br: [...x.getImageData(700, 500, 1, 1).data] }
    }, bytes)
    // Noise squares are sparse and half transparent: compare which channel dominates.
    const dominant = (p: number[]) => p.slice(0, 3).map(v => (v > 150 ? 1 : 0)).join('')
    expect(px.size).toEqual([800, 600])
    expect([dominant(px.tl), dominant(px.tr), dominant(px.bl), dominant(px.br)]).toEqual(['100', '010', '001', '110'])
  })
}
