// Rebuild the foreground coverage table. No photos or third-party weights.
import { mkdirSync, writeFileSync } from 'node:fs'

let seed = 0x4d415454
function random() {
  seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0
  return seed / 2 ** 32
}

const cells = Array.from({ length: 17 }, () => Array.from({ length: 33 }, () => ({ sum: 0, n: 0 })))
const byte = x => Math.max(0, Math.min(255, Math.round(x)))
for (let i = 0; i < 1_200_000; i++) {
  // A noisy flat swatch, a solid object, or a mixed edge within reach
  // of the solid colour. Include near-matches as well as high contrast.
  const flat = i % 4 < 2
  const coverage = flat ? 0 : i % 4 === 2 ? 1 : random()
  const range = random() < 0.5 ? 8 + 40 * random() : 255
  const noise = 3 + 11 * random()
  let diff = 0, solid = 0
  for (let channel = 0; channel < 3; channel++) {
    const bg = byte(random() * 255)
    const fg = byte(bg + (random() * 2 - 1) * range)
    const sample = byte(bg + coverage * (fg - bg) + noise * (random() - random()))
    diff += (sample - bg) ** 2
    solid += (fg - bg) ** 2
  }
  const distance = Math.sqrt(diff / 3)
  const peak = Math.max(1, distance, flat ? noise * random() : Math.sqrt(solid / 3))
  const cell = cells[Math.min(Math.round(distance), 16)][Math.round(distance * 32 / peak)]
  cell.n++
  cell.sum += coverage
}

// Estimate E[coverage | distance, distance / local peak]. Light shrinkage
// towards the linear mixing ratio also defines the unobserved cells.
const alpha = cells.map(row => row.map(({ n, sum }, ratio) =>
  byte(255 * (sum + 16 * ratio / 32) / (n + 16))))
const directory = new URL('../public/models/', import.meta.url)
mkdirSync(directory, { recursive: true })
writeFileSync(new URL('matte.json', directory),
  `{"version":1,"alpha":[\n${alpha.map(row => JSON.stringify(row)).join(',\n')}\n]}\n`)
