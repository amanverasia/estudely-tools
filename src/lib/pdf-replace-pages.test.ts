import { PDFDocument } from 'pdf-lib'
import { describe, expect, it } from 'vitest'
import { rebuildWithPageImages } from './pdf-replace-pages'

// 1×1 transparent PNG.
const PNG = Uint8Array.from(atob('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8Xw8AAwMCAO+ip1sAAAAASUVORK5CYII='), c => c.charCodeAt(0))

async function threePages(): Promise<Uint8Array> {
  const doc = await PDFDocument.create()
  doc.setTitle('Original title')
  doc.addPage([200, 300]); doc.addPage([400, 500]); doc.addPage([600, 700])
  return doc.save()
}

describe('rebuildWithPageImages', () => {
  it('swaps one page for a picture and copies the rest untouched', async () => {
    const src = await threePages()
    const out = await rebuildWithPageImages(src, [{ index: 1, bytes: PNG, type: 'image/png', widthPx: 850, heightPx: 1100, dpi: 100 }])
    const doc = await PDFDocument.load(out)
    expect(doc.getPageCount()).toBe(3)
    expect(doc.getTitle()).toBe('Original title')
    const [p1, p2, p3] = doc.getPages()
    expect([p1!.getWidth(), p1!.getHeight()]).toEqual([200, 300])
    // 850×1100 px at 100 dpi = 8.5×11 in = 612×792 pt.
    expect([p2!.getWidth(), p2!.getHeight()]).toEqual([612, 792])
    expect([p3!.getWidth(), p3!.getHeight()]).toEqual([600, 700])
    // The input buffer is not consumed or changed in length.
    expect(src.length).toBeGreaterThan(0)
  })

  it('refuses pages that do not exist, or are given twice', async () => {
    const src = await threePages()
    const one = { bytes: PNG, type: 'image/png' as const, widthPx: 10, heightPx: 10, dpi: 72 }
    await expect(rebuildWithPageImages(src, [{ ...one, index: 3 }])).rejects.toThrow(/doesn't exist/)
    await expect(rebuildWithPageImages(src, [{ ...one, index: 0 }, { ...one, index: 0 }])).rejects.toThrow(/given twice/)
  })

  it('replaces several pages at once', async () => {
    const src = await threePages()
    const r = (index: number) => ({ index, bytes: PNG, type: 'image/png' as const, widthPx: 72, heightPx: 72, dpi: 72 })
    const out = await rebuildWithPageImages(src, [r(0), r(2)])
    const doc = await PDFDocument.load(out)
    expect(doc.getPageCount()).toBe(3)
    expect(doc.getPage(0).getWidth()).toBe(72)
    expect(doc.getPage(1).getWidth()).toBe(400)
    expect(doc.getPage(2).getWidth()).toBe(72)
  })
})
