// Generates large, image-heavy SYNTHETIC PDFs into e2e/fixtures-stress/ (git-ignored)
// for the opt-in stress specs (`npm run e2e:stress`). Pages hold incompressible
// pseudo-random RGB images, so file size is predictable. No real documents.
// Usage: node scripts/make-stress-fixtures.mjs [--force]
import { PDFDocument, StandardFonts, pushGraphicsState, popGraphicsState, concatTransformationMatrix, drawObject } from 'pdf-lib'
import { zlibSync } from 'fflate'
import { randomBytes } from 'node:crypto'
import { mkdir, stat, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const out = join(dirname(fileURLToPath(import.meta.url)), '..', 'e2e', 'fixtures-stress')
const force = process.argv.includes('--force')
await mkdir(out, { recursive: true })

// pages x (px x px RGB noise). Raw size per page = px*px*3 bytes (stored, so ~ the same in the PDF).
async function makeNoisePdf({ pages, px, label }) {
  const doc = await PDFDocument.create()
  const font = await doc.embedFont(StandardFonts.Helvetica)
  for (let i = 0; i < pages; i++) {
    const data = zlibSync(new Uint8Array(randomBytes(px * px * 3)), { level: 0 })
    const stream = doc.context.stream(data, { Type: 'XObject', Subtype: 'Image', Width: px, Height: px, ColorSpace: 'DeviceRGB', BitsPerComponent: 8, Filter: 'FlateDecode' })
    const ref = doc.context.register(stream)
    const page = doc.addPage([612, 792])
    const name = page.node.newXObject(`Im${i}`, ref)
    page.drawText(`${label} ${i + 1}`, { x: 40, y: 760, size: 14, font })
    page.pushOperators(pushGraphicsState(), concatTransformationMatrix(532, 0, 0, 532, 40, 60), drawObject(name), popGraphicsState())
  }
  return doc.save({ useObjectStreams: false })
}

const fixtures = [
  { name: 'stress-image-30mb.pdf', pages: 10, px: 1000, label: 'Image page' },     // ~30 MB
  { name: 'stress-image-120mb.pdf', pages: 40, px: 1000, label: 'Image page' },    // ~120 MB
  { name: 'stress-image-250mb.pdf', pages: 83, px: 1000, label: 'Image page' },    // ~250 MB, over the 200 MiB warning
]
for (const f of fixtures) {
  const path = join(out, f.name)
  if (!force && (await stat(path).catch(() => null))) { console.log('exists', f.name); continue }
  const bytes = await makeNoisePdf(f)
  await writeFile(path, bytes)
  console.log(f.name, (bytes.length / 1048576).toFixed(1), 'MiB')
}
