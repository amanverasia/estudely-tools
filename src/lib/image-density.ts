// Print size stored in an image, in pixels per inch, or null when the file says
// nothing useful. Used by Images to PDF so a 300 dpi scan becomes a letter-size
// page instead of a poster. Reads JPEG EXIF / JFIF and PNG pHYs only; never throws.

// 72 and 96 are what software writes when it has no real print size, so they
// are treated as "not stored" (the page is then sized at 96 px per inch).
const UNSPECIFIED = new Set([72, 96])
const clean = (dpi: number): number | null => {
  const r = Math.round(dpi)
  return Number.isFinite(dpi) && dpi >= 30 && dpi <= 2400 && !UNSPECIFIED.has(r) ? dpi : null
}

export function jpegDensity(b: Uint8Array): number | null {
  const dv = new DataView(b.buffer, b.byteOffset, b.byteLength)
  if (b.length < 4 || dv.getUint16(0) !== 0xffd8) return null
  let exif: number | null = null, jfif: number | null = null
  let off = 2
  while (off + 4 <= b.length) {
    const marker = dv.getUint16(off)
    const len = dv.getUint16(off + 2)
    if ((marker & 0xff00) !== 0xff00 || len < 2) break
    if (marker === 0xffe0 && off + 16 <= b.length && dv.getUint32(off + 4) === 0x4a464946 && b[off + 8] === 0) { // "JFIF\0"
      const units = b[off + 11]!, x = dv.getUint16(off + 12)
      if (units === 1) jfif = clean(x)
      else if (units === 2) jfif = clean(x * 2.54)
    }
    if (marker === 0xffe1 && off + 10 <= b.length && dv.getUint32(off + 4) === 0x45786966) exif = exifDensity(dv, off + 10, b.length)
    if (marker === 0xffda) break
    off += 2 + len
  }
  return exif ?? jfif
}

function exifDensity(dv: DataView, tiff: number, end: number): number | null {
  if (tiff + 8 > end) return null
  const le = dv.getUint16(tiff) === 0x4949
  const ifd = tiff + dv.getUint32(tiff + 4, le)
  if (ifd + 2 > end) return null
  const n = dv.getUint16(ifd, le)
  let x: number | null = null, unit = 2
  for (let i = 0; i < n; i++) {
    const e = ifd + 2 + i * 12
    if (e + 12 > end) return null
    const tag = dv.getUint16(e, le)
    if (tag === 0x011a) {
      const at = tiff + dv.getUint32(e + 8, le)
      if (at + 8 <= end) { const den = dv.getUint32(at + 4, le); x = den ? dv.getUint32(at, le) / den : null }
    } else if (tag === 0x0128) unit = dv.getUint16(e + 8, le)
  }
  if (x === null) return null
  return unit === 2 ? clean(x) : unit === 3 ? clean(x * 2.54) : null
}

export function pngDensity(b: Uint8Array): number | null {
  const dv = new DataView(b.buffer, b.byteOffset, b.byteLength)
  let off = 8
  while (off + 12 <= b.length) {
    const len = dv.getUint32(off)
    const type = dv.getUint32(off + 4)
    if (type === 0x70485973 && off + 8 + 9 <= b.length) { // "pHYs"
      return dv.getUint8(off + 16) === 1 ? clean(dv.getUint32(off + 8) * 0.0254) : null // unit 1 = metre
    }
    if (type === 0x49444154) return null // IDAT: pHYs must come first
    off += 12 + len
  }
  return null
}
