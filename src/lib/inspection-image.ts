import { abortable } from './abortable'

// Read declared dimensions without allocating a bitmap. Only walk JPEG markers
// before the scan; an arbitrary byte pattern in compressed pixels isn't a tag.
export function imageDimensions(format: string, header: ArrayBuffer) {
  const view = new DataView(header)
  const length = view.byteLength
  const size = (width: number, height: number) => width > 0 && height > 0 ? { width, height } : undefined
  if (format === 'PNG' && length >= 33 && view.getUint32(8) === 13 && view.getUint32(12) === 0x49484452)
    return size(view.getUint32(16), view.getUint32(20))
  if (format === 'GIF' && length >= 13) return size(view.getUint16(6, true), view.getUint16(8, true))
  if (format === 'BMP' && length >= 26 && view.getUint32(14, true) >= 40)
    return size(view.getInt32(18, true), Math.abs(view.getInt32(22, true)))
  if (format === 'WebP' && length >= 30) {
    const kind = view.getUint32(12)
    if (kind === 0x56503858) { // VP8X
      const side = (at: number) => 1 + view.getUint16(at, true) + view.getUint8(at + 2) * 65536
      return size(side(24), side(27))
    }
    if (kind === 0x5650384c && view.getUint8(20) === 0x2f) { // VP8L
      const packed = view.getUint32(21, true)
      return size(1 + (packed & 0x3fff), 1 + ((packed >>> 14) & 0x3fff))
    }
    if (kind === 0x56503820 && (view.getUint32(22) & 0xffffff) === 0x9d012a)
      return size(view.getUint16(26, true) & 0x3fff, view.getUint16(28, true) & 0x3fff)
  }
  if (format !== 'JPEG') return
  for (let at = 2; at + 4 <= length;) {
    if (view.getUint8(at++) !== 0xff) break
    while (at + 3 <= length && view.getUint8(at) === 0xff) at++
    if (at + 3 > length) break
    const marker = view.getUint8(at++), bytes = view.getUint16(at)
    if (marker === 0xda || marker === 0xd9 || bytes < 2 || at + bytes > length) break
    if (marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker) && bytes >= 8)
      return size(view.getUint16(at + 5), view.getUint16(at + 3))
    at += bytes
  }
}

// Give exifr the bounded sample, never a File it can read further. Keep only
// the presence of a coordinate pair, including legitimate zero values.
export async function hasGps(header: ArrayBuffer, signal: AbortSignal) {
  const { gps } = await abortable(import('exifr'), signal)
  signal.throwIfAborted()
  const point = await abortable(gps(header), signal)
  return !!point && Number.isFinite(point.latitude) && Number.isFinite(point.longitude)
    && Math.abs(point.latitude) <= 90 && Math.abs(point.longitude) <= 180
}
