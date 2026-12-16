// node scripts/matte-benchmark.mjs (Node >=22.19). Pure local synthetic data.
import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { cpus } from 'node:os'
import { matte } from '../src/utilities/background-matte.ts'

const bytes = readFileSync(new URL('../public/models/matte.json', import.meta.url))
const model = JSON.parse(bytes.toString())
const options = { sample: 'border', tolerance: 12, enclosed: false, crisp: false }

// Held out from training: rasterised shapes with known coverage fields.
function fixture(width, height, scene, truth) {
  const pixels = new Uint8ClampedArray(width * height * 4)
  const fg = scene === 'near-match' ? [227, 225, 211] : [41, 85, 177]
  const radius = Math.min(width, height) * 0.34
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const i = y * width + x
      const u = x - width * 0.5, v = y - height * (scene === 'cropped' ? 0.79 : 0.5)
      let d = radius - Math.sqrt(u * u + (1.14 * v) ** 2)
      if (scene === 'strands' && u > 0 && u < width * 0.45)
        d = Math.max(d, 0.8 - Math.abs(v - 6 * Math.sin(u / 9)))
      const a = Math.max(0, Math.min(1, 0.5 + d / (scene === 'soft' ? 6 : 1.5)))
      if (truth) truth[i] = a
      const shade = scene === 'gradient' ? 34 * x / width - 27 * y / height + (17 * i % 7) - 3
        : scene === 'pattern' && (Math.floor(x / 18) + Math.floor(y / 18)) % 2 ? -100 : 0
      pixels[i * 4] = (234 + shade) * (1 - a) + fg[0] * a
      pixels[i * 4 + 1] = (231 + shade) * (1 - a) + fg[1] * a
      pixels[i * 4 + 2] = (218 + shade) * (1 - a) + fg[2] * a
      pixels[i * 4 + 3] = 255
    }
  }
  return { pixels, width, height, options, model }
}

function quality(scene, tolerance = 12) {
  const truth = new Float32Array(256 * 192)
  const input = fixture(256, 192, scene, truth)
  const result = matte({ ...input, options: { ...options, tolerance } })
  let error = 0, edgeError = 0, edges = 0, union = 0, intersection = 0
  for (const [i, expected] of truth.entries()) {
    const actual = result.error ? 0 : result.pixels[4 * i + 3] / 255
    const delta = Math.abs(expected - actual)
    error += delta
    if (expected > 0 && expected < 1) { edgeError += delta; edges++ }
    if (expected >= 0.5 || actual >= 0.5) union++
    if (expected >= 0.5 && actual >= 0.5) intersection++
  }
  return { scene, tolerance, MAE: (error / truth.length).toFixed(5), edgeMAE: (edgeError / edges).toFixed(4),
    IoU: (intersection / union).toFixed(4), error: result.error }
}

if (process.argv[2]) {
  const [w, h] = process.argv.slice(2).map(Number)
  const input = fixture(w, h, 'gradient')
  const start = performance.now()
  const result = matte(input)
  const ms = performance.now() - start
  if (result.error || result.fraction <= 0 || result.fraction >= 1) throw Error('Synthetic cutout failed')
  console.log(JSON.stringify({ ms, rss: process.resourceUsage().maxRSS / 1024 }))
} else {
  console.log(process.version, process.platform, process.arch, cpus()[0].model, bytes.length, 'bytes')
  console.table([...['plain', 'soft', 'strands', 'gradient', 'cropped', 'near-match', 'pattern'].map(s => quality(s)),
    quality('near-match', 4)])
  // A fresh process per trial: maxRSS is a process high-water mark.
  for (const [w, h] of [[768, 1024], [1920, 1080], [2048, 2048]]) {
    const trials = Array.from({ length: 5 }, () => JSON.parse(execFileSync(process.execPath,
      [process.argv[1], String(w), String(h)], { encoding: 'utf8' })))
    const times = trials.map(t => t.ms).sort((a, b) => a - b)
    console.log(`${w} × ${h}: median ${times[2].toFixed(1)} ms; max RSS ${Math.max(...trials.map(t => t.rss)).toFixed(1)} MiB`)
  }
}
