import { estimateTilt, toGrayscale, type RgbaImage } from './scan-pixels'

// The display can be larger. Keep the evidence, including the projection
// profile used to estimate line tilt, independent of screen size and zoom.
export const SAMPLE_EDGE = 480
export type ScanFinding =
  | { kind: 'dark' | 'tilt' | 'blur' }
  | { kind: 'glare'; zone?: number }
  | { kind: 'edge'; side: 'Left edge' | 'Right edge' | 'Top edge' | 'Bottom edge'; zone: number }
export interface ScanAssessment { findings: ScanFinding[]; limited: boolean }

// Look for a clipped patch surrounded by dimmer paper, not merely a white
// background. Ignore the outside tiles: straightening adds white wedges.
function glare(gray: Uint8ClampedArray, w: number, h: number) {
  let strongest = 0.65, zone: number | undefined
  for (let row = 1; row < 8; row++) for (let col = 1; col < 8; col++) {
    const x0 = Math.floor(col * w / 9), x1 = Math.floor((col + 1) * w / 9)
    const y0 = Math.floor(row * h / 9), y1 = Math.floor((row + 1) * h / 9)
    let clipped = 0
    for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) {
      if (gray[y * w + x]! >= 251) clipped++
    }
    const share = clipped / ((x1 - x0) * (y1 - y0))
    if (share > strongest) {
      strongest = share
      zone = 3 * Math.floor(row / 3) + Math.floor(col / 3)
    }
  }
  return zone
}

// A sharp but faint stroke can have a smaller gradient than a blurry bold
// stroke. Compare the steepest step with the change across four pixels.
function strokes(gray: Uint8ClampedArray, w: number, h: number) {
  let count = 0, diffuse = 0
  function probe(i: number, step: number) {
    const span = Math.abs(gray[i]! - gray[i + 4 * step]!)
    if (span < 32) return
    count++
    for (let j = 0; j < 4; j++, i += step) {
      if (Math.abs(gray[i]! - gray[i + step]!) >= 0.53 * span) return
    }
    diffuse++
  }
  for (let y = 0; y < h - 4; y++) for (let x = 0; x < w - 4; x++) {
    probe(y * w + x, 1)
    probe(y * w + x, w)
  }
  return { count, diffuse }
}

// Prefer several marks broken by paper to a dark desk or a solid border.
// Return the third of each affected edge with the most ink, for the loupe.
function edges(gray: Uint8ClampedArray, w: number, h: number, ink: number, findings: ScanFinding[]) {
  for (const [side, start, step, inward, length, first, stride] of [
    ['Left edge', 0, w, 1, h, 0, 3], ['Right edge', w - 1, w, -1, h, 2, 3],
    ['Top edge', 0, 1, w, w, 0, 1], ['Bottom edge', (h - 1) * w, 1, -w, w, 6, 1],
  ] as const) {
    const band = Math.max(2, Math.round(Math.min(w, h) * 0.012))
    const thirds = [0, 0, 0]
    let marks = 0, runs = 0, previous = false
    for (let i = 0; i < length; i++) {
      let dark = false
      for (let d = 0; d < band; d++) if (gray[start + i * step + d * inward]! < ink) { dark = true; break }
      if (dark) {
        thirds[Math.floor(3 * i / length)]!++
        marks++
        if (!previous) runs++
      }
      previous = dark
    }
    if (runs >= 2 && marks >= 4 && marks < length * 0.45) {
      findings.push({ kind: 'edge', side, zone: first + stride * thirds.indexOf(Math.max(...thirds)) })
    }
  }
}

export function assessScan(image: RgbaImage): ScanAssessment {
  const { width: w, height: h } = image
  if (![w, h].every(v => Number.isInteger(v) && v > 0 && v <= SAMPLE_EDGE) || image.data.length !== w * h * 4)
    throw new Error('Invalid scan sample')
  const gray = toGrayscale(image), n = gray.length
  const histogram = new Uint32Array(256)
  let clipped = 0
  for (const v of gray) {
    histogram[v]!++
    if (v >= 251) clipped++
  }
  function percentile(fraction: number) {
    let remaining = n * fraction
    for (let i = 0; i < 256; i++) if ((remaining -= histogram[i]!) <= 0) return i
    return 255
  }
  const findings: ScanFinding[] = []
  const paper = percentile(0.75)
  if (paper < 115) findings.push({ kind: 'dark' })
  if (Math.min(w, h) < 48) return { findings, limited: true }
  if (clipped > n * 0.72 && percentile(0.005) >= 200 && percentile(0.025) <= 241) {
    findings.push({ kind: 'glare' })
  } else if (paper >= 150 && clipped > n * 0.008 && clipped < n * 0.4 && percentile(0.5) < 240) {
    const zone = glare(gray, w, h)
    if (zone !== undefined) findings.push({ kind: 'glare', zone })
  }
  const ink = Math.min(180, paper - 40)
  let marks = 0
  for (const v of gray) if (v < ink) marks++
  if (paper >= 115) edges(gray, w, h, ink, findings)
  // Sparse forms, very small previews and busy photographs lack enough
  // evidence to attribute soft edges or diagonal lines to a bad scan.
  if (marks < n * 0.008 || marks > n * 0.4) return { findings, limited: true }
  const { count, diffuse } = strokes(gray, w, h)
  if (count < n * 0.02) return { findings, limited: true }
  if (diffuse > count * 0.65) findings.push({ kind: 'blur' })
  const tilt = estimateTilt(gray, w, h, { maxTiltDeg: 15 })
  if (Math.abs(tilt.tiltDeg) >= 2 && tilt.score > tilt.baseScore * 1.3) findings.push({ kind: 'tilt' })
  return { findings, limited: false }
}
