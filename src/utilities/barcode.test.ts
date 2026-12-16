import { Canvas } from '@napi-rs/canvas'
import { expect, it } from 'vitest'
import { readRetail } from './barcode'

// Fixed module strings, independent of the reader's run-length tables.
const ean13 = '101 0001101 0100111 0101111 0111101 0001001 0110011 01010 1000010 1000010 1000010 1110100 1000010 1100110 101'
const ean8 = '101 0001011 0101111 0111101 0110111 01010 1001110 1110010 1000100 1011100 101'
const upc = '101 0001101 0111101 0101111 0001101 0001101 0001101 01010 1101100 1110100 1100110 1011100 1001110 1101100 101'

function image(modules: string, turn = 0, scale = 3) {
  const bits = modules.replaceAll(' ', '')
  const side = Math.ceil((bits.length + 30) * scale)
  const canvas = new Canvas(side, side)
  const g = canvas.getContext('2d')
  g.fillStyle = '#e5e1dd'
  g.fillRect(0, 0, side, side)
  g.translate(side / 2, side / 2)
  g.rotate(turn * Math.PI / 2)
  g.fillStyle = '#222'
  for (const [i, bit] of [...bits].entries()) {
    if (bit === '1') g.fillRect((i - bits.length / 2) * scale, -side / 3, scale, side / 5)
  }
  return g.getImageData(0, 0, side, side)
}

it.each([0, 1, 2, 3])('reads off-centre retail symbols after %i quarter turns', turn => {
  expect(readRetail(image(ean13, turn))).toEqual({ format: 'EAN-13', value: '4006381333931' })
  expect(readRetail(image(ean8, turn))).toEqual({ format: 'EAN-8', value: '96385074' })
  expect(readRetail(image(upc, turn))).toEqual({ format: 'UPC-A', value: '036000291452' })
})

it('recognises a resampled code and rejects bad checksums, missing guards and blank space', () => {
  expect(readRetail(image(ean13, 0, 3.5))?.value).toBe('4006381333931')
  expect(readRetail(image(ean8.replace('1011100', '1001110')))).toBeUndefined()
  expect(readRetail(image(ean13.replace('01010 ', '00000 ')))).toBeUndefined()
  expect(readRetail(image('0'.repeat(100)))).toBeUndefined()
})
