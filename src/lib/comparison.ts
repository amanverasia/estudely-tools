import { ValidationError } from './errors'

export function normalizeLines(text: string): string[] {
  const lines = text.replace(/\r\n?/g, '\n').split('\n').map(l => l.trimEnd())
  while (lines.length && lines[lines.length - 1] === '') lines.pop()
  return lines
}

export type TextDiffLine = { type: 'equal' | 'removed' | 'added'; text: string }

// Find the longest common subsequence of the differing middle. Bound the
// table even for very asymmetric pages. A long unmatched middle is shown
// as a deletion and an insertion rather than allocating a giant matrix.
export function diffLines(a: string[], b: string[]): TextDiffLine[] {
  const out: TextDiffLine[] = []
  let lo = 0
  while (lo < a.length && lo < b.length && a[lo] === b[lo]) lo++
  let hiA = a.length, hiB = b.length
  while (hiA > lo && hiB > lo && a[hiA - 1] === b[hiB - 1]) { hiA--; hiB-- }
  for (let i = 0; i < lo; i++) out.push({ type: 'equal', text: a[i]! })
  const rows = hiA - lo + 1, cols = hiB - lo + 1
  let i = lo, j = lo
  if (rows > 1 && cols > 1 && rows * cols <= 4_000_000) {
    // The common subsequence cannot be longer than the shorter side (≤ 2000).
    const dp = new Uint16Array(rows * cols)
    const at = (r: number, c: number) => (r - lo) * cols + c - lo
    for (let r = hiA - 1; r >= lo; r--) {
      for (let c = hiB - 1; c >= lo; c--) {
        const k = at(r, c)
        dp[k] = a[r] === b[c] ? dp[k + cols + 1]! + 1 : Math.max(dp[k + cols]!, dp[k + 1]!)
      }
    }
    while (i < hiA && j < hiB) {
      if (a[i] === b[j]) { out.push({ type: 'equal', text: a[i++]! }); j++ }
      else if (dp[at(i + 1, j)]! >= dp[at(i, j + 1)]!) out.push({ type: 'removed', text: a[i++]! })
      else out.push({ type: 'added', text: b[j++]! })
    }
  }
  while (i < hiA) out.push({ type: 'removed', text: a[i++]! })
  while (j < hiB) out.push({ type: 'added', text: b[j++]! })
  while (i < a.length) out.push({ type: 'equal', text: a[i++]! })
  return out
}

// Measure and optionally paint in a single pass. Pixels outside both pages
// are white padding, excluded from the union of the two page areas.
export function comparePixels(
  a: Uint8ClampedArray, aw: number, ah: number,
  b: Uint8ClampedArray, bw: number, bh: number,
  threshold: number, paint = false,
) {
  if (![aw, ah, bw, bh].every(n => Number.isInteger(n) && n > 0)) throw new ValidationError('An image size is not valid.')
  if (a.length < aw * ah * 4 || b.length < bw * bh * 4) throw new ValidationError('An image is shorter than its size says.')
  if (!(threshold >= 0 && threshold <= 255)) throw new ValidationError('Sensitivity must be between 0 and 255.')
  const width = Math.max(aw, bw), height = Math.max(ah, bh)
  const totalPixels = aw * ah + bw * bh - Math.min(aw, bw) * Math.min(ah, bh)
  const data = paint ? new Uint8ClampedArray(width * height * 4) : undefined
  let differentPixels = 0
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const inA = x < aw && y < ah, inB = x < bw && y < bh
      const ia = (y * aw + x) * 4, ib = (y * bw + x) * 4
      const diff = inA !== inB || (inA && Math.max(
        Math.abs(a[ia]! - b[ib]!), Math.abs(a[ia + 1]! - b[ib + 1]!), Math.abs(a[ia + 2]! - b[ib + 2]!),
      ) > threshold)
      if (diff) differentPixels++
      if (!data) continue
      const k = (y * width + x) * 4
      if (diff) data[k] = 255
      else {
        const gray = inA ? (a[ia]! + a[ia + 1]! + a[ia + 2]!) / 3 : 255
        data[k] = data[k + 1] = data[k + 2] = Math.round(gray * 0.35 + 255 * 0.65)
      }
      data[k + 3] = 255
    }
  }
  return { width, height, differentPixels, totalPixels, fraction: differentPixels / totalPixels, data }
}
