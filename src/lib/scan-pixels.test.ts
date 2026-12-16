import { describe, expect, it } from 'vitest'
import {
  applyLevels, autoLevels, detectDocumentQuad, estimateTilt, finishScan, grayToRgba, orderQuad, otsuThreshold,
  processScan, quadOutputSize, removeSpecks, rotateImage, sharpenGray, thresholdGray, toGrayscale, warpPerspective,
  type Pt, type RgbaImage,
} from './scan-pixels'

const img = (w: number, h: number, fill: [number, number, number] = [255, 255, 255]): RgbaImage => {
  const data = new Uint8ClampedArray(w * h * 4)
  for (let i = 0; i < w * h; i++) { data[i * 4] = fill[0]; data[i * 4 + 1] = fill[1]; data[i * 4 + 2] = fill[2]; data[i * 4 + 3] = 255 }
  return { width: w, height: h, data }
}
const px = (im: RgbaImage, x: number, y: number) => im.data[(y * im.width + x) * 4]!
const dark = (im: RgbaImage, x: number, y: number, v = 0) => { const p = (y * im.width + x) * 4; im.data[p] = v; im.data[p + 1] = v; im.data[p + 2] = v }

// Horizontal text-like lines: dashes with gaps, like words.
function bars(w: number, h: number): RgbaImage {
  const im = img(w, h)
  for (let y = 24; y < h - 16; y += 22) {
    for (let x = 30; x < w - 40; x += 9) {
      for (let dy = 0; dy < 5; dy++) for (let dx = 0; dx < 6; dx++) if ((x / 9) % 3 !== 2) dark(im, x + dx, y + dy)
    }
  }
  return im
}

// The same lines, drawn rotated clockwise by degCW about the centre (independent of the code under test).
function rotatedBars(w: number, h: number, degCW: number): RgbaImage {
  const im = img(w, h)
  const a = (degCW * Math.PI) / 180, cos = Math.cos(a), sin = Math.sin(a)
  const cx = (w - 1) / 2, cy = (h - 1) / 2
  const stamp = (x: number, y: number) => { for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) { const X = Math.round(x + dx), Y = Math.round(y + dy); if (X >= 0 && Y >= 0 && X < w && Y < h) dark(im, X, Y) } }
  for (let y = 24; y < h - 16; y += 22) {
    for (let x = 30; x < w - 40; x += 2) {
      if ((x / 2 | 0) % 7 >= 5) continue
      const rx = x - cx, ry = y - cy
      stamp(cx + rx * cos - ry * sin, cy + rx * sin + ry * cos)
      stamp(cx + rx * cos - ry * sin, cy + rx * sin + ry * cos + 3)
    }
  }
  return im
}

