import { describe, expect, it } from 'vitest'
import { normalizeImage } from './image'
import { jpegDensity, pngDensity } from './image-density'

const be = (n: number, bytes: number) => Array.from({ length: bytes }, (_, i) => (n >>> (8 * (bytes - 1 - i))) & 0xff)

// SOI + an Exif APP1 with XResolution (rational) and ResolutionUnit, big-endian.
function exifJpeg(x: number, unit: number): Uint8Array {
  const entry = (tag: number, type: number, count: number, value: number[]) => [...be(tag, 2), ...be(type, 2), ...be(count, 4), ...value]
  const tiff = [
    0x4d, 0x4d, 0, 42, ...be(8, 4), // header, IFD0 at 8
    ...be(2, 2),
    ...entry(0x011a, 5, 1, be(38, 4)), // XResolution -> offset 38 (after IFD0)
    ...entry(0x0128, 3, 1, [...be(unit, 2), 0, 0]),
    ...be(0, 4), // next IFD
    ...be(x, 4), ...be(1, 4), // 38: x / 1
  ]
  const body = [0x45, 0x78, 0x69, 0x66, 0, 0, ...tiff]
  return Uint8Array.from([0xff, 0xd8, 0xff, 0xe1, ...be(body.length + 2, 2), ...body, 0xff, 0xda, 0, 2])
}

function jfifJpeg(units: number, x: number): Uint8Array {
  return Uint8Array.from([0xff, 0xd8, 0xff, 0xe0, 0, 16, 0x4a, 0x46, 0x49, 0x46, 0, 1, 1, units, ...be(x, 2), ...be(x, 2), 0, 0, 0xff, 0xda, 0, 2])
}

function png(withPhys: number | null): Uint8Array {
  const chunk = (type: string, data: number[]) => [...be(data.length, 4), ...[...type].map(c => c.charCodeAt(0)), ...data, 0, 0, 0, 0]
  return Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a,
    ...chunk('IHDR', [...be(2, 4), ...be(2, 4), 8, 2, 0, 0, 0]),
    ...(withPhys === null ? [] : chunk('pHYs', [...be(withPhys, 4), ...be(withPhys, 4), 1])),
    ...chunk('IDAT', [0])])
}

describe('image density', () => {
  it('keeps print density and byte identity for buffered photos and scans', async () => {
    for (const bytes of [exifJpeg(300, 2), png(11811)]) {
      const direct = await normalizeImage(bytes)
      expect(direct.bytes).toBe(bytes)
      expect(direct.dpi).toBeCloseTo(300, 0)
    }
  })
  it('reads EXIF XResolution in inches and centimetres', () => {
    expect(jpegDensity(exifJpeg(300, 2))).toBe(300)
    expect(jpegDensity(exifJpeg(118, 3))).toBeCloseTo(299.7, 1)
  })
  it('reads JFIF density in dots per inch and per centimetre', () => {
    expect(jpegDensity(jfifJpeg(1, 200))).toBe(200)
    expect(jpegDensity(jfifJpeg(2, 118))).toBeCloseTo(299.7, 1)
    expect(jpegDensity(jfifJpeg(0, 1))).toBeNull() // aspect ratio only
  })
  it('treats 72, 96 and absurd values as not stored', () => {
    for (const v of [0, 1, 72, 96, 65535]) expect(jpegDensity(exifJpeg(v, 2))).toBeNull()
  })
  it('reads PNG pHYs (pixels per metre)', () => {
    expect(pngDensity(png(11811))).toBeCloseTo(300, 0)
    expect(pngDensity(png(2835))).toBeNull() // 72 dpi
    expect(pngDensity(png(null))).toBeNull()
  })
  it('never throws on junk', () => {
    expect(jpegDensity(new Uint8Array([1, 2, 3]))).toBeNull()
    expect(pngDensity(new Uint8Array(4))).toBeNull()
  })
})
