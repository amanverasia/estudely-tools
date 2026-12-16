// Reverses PNG row predictors (DecodeParms /Predictor >= 10) for 8-bit samples.
export function unpredictPng(data: Uint8Array, width: number, comps: number, height: number): Uint8Array | null {
  const row = width * comps
  if (data.length < (row + 1) * height) return null
  const out = new Uint8Array(row * height)
  for (let y = 0; y < height; y++) {
    const type = data[y * (row + 1)]!
    const src = y * (row + 1) + 1, dst = y * row, up = dst - row
    for (let x = 0; x < row; x++) {
      const raw = data[src + x]!
      const a = x >= comps ? out[dst + x - comps]! : 0
      const b = y > 0 ? out[up + x]! : 0
      const c = x >= comps && y > 0 ? out[up + x - comps]! : 0
      let p: number
      switch (type) {
        case 0: p = 0; break
        case 1: p = a; break
        case 2: p = b; break
        case 3: p = (a + b) >> 1; break
        case 4: { const q = a + b - c, pa = Math.abs(q - a), pb = Math.abs(q - b), pc = Math.abs(q - c); p = pa <= pb && pa <= pc ? a : pb <= pc ? b : c; break }
        default: return null
      }
      out[dst + x] = (raw + p) & 0xff
    }
  }
  return out
}
