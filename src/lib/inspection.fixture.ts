// Synthetic test-only APP1 segment with an IFD0 GPS pointer, N/E refs and
// two DMS triples. Keep the rest of the image decodable for browser handoffs.
export function gpsJpeg(jpeg: Uint8Array) {
  const tiff = Buffer.from(
    '49492a0008000000' +
    '010025880400010000001a00000000000000' +
    '040001000200020000004e000000020005000300000050000000' +
    '03000200020000004500000004000500030000006800000000000000' +
    '17000000010000001e000000010000000000000001000000' +
    '48000000010000002d000000010000000000000001000000', 'hex')
  const exif = Buffer.concat([Buffer.from('ffe10000457869660000', 'hex'), tiff])
  exif.writeUInt16BE(exif.length - 2, 2)
  return Buffer.concat([jpeg.subarray(0, 2), exif, jpeg.subarray(2)])
}
