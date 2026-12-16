import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { PDFDocument } from 'pdf-lib'
import { getDocument, OPS } from 'pdfjs-dist/legacy/build/pdf.mjs'
import { imagesToPdf } from './pdf-images'

const fx = (n: string) => new Uint8Array(readFileSync(new URL(`../../tests/fixtures/${n}`, import.meta.url)))
const sizes = async (b: Uint8Array) => (await PDFDocument.load(b)).getPages().map(p => [Math.round(p.getWidth()), Math.round(p.getHeight())])

describe('imagesToPdf', () => {
  it('one page per image, in order; fit = image size at 96 dpi', async () => {
    const out = await imagesToPdf([
      { bytes: fx('landscape.png'), type: 'image/png' },
      { bytes: fx('landscape-orient1.jpg'), type: 'image/jpeg' },
    ], { pageSize: 'fit', margin: 0 })
    expect(await sizes(out)).toEqual([[30, 15], [30, 15]])
  })
  it('sizes the page from the stored print size when there is one (#44)', async () => {
    const out = await imagesToPdf([
      { bytes: fx('landscape.png'), type: 'image/png', dpi: 300 },
      { bytes: fx('landscape.png'), type: 'image/png' },
    ], { pageSize: 'fit', margin: 0 })
    // 40 px at 300 dpi = 9.6 pt; without a stored size the 96 px/in fallback gives 30 pt.
    expect(await sizes(out)).toEqual([[10, 5], [30, 15]])
  })
  it('honours EXIF orientation 6: the page is portrait (Review Focus #3)', async () => {
    const out = await imagesToPdf([{ bytes: fx('landscape-orient6.jpg'), type: 'image/jpeg' }], { pageSize: 'fit', margin: 0 })
    expect(await sizes(out)).toEqual([[15, 30]])
  })
  it('A4 picks landscape for landscape images', async () => {
    const out = await imagesToPdf([{ bytes: fx('landscape.png'), type: 'image/png' }], { pageSize: 'a4', margin: 36 })
    expect(await sizes(out)).toEqual([[842, 595]])
  })
  it('rejects an empty list', async () => {
    await expect(imagesToPdf([], { pageSize: 'fit', margin: 0 })).rejects.toThrow(/at least one image/i)
  })

  describe('displayed orientation, checked with pdf.js (an independent reader)', () => {
    type M = [number, number, number, number, number, number]
    const mul = (a: M, b: M): M => [a[0] * b[0] + a[2] * b[1], a[1] * b[0] + a[3] * b[1], a[0] * b[2] + a[2] * b[3], a[1] * b[2] + a[3] * b[3], a[0] * b[4] + a[2] * b[5] + a[4], a[1] * b[4] + a[3] * b[5] + a[5]]

    // Where the raw image's left half (red) and right half (blue) land on the
    // displayed page, in viewer coordinates (origin top-left, y down).
    async function halves(pdf: Uint8Array) {
      const task = getDocument({ data: pdf.slice() })
      const page = await (await task.promise).getPage(1)
      const vp = page.getViewport({ scale: 1 })
      const ol = await page.getOperatorList()
      let ctm: M = [1, 0, 0, 1, 0, 0]
      const stack: M[] = []
      let res: { red: [number, number]; blue: [number, number]; w: number; h: number } | undefined
      ol.fnArray.forEach((fn: number, i: number) => {
        const a = ol.argsArray[i] as unknown
        if (fn === OPS.save) stack.push(ctm)
        else if (fn === OPS.restore) ctm = stack.pop()!
        else if (fn === OPS.transform) ctm = mul(ctm, a as M)
        else if (fn === OPS.paintImageXObject) {
          // image pixel (u from left, v from top) -> unit square (u, 1 - v)
          const at = (u: number, v: number) => vp.convertToViewportPoint(ctm[0] * u + ctm[2] * (1 - v) + ctm[4], ctm[1] * u + ctm[3] * (1 - v) + ctm[5]) as [number, number]
          res = { red: at(0.25, 0.5), blue: at(0.75, 0.5), w: vp.width, h: vp.height }
        }
      })
      await task.destroy()
      return res!
    }

    // Fixture: left half red, right half blue, EXIF orientation 6.
    const withOrientation = (n: number) => {
      const b = fx('landscape-orient6.jpg').slice()
      for (let i = 0; i + 10 < b.length; i++) {
        if (b[i] === 0x01 && b[i + 1] === 0x12 && b[i + 2] === 0 && b[i + 3] === 3 && b[i + 7] === 1) { b[i + 9] = n; return b } // big-endian IFD entry
        if (b[i] === 0x12 && b[i + 1] === 0x01 && b[i + 2] === 3 && b[i + 3] === 0 && b[i + 4] === 1) { b[i + 8] = n; return b } // little-endian
      }
      throw new Error('orientation tag not found in fixture')
    }
    const render = async (b: Uint8Array) => halves(await imagesToPdf([{ bytes: b, type: 'image/jpeg' }], { pageSize: 'fit', margin: 0 }))

    it('orientation 1: red on the left', async () => {
      const r = await render(fx('landscape-orient1.jpg'))
      expect(r.red[0]).toBeLessThan(r.blue[0])
    })
    it('orientation 6 (rotate 90 CW to display): red ends up on top', async () => {
      const r = await render(fx('landscape-orient6.jpg'))
      expect([r.w, r.h]).toEqual([15, 30])
      expect(r.red[1]).toBeLessThan(r.blue[1])
    })
    it('orientation 8 (rotate 270 CW): red ends up at the bottom', async () => {
      const r = await render(withOrientation(8))
      expect(r.red[1]).toBeGreaterThan(r.blue[1])
    })
    it('orientation 3 (rotate 180): red ends up on the right', async () => {
      const r = await render(withOrientation(3))
      expect(r.red[0]).toBeGreaterThan(r.blue[0])
    })
  })
})
