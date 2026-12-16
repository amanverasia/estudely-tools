import { readFileSync } from 'node:fs'
import { expect, it } from 'vitest'
import { type MatteModel, type MatteOptions, matte, matteSize } from './background-matte'

const model: MatteModel = JSON.parse(readFileSync(new URL('../../public/models/matte.json', import.meta.url), 'utf8'))
const defaults: MatteOptions = { sample: 'border', tolerance: 12, enclosed: false, crisp: false }
const width = 64, height = 48
type RGB = [number, number, number, number?]
const fg: RGB = [25, 68, 149], bg: RGB = [245, 232, 210]
type Scene = (x: number, y: number) => RGB
function raster(scene: Scene) {
  const pixels = new Uint8ClampedArray(width * height * 4)
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const [r, g, b, a = 255] = scene(x, y)
    pixels.set([r, g, b, a], (y * width + x) * 4)
  }
  return { pixels, width, height, options: defaults, model }
}
function cutout(scene: Scene, options: Partial<MatteOptions> = {}) {
  const result = matte({ ...raster(scene), options: { ...defaults, ...options } })
  if ('error' in result) throw Error(result.error)
  return (x: number, y: number) => {
    const i = (y * width + x) * 4
    return [...result.pixels.slice(i, i + 4)]
  }
}
function blend(a: number): RGB {
  return [0, 1, 2].map(i => bg[i]! * (1 - a) + fg[i]! * a) as RGB
}

it('recovers a subpixel coverage ramp and unmixed colour, with an optional hard cut', () => {
  const edge = [0, 0.125, 0.25, 0.5, 0.75, 0.875, 1]
  const scene: Scene = (x, y) => y < 8 || y > 40 || x < 12 || x > 52 ? bg : blend(edge[x - 12] ?? 1)
  const natural = cutout(scene), crisp = cutout(scene, { crisp: true })
  for (const [i, expected] of edge.entries()) {
    const pixel = natural(12 + i, 24)
    expect(Math.abs(pixel[3]! / 255 - expected)).toBeLessThan(0.045)
    expect([0, 255]).toContain(crisp(12 + i, 24)[3])
  }
  // Reapplying transparency to the original mixed colour would leave a pale halo.
  for (const c of [0, 1, 2]) expect(Math.abs(natural(15, 24)[c]! - fg[c]!)).toBeLessThan(6)
  expect(natural(5, 24)).toEqual([0, 0, 0, 0])
  expect(natural(27, 24)).toEqual([...fg, 255])
})

it('removes a noisy two-axis gradient but keeps a subject touching the bottom and a one-pixel strand', () => {
  const subject = (x: number, y: number) => (x >= 24 && x < 40 && y >= 15) || (y > 6 && y <= 16 && x === y + 10)
  const pixel = cutout((x, y) => {
    if (subject(x, y)) return fg
    const noise = ((x * 29 + y * 43) % 3) - 1
    return [165 + x / 2 + y / 4 + noise, 144 - y / 2 + noise, 130 + x / 3 - y + noise]
  })
  let alphaError = 0
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++)
    alphaError += Math.abs(pixel(x, y)[3]! / 255 - Number(subject(x, y)))
  expect(alphaError).toBeLessThan(1)
  expect(pixel(20, 10)).toEqual([...fg, 255])
  expect(pixel(30, 47)).toEqual([...fg, 255])
})

it('protects enclosed matching patches unless requested and never increases input opacity', () => {
  const scene: Scene = (x, y) => {
    if (x < 9 || y < 8 || x >= 50 || y >= 39 || (x > 18 && y > 14 && x < 34 && y < 30)) return bg
    if (x === 41 && y === 28) return [25, 68, 149, 91]
    if (x === 44 && y === 28) return [35, 77, 155, 0]
    return fg
  }
  const connected = cutout(scene), enclosed = cutout(scene, { enclosed: true })
  expect(connected(27, 21)).toEqual([...bg, 255])
  expect(enclosed(27, 21)).toEqual([0, 0, 0, 0])
  for (const sample of [connected, enclosed]) {
    expect(sample(41, 28)[3]).toBe(91)
    expect(sample(44, 28)).toEqual([0, 0, 0, 0])
  }
})

it('can recover a near-match with lower tolerance and a misidentified frame with a corner sample', () => {
  const low: Scene = (x, y) => x > 10 && x < 50 && y > 8 && y < 36 ? [239, 226, 204] : bg
  expect(cutout(low)(20, 20)[3]).toBeLessThan(128)
  expect(cutout(low, { tolerance: 4 })(20, 20)[3]).toBe(255)
  const crowded: Scene = (x, y) => x + y < 23 ? bg : fg
  const recovered = cutout(crowded, { sample: 'tl' })
  expect(recovered(0, 0)[3]).toBe(0)
  expect(recovered(22, 13)[3]).toBe(255)
})

it('distinguishes a blank image, a missing opaque sample and a malformed buffer', () => {
  expect(matte(raster(() => bg))).toEqual({ error: 'empty' })
  expect(matte(raster(() => [255, 0, 0, 0]))).toEqual({ error: 'sample' })
  expect(matte({ ...raster(() => fg), height: 3000 })).toEqual({ error: 'failed' })
})

it('bounds output area and side length before allocating worker scratch space', () => {
  expect(matteSize(4000, 4000)).toEqual({ width: 2048, height: 2048 })
  expect(matteSize(16000, 500)).toEqual({ width: 4096, height: 128 })
  expect(matteSize(601, 917)).toEqual({ width: 601, height: 917 })
})
