// jpegOrientation reads the EXIF Orientation tag (1–8) from a JPEG's APP1
// segment. Anything unexpected returns 1 (no rotation) rather than throwing.
export function jpegOrientation(b: Uint8Array): number {
  const dv = new DataView(b.buffer, b.byteOffset, b.byteLength)
  if (b.length < 4 || dv.getUint16(0) !== 0xffd8) return 1
  let off = 2
  while (off + 4 <= b.length) {
    const marker = dv.getUint16(off)
    const len = dv.getUint16(off + 2)
    if ((marker & 0xff00) !== 0xff00 || len < 2) return 1
    if (marker === 0xffe1 && off + 10 <= b.length && dv.getUint32(off + 4) === 0x45786966) { // "Exif"
      const tiff = off + 10
      if (tiff + 8 > b.length) return 1
      const le = dv.getUint16(tiff) === 0x4949
      const ifd = tiff + dv.getUint32(tiff + 4, le)
      if (ifd + 2 > b.length) return 1
      const n = dv.getUint16(ifd, le)
      for (let i = 0; i < n; i++) {
        const e = ifd + 2 + i * 12
        if (e + 12 > b.length) return 1
        if (dv.getUint16(e, le) === 0x0112) {
          const v = dv.getUint16(e + 8, le)
          return v >= 1 && v <= 8 ? v : 1
        }
      }
      return 1
    }
    if (marker === 0xffda) return 1 // start of scan: no more metadata
    off += 2 + len
  }
  return 1
}

/**
 * The canvas transform [a, b, c, d, e, f] that turns a picture the browser has already rotated by its
 * EXIF orientation (1-8) back into the pixels as stored in the file, for a stored picture w x h.
 * PDF viewers ignore EXIF, so a re-saved image must keep the stored layout. Checked in Chromium,
 * Firefox and WebKit against the unrotated original (orientation 4 is a vertical mirror; the others
 * were told apart by a picture that is not symmetric).
 */
export function undoOrientation(orientation: number, w: number, h: number): [number, number, number, number, number, number] {
  switch (orientation) {
    case 2: return [-1, 0, 0, 1, w, 0]
    case 3: return [-1, 0, 0, -1, w, h]
    case 4: return [1, 0, 0, -1, 0, h]
    case 5: return [0, 1, 1, 0, 0, 0]
    case 6: return [0, -1, 1, 0, 0, h]
    case 7: return [0, -1, -1, 0, w, h]
    case 8: return [0, 1, -1, 0, w, 0]
    default: return [1, 0, 0, 1, 0, 0]
  }
}

/** Orientations 5 to 8 turn the picture a quarter, which swaps its width and height. */
export const swapsAxes = (orientation: number): boolean => orientation >= 5 && orientation <= 8