describe('scan-pixels', () => {
  it('grayscale and Otsu', () => {
    const im = img(2, 1)
    im.data.set([255, 0, 0, 255, 0, 0, 255, 255])
    expect([...toGrayscale(im)]).toEqual([76, 29])
    const gray = new Uint8ClampedArray([10, 10, 10, 240, 240])
    expect(otsuThreshold(gray)).toBeGreaterThanOrEqual(10)
    expect(otsuThreshold(gray)).toBeLessThan(240)
  })

  it('rotates clockwise: top-centre goes to right-centre at 90°', () => {
    const im = img(3, 3)
    dark(im, 1, 0)
    const r90 = rotateImage(im, 90)
    expect(px(r90, 2, 1)).toBe(0)
    expect(px(r90, 1, 1)).toBe(255)
    const r180 = rotateImage(im, 180)
    expect(px(r180, 1, 2)).toBe(0)
    const wide = rotateImage(img(6, 2), 90)
    expect([wide.width, wide.height]).toEqual([2, 6])
  })

  it('estimates the tilt of lines drawn rotated, with the right sign', () => {
    const w = 420, h = 320
    expect(Math.abs(estimateTilt(toGrayscale(bars(w, h)), w, h, { maxTiltDeg: 10 }).tiltDeg)).toBeLessThan(0.75)
    const cw = estimateTilt(toGrayscale(rotatedBars(w, h, 3)), w, h, { maxTiltDeg: 10 })
    expect(cw.tiltDeg).toBeGreaterThan(2.25)
    expect(cw.tiltDeg).toBeLessThan(3.75)
    expect(cw.score).toBeGreaterThan(cw.baseScore)
    const ccw = estimateTilt(toGrayscale(rotatedBars(w, h, -2)), w, h, { maxTiltDeg: 10 })
    expect(ccw.tiltDeg).toBeLessThan(-1.25)
    expect(ccw.tiltDeg).toBeGreaterThan(-2.75)
  })

  it('finds a sideways page only when quarters are allowed', () => {
    const w = 360, h = 420
    const sideways = rotatedBars(w, h, 90)
    const withQ = estimateTilt(toGrayscale(sideways), w, h, { maxTiltDeg: 10, quarters: true })
    expect(Math.abs(withQ.tiltDeg - 90)).toBeLessThan(2)
    const withoutQ = estimateTilt(toGrayscale(sideways), w, h, { maxTiltDeg: 10 })
    expect(Math.abs(withoutQ.tiltDeg)).toBeLessThan(10) // searched range only; its score stays poor
    expect(withoutQ.score).toBeLessThan(withQ.score)
  })

  it('straightens what it measured', () => {
    const w = 420, h = 320
    const skewed = rotatedBars(w, h, 4)
    const { tiltDeg } = estimateTilt(toGrayscale(skewed), w, h, { maxTiltDeg: 10 })
    const fixed = rotateImage(skewed, -tiltDeg)
    const after = estimateTilt(toGrayscale(fixed), fixed.width, fixed.height, { maxTiltDeg: 10 })
    expect(Math.abs(after.tiltDeg)).toBeLessThan(1)
  })

  it('measures the tilt of a 300 dpi A4 scan even when the projection is subsampled', () => {
    const w = 2480, h = 3508
    const gray = new Uint8ClampedArray(w * h).fill(255)
    for (let y = 350; y < h - 350; y += 75) {
      for (let x = 250; x < w - 250; x++) {
        if (x % 130 >= 94) continue
        const top = y + Math.round((x - w / 2) * Math.tan(3 * Math.PI / 180))
        for (let k = 0; k < 17; k++) gray[(top + k) * w + x] = 0
      }
    }
    const result = estimateTilt(gray, w, h, { maxTiltDeg: 20 })
    expect(Math.abs(result.tiltDeg - 3)).toBeLessThan(0.5)
  })

  it('reduces the sampling rate rather than clipping a page that grows past the pixel cap', () => {
    const image = bars(250, 160)
    const full = rotateImage(image, 35)
    const small = rotateImage(image, 35, 40000)
    expect(small.width * small.height).toBeLessThanOrEqual(40000)
    expect(small.scale).toBeLessThan(1)
    expect(Math.abs(small.width - full.width * small.scale)).toBeLessThan(1)
    expect(Math.abs(small.height - full.height * small.scale)).toBeLessThan(1)
  })

  it('warps a quad onto a rectangle', () => {
    const im = img(4, 4)
    dark(im, 1, 1, 0); dark(im, 2, 1, 80); dark(im, 1, 2, 160); dark(im, 2, 2, 240)
    const identity = warpPerspective(im, [{ x: 0, y: 0 }, { x: 3, y: 0 }, { x: 3, y: 3 }, { x: 0, y: 3 }], 4, 4)
    expect(px(identity, 1, 1)).toBe(0)
    expect(px(identity, 2, 2)).toBe(240)
    const inner = warpPerspective(im, [{ x: 1, y: 1 }, { x: 2, y: 1 }, { x: 2, y: 2 }, { x: 1, y: 2 }], 2, 2)
    expect(px(inner, 0, 0)).toBe(0)
    expect(px(inner, 1, 0)).toBe(80)
    expect(px(inner, 0, 1)).toBe(160)
    expect(px(inner, 1, 1)).toBe(240)
  })

  it('detects a bright sheet on a dark desk, straight and turned', () => {
    const inside = (pts: Pt[], x: number, y: number) => {
      let c = false
      for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
        const [xi, yi] = [pts[i]!.x, pts[i]!.y], [xj, yj] = [pts[j]!.x, pts[j]!.y]
        if ((yi > y) !== (yj > y) && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) c = !c
      }
      return c
    }
    const scene = (paper: Pt[]) => {
      const w = 400, h = 400, gray = new Uint8ClampedArray(w * h).fill(60)
      for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) if (inside(paper, x, y)) gray[y * w + x] = 230
      const im = grayToRgba(gray, w, h)
      // a few dark lines of "text" well inside the sheet
      for (let y = 140; y < 260; y += 24) for (let x = 120; x < 280; x += 8) for (let dy = 0; dy < 4; dy++) for (let dx = 0; dx < 5; dx++) dark(im, x + dx, y + dy, 30)
      return toGrayscale(im)
    }
    const expectCorners = (found: Pt[] | null, want: Pt[], wantW: number) => {
      expect(found).not.toBeNull()
      const ordered = orderQuad(want)
      found!.forEach((p, i) => {
        expect(Math.abs(p.x - ordered[i]!.x)).toBeLessThan(12)
        expect(Math.abs(p.y - ordered[i]!.y)).toBeLessThan(12)
      })
      const size = quadOutputSize(found!)
      expect(Math.abs(size.width - wantW)).toBeLessThan(24)
    }
    expectCorners(detectDocumentQuad(scene([{ x: 40, y: 40 }, { x: 360, y: 40 }, { x: 360, y: 360 }, { x: 40, y: 360 }]), 400, 400),
      [{ x: 40, y: 40 }, { x: 360, y: 40 }, { x: 360, y: 360 }, { x: 40, y: 360 }], 320)
    expectCorners(detectDocumentQuad(scene([{ x: 90, y: 30 }, { x: 360, y: 120 }, { x: 310, y: 370 }, { x: 40, y: 280 }]), 400, 400),
      [{ x: 90, y: 30 }, { x: 360, y: 120 }, { x: 310, y: 370 }, { x: 40, y: 280 }], 284)
  })

  it('finds no sheet on a blank or full frame', () => {
    expect(detectDocumentQuad(new Uint8ClampedArray(200 * 200).fill(255), 200, 200)).toBeNull()
    expect(detectDocumentQuad(new Uint8ClampedArray(200 * 200).fill(80), 200, 200)).toBeNull()
  })

  it('levels, specks, sharpening and threshold', () => {
    const gray = new Uint8ClampedArray([...Array(500).fill(50), ...Array(500).fill(200)])
    expect(autoLevels(gray)).toEqual({ black: 50, white: 200 })
    const flat = autoLevels(new Uint8ClampedArray(100).fill(128))
    expect(flat).toEqual({ black: 0, white: 255 })
    const leveled = applyLevels(grayToRgba(gray, 1000, 1), 50, 200)
    expect(px(leveled, 0, 0)).toBe(0)
    expect(px(leveled, 999, 0)).toBe(255)

    const speckled = new Uint8ClampedArray(9 * 9).fill(255)
    speckled[4 * 9 + 4] = 0 // isolated speck
    speckled[1 * 9 + 1] = 0; speckled[1 * 9 + 2] = 0 // a real pair
    const cleaned = removeSpecks(speckled, 9, 9)
    expect(cleaned[4 * 9 + 4]).toBe(255)
    expect(cleaned[1 * 9 + 1]).toBe(0)

    const sharp = sharpenGray(new Uint8ClampedArray([255, 255, 255, 255, 100, 255, 255, 255, 255]), 3, 3, 0.5)
    expect(sharp[4]).toBeLessThan(100)
    expect([...thresholdGray(new Uint8ClampedArray([0, 127, 128, 255]), 128)]).toEqual([0, 0, 255, 255])
  })

  it('finishScan: grey has equal channels, bw only black and white', () => {
    const im = img(20, 20, [200, 120, 60])
    for (let x = 4; x < 16; x++) dark(im, x, 10, 20)
    const grey = finishScan(im, 'grey', true)
    for (let p = 0; p < grey.data.length; p += 4) expect(grey.data[p]).toBe(grey.data[p + 1])
    const bw = finishScan(im, 'bw', true)
    const seen = new Set<number>()
    for (let p = 0; p < bw.data.length; p += 4) seen.add(bw.data[p]!)
    expect([...seen].every(v => v === 0 || v === 255)).toBe(true)
    const colour = finishScan(im, 'colour', false)
    expect(px(colour, 0, 0)).toBe(200)
  })
})

describe('scan corrections', () => {
  const photo = { kind: 'photo', perspective: 'full', look: 'colour', cleanup: false } as const
  const deskew = { kind: 'deskew', maxTiltDeg: 5, quarters: false, look: 'colour', cleanup: false } as const
  const frame = [{ x: 0, y: 0 }, { x: 1, y: 0 }, { x: 1, y: 1 }, { x: 0, y: 1 }]

  it('maps the four chosen corners from the oriented preview to the same pixels at any size', () => {
    for (const scale of [1, 4]) {
      const im = img(100 * scale + 1, 80 * scale + 1)
      const corners = [{ x: 0.2, y: 0.25 }, { x: 0.8, y: 0.125 }, { x: 0.9, y: 1 }, { x: 0, y: 0.75 }]
      corners.forEach(({ x, y }, i) => dark(im, x * (im.width - 1), y * (im.height - 1), i * 50))
      const out = processScan(im, { ...photo, perspective: 'auto', corners })!
      const right = out.width - 1, bottom = out.height - 1
      expect([px(out, 0, 0), px(out, right, 0), px(out, right, bottom), px(out, 0, bottom)]).toEqual([0, 50, 100, 150])
      expect(out.tiltDeg).toBe(0) // never rotate a second time after a manual crop
      const full = processScan(im, { ...photo, corners: frame })!
      expect([full.width, full.height]).toEqual([im.width, im.height])
      expect(full.data.every((v, i) => v === im.data[i])).toBe(true)
    }
  })

  it('rejects crossed, collapsed, out-of-range and malformed corners before warping', () => {
    for (const corners of [frame.slice(1), [frame[0]!, frame[2]!, frame[1]!, frame[3]!], frame.toReversed(),
      ...[{ x: 0.5, y: 0.5 }, { x: NaN, y: 0 }, { x: -1, y: 0 }, { x: 0.99999, y: 0 }].map(p => [p, ...frame.slice(1)])]) {
      expect(() => processScan(img(32, 24), { ...photo, corners })).toThrow(/corners/i)
    }
    expect(() => processScan({ ...img(4, 4), width: 999999 }, photo)).toThrow()
  })

  it('applies bounded brightness and contrast even on straight pages; zero still preserves the original PDF', () => {
    const im = img(16, 8, [40, 120, 220])
    expect(processScan(im, { ...deskew, contrast: 0, shadowRemoval: 0, brightness: 0 })).toBeNull()
    expect(processScan(im, { ...deskew, contrast: NaN, shadowRemoval: -1, brightness: Infinity })).toBeNull()
    const lighter = processScan(im, { ...deskew, brightness: 30 })!
    expect(lighter.data[0]).toBeGreaterThan(40)
    expect(lighter.data[2]).toBe(255)
    expect(lighter.data[3]).toBe(255)
    const contrast = processScan(im, { ...photo, contrast: 35 })!
    expect(contrast.data[0]).toBeLessThan(40)
    expect(contrast.data[2]).toBeGreaterThan(220)
    expect(processScan(im, { ...photo, brightness: 900 })!.data).toEqual(processScan(im, { ...photo, brightness: 100 })!.data)
    expect([...im.data.slice(0, 4)]).toEqual([40, 120, 220, 255])
  })

  it('lifts shadowed paper locally while retaining ink, colour and the original pixels', () => {
    const im = img(240, 128, [232, 222, 210])
    for (let y = 0; y < im.height; y++) for (let x = 0; x < im.width; x++) {
      if (x < 120) im.data.set([116, 111, 105, 255], (im.width * y + x) * 4)
      if (x % 16 < 10 && y % 20 < 4) dark(im, x, y, 12)
    }
    const lifted = processScan(im, { ...photo, shadowRemoval: 100 })!
    const partial = processScan(im, { ...photo, shadowRemoval: 50 })!
    expect(px(lifted, 36, 30)).toBeGreaterThan(215)
    expect(px(lifted, 196, 30)).toBe(232)
    expect(px(lifted, 36, 40)).toBeLessThan(40)
    expect(px(partial, 36, 30)).toBeGreaterThan(135)
    expect(px(partial, 36, 30)).toBeLessThan(px(lifted, 36, 30))
    const p = (im.width * 30 + 36) * 4
    expect(lifted.data[p + 1]!).toBeGreaterThan(lifted.data[p + 2]!)
    expect(px(im, 36, 30)).toBe(116)
    for (const look of ['grey', 'bw'] as const) {
      const out = processScan(im, { ...photo, look, cleanup: true, shadowRemoval: 100 })!
      expect(px(out, 36, 30)).toBeGreaterThan(220)
      expect(px(out, 36, 40)).toBeLessThan(32)
    }
  })

  it('keeps black-and-white output binary and lets brightness move faint ink across the split', () => {
    const im = img(100, 1)
    for (let x = 0; x < 100; x++) dark(im, x, 0, Math.round(255 * x / 99))
    const lighter = processScan(im, { ...photo, look: 'bw', brightness: 20, shadowRemoval: 10 })!
    const darker = processScan(im, { ...photo, look: 'bw', brightness: -20, shadowRemoval: 10 })!
    expect([...new Set(lighter.data)]).toEqual([0, 255])
    expect(px(lighter, 50, 0)).toBeGreaterThan(px(darker, 50, 0))
    const binary = img(20, 20)
    dark(binary, 10, 2)
    expect(px(processScan(binary, { ...photo, look: 'bw', brightness: 5 })!, 10, 2)).toBe(0)
  })
})
