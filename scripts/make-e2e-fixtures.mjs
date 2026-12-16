// Generates e2e/fixtures/ (git-ignored). Plain .mjs on purpose: it runs before
// Playwright, outside the TypeScript build. Mirrors src/test/fixtures.ts and
// src/test/qpdf-node.ts.
import { PDFArray, PDFDocument, PDFHexString, PDFName, PDFString, StandardFonts, concatTransformationMatrix, degrees, drawObject, popGraphicsState, pushGraphicsState } from 'pdf-lib'
import createModule from '@neslinesli93/qpdf-wasm'
import { mkdir, writeFile, readFile, copyFile, readdir } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createRequire } from 'node:module'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const out = join(root, 'e2e', 'fixtures')
const MARKER = 'ESDY-LEAK-7f3a9c'

async function makePdf({ pages = 3, size = [595, 842], rotations = [], marker = false, label = 'Page', labels } = {}) {
  const doc = await PDFDocument.create()
  const font = await doc.embedFont(StandardFonts.Helvetica)
  for (let i = 0; i < pages; i++) {
    const p = doc.addPage(size)
    p.drawText(`${labels?.[i] ?? `${label} ${i + 1}`}${marker ? ` ${MARKER}` : ''}`, { x: 50, y: size[1] - 80, size: 24, font })
    if (rotations[i]) p.setRotation(degrees(rotations[i]))
  }
  if (marker) { doc.setTitle(MARKER); doc.setAuthor(MARKER) }
  return doc.save()
}

async function makeTable() {
  const doc = await PDFDocument.create()
  doc.setTitle(MARKER)
  const page = doc.addPage([500, 380])
  const rows = [['Item', 'Quantity', 'Unit'], ['Pencils', '12', 'box'], ['Paper', '4', 'ream'], ['=1+2', '1', 'test']]
  for (const [i, row] of rows.entries()) {
    row.forEach((cell, j) => page.drawText(cell, { x: 35 + 155 * j, y: 310 - 45 * i, size: 16 }))
  }
  return doc.save()
}

// Raster fixtures keep Indic OCR independent of the CI host's installed fonts.
async function makeLanguageScan(language) {
  const doc = await PDFDocument.create()
  const image = await doc.embedPng(await readFile(join(root, 'tests', 'fixtures', `scan-${language}.png`)))
  const { width, height } = image.scale(72 / 300)
  doc.addPage([width, height]).drawImage(image, { x: 0, y: 0, width, height })
  return doc.save()
}

// qpdf-wasm 0.3.0 ignores print/printErr; it binds console.* synchronously at
// factory start, so silence them for that window (same trick as qpdf-types.ts).
async function qpdf(input, args) {
  const { log, error } = console
  console.log = () => {}
  console.error = () => {}
  let q
  try { q = await createModule({ noInitialRun: true }) } finally { console.log = log; console.error = error }
  q.FS.writeFile('/in.pdf', input)
  let code
  try { code = q.callMain(args('/in.pdf', '/out.pdf')) } catch (e) { code = e?.status ?? 2 }
  if (code !== 0 && code !== 3) throw new Error(`qpdf failed (${code}): ${args('i', 'o').join(' ')}`)
  return q.FS.readFile('/out.pdf')
}

// Mirrors makeRichPdf / makeSignedLikePdf in src/test/fixtures.ts.
async function makeRich() {
  const doc = await PDFDocument.create()
  const font = await doc.embedFont(StandardFonts.Helvetica)
  const pages = [0, 1, 2].map(i => { const p = doc.addPage([300, 300]); p.drawText(`Rich ${i + 1}`, { x: 20, y: 260, size: 18, font }); return p })
  doc.getForm().createTextField('synthetic.field').addToPage(pages[0], { x: 20, y: 20, width: 120, height: 24 })
  const ctx = doc.context
  const web = ctx.register(ctx.obj({ Type: 'Annot', Subtype: 'Link', Rect: [20, 100, 120, 120], Border: [0, 0, 0], A: { Type: 'Action', S: 'URI', URI: PDFString.of('https://example.com/synthetic') } }))
  const jump = ctx.register(ctx.obj({ Type: 'Annot', Subtype: 'Link', Rect: [20, 130, 120, 150], Border: [0, 0, 0], Dest: [pages[2].ref, 'Fit'] }))
  const note = ctx.register(ctx.obj({ Type: 'Annot', Subtype: 'Text', Rect: [200, 200, 220, 220], Contents: PDFString.of('Synthetic note') }))
  const annots = pages[0].node.lookup(PDFName.of('Annots'), PDFArray)
  for (const r of [web, jump, note]) annots.push(r)
  return doc.save({ useObjectStreams: false })
}

// A field with an existing value, two bookmarked sections, a blank page and
// one attachment. The marker occurs in the document as well as the filename.
async function makeWorkspace() {
  const doc = await PDFDocument.create()
  doc.setTitle(MARKER)
  const first = doc.addPage([400, 500])
  doc.addPage([400, 500])
  const last = doc.addPage([400, 500])
  first.drawText('Introduction', { x: 24, y: 440 })
  last.drawText('Appendix', { x: 24, y: 440 })
  const form = doc.getForm()
  const name = form.createTextField('Full name')
  name.setText(MARKER)
  name.addToPage(first, { x: 24, y: 360, width: 320, height: 28 })
  form.createCheckBox('Confirmed').addToPage(first, { x: 24, y: 300, width: 20, height: 20 })
  const ctx = doc.context
  const outlines = ctx.register(ctx.obj({ Type: 'Outlines', Count: 2 }))
  const a = ctx.register(ctx.obj({ Parent: outlines, Title: PDFString.of('Introduction'), Dest: [first.ref, 'Fit'] }))
  const b = ctx.register(ctx.obj({ Parent: outlines, Title: PDFString.of('Appendix'), Dest: [last.ref, 'Fit'], Prev: a }))
  ctx.lookup(a).set(PDFName.of('Next'), b)
  ctx.lookup(outlines).set(PDFName.of('First'), a)
  ctx.lookup(outlines).set(PDFName.of('Last'), b)
  doc.catalog.set(PDFName.of('Outlines'), outlines)
  await doc.attach(new TextEncoder().encode(`Enclosed: ${MARKER}\n`), 'notes.txt', { mimeType: 'text/plain' })
  return doc.save()
}
async function makeSigned() {
  const doc = await PDFDocument.create()
  const page = doc.addPage([300, 300])
  const ctx = doc.context
  const sig = ctx.register(ctx.obj({ Type: 'Sig', Filter: 'Adobe.PPKLite', SubFilter: 'adbe.pkcs7.detached', ByteRange: [0, 10, 20, 10], Contents: PDFHexString.of('00'.repeat(16)) }))
  const field = ctx.register(ctx.obj({ Type: 'Annot', Subtype: 'Widget', FT: 'Sig', T: PDFString.of('Signature1'), Rect: [20, 20, 120, 60], F: 4, P: page.ref, V: sig }))
  page.node.set(PDFName.of('Annots'), ctx.obj([field]))
  doc.catalog.set(PDFName.of('AcroForm'), ctx.obj({ Fields: [field], SigFlags: 3 }))
  return doc.save({ useObjectStreams: false })
}

// One 3000 x 3000 pt page: at 150 dpi it is about 39 MP, over the 16.7 MP canvas cap.
async function makeHuge() {
  const doc = await PDFDocument.create()
  doc.addPage([3000, 3000])
  return doc.save()
}

// A non-embedded Japanese font with a predefined CMap (90ms-RKSJ-H): pdf.js has
// to fetch /pdfjs/cmaps/90ms-RKSJ-H.bcmap to draw it. Used for the "resource
// not loaded" path.
async function makeCmapPdf() {
  const doc = await PDFDocument.create()
  const page = doc.addPage([300, 200])
  const ctx = doc.context
  const cid = ctx.register(ctx.obj({
    Type: 'Font', Subtype: 'CIDFontType2', BaseFont: 'MS-Mincho',
    CIDSystemInfo: { Registry: PDFString.of('Adobe'), Ordering: PDFString.of('Japan1'), Supplement: 2 },
    DW: 1000,
  }))
  const font = ctx.register(ctx.obj({ Type: 'Font', Subtype: 'Type0', BaseFont: 'MS-Mincho', Encoding: '90ms-RKSJ-H', DescendantFonts: [cid] }))
  page.node.set(PDFName.of('Resources'), ctx.obj({ Font: { F1: font } }))
  // Shift-JIS bytes for two kana: 0x82A0 0x82A2
  const stream = ctx.stream('BT /F1 36 Tf 20 100 Td <82A082A2> Tj ET')
  page.node.set(PDFName.of('Contents'), ctx.register(stream))
  return doc.save()
}

// Image-heavy PDF for the compress tool: each page has text and an 800 x 600
// noisy gradient stored losslessly (Flate), which compresses badly, like a photo.
async function makePhotos({ marker = false } = {}) {
  const doc = await PDFDocument.create()
  const font = await doc.embedFont(StandardFonts.Helvetica)
  let seed = 7
  for (let i = 0; i < 2; i++) {
    const w = 800, h = 600
    const px = new Uint8Array(w * h * 3)
    for (let j = 0; j < px.length; j++) {
      seed = (seed * 1103515245 + 12345) >>> 0
      const p = Math.floor(j / 3)
      px[j] = ((((p % w) + Math.floor(p / w)) * 255) / (w + h) + (seed >>> 26) + (j % 3) * 40) & 0xff
    }
    const ref = doc.context.register(doc.context.flateStream(px, { Type: 'XObject', Subtype: 'Image', Width: w, Height: h, BitsPerComponent: 8, ColorSpace: 'DeviceRGB' }))
    const page = doc.addPage([595, 842])
    page.drawText(`Photo ${i + 1}${marker ? ` ${MARKER}` : ''}`, { x: 50, y: 780, size: 24, font })
    const name = page.node.newXObject('Im', ref)
    page.pushOperators(pushGraphicsState(), concatTransformationMatrix(480, 0, 0, 360, 50, 300), drawObject(name), popGraphicsState())
  }
  if (marker) { doc.setTitle(MARKER); doc.setAuthor(MARKER) }
  return doc.save()
}

// "Scanned" PDF for the OCR tool: every page is one greyscale picture of clear
// printed text and the PDF has no text at all. Drawn with @napi-rs/canvas
// (installed with pdfjs-dist) in Liberation Sans from pdf.js's own standard
// fonts, so the picture does not depend on the machine's fonts. 200 dpi, a
// little paper noise, no skew.
const SCAN_PAGES = [
  ['Searchable scanned page', 'The quick brown fox jumps over the lazy dog.', 'Invoice number 4821 is due on Monday.'],
  ['Second page of the scan', 'Hello from the synthetic fixture.'],
]
async function makeScan({ marker = false } = {}) {
  const require = createRequire(import.meta.url)
  const { createCanvas, GlobalFonts } = require('@napi-rs/canvas')
  GlobalFonts.registerFromPath(require.resolve('pdfjs-dist/standard_fonts/LiberationSans-Regular.ttf'), 'FixtureSans')
  const doc = await PDFDocument.create()
  const dpi = 200, wPt = 595, hPt = 842
  const W = Math.round((wPt / 72) * dpi), H = Math.round((hPt / 72) * dpi)
  let seed = 11
  for (const lines of SCAN_PAGES) {
    const c = createCanvas(W, H)
    const ctx = c.getContext('2d')
    ctx.fillStyle = '#f7f6f2'; ctx.fillRect(0, 0, W, H)
    // Sparse grey specks, like paper texture.
    for (let i = 0; i < 4000; i++) {
      seed = (seed * 1103515245 + 12345) >>> 0
      const x = seed % W
      seed = (seed * 1103515245 + 12345) >>> 0
      ctx.fillStyle = `rgba(0,0,0,${0.05 + (seed % 10) / 100})`; ctx.fillRect(x, seed % H, 2, 2)
    }
    ctx.fillStyle = '#1a1a1a'
    ctx.font = `${Math.round((14 / 72) * dpi)}px FixtureSans`
    const all = marker ? [...lines, 'Reference ESDY LEAK marker'] : lines
    all.forEach((t, i) => ctx.fillText(t, Math.round(dpi * 1), Math.round(dpi * (1.4 + i * 0.4))))
    const png = await doc.embedPng(c.toBuffer('image/png'))
    doc.addPage([wPt, hPt]).drawImage(png, { x: 0, y: 0, width: wPt, height: hPt })
  }
  if (marker) { doc.setTitle(MARKER); doc.setAuthor(MARKER) }
  return doc.save()
}

await mkdir(out, { recursive: true })
const w = (name, bytes) => writeFile(join(out, name), bytes)

await w('three-pages.pdf', await makePdf({ pages: 3 }))
await w('texty.pdf', await makePdf({ pages: 3, label: 'This page already has real selectable text' }))
await w('two-pages.pdf', await makePdf({ pages: 2, label: 'Second' }))
await w(`${MARKER}.pdf`, await makePdf({ pages: 3, marker: true }))
await w(`${MARKER}-duplicate.pdf`, await makePdf({ labels: ['First chapter', 'Appendix', 'First chapter'], marker: true }))
await w('inserted.pdf', await makePdf({ pages: 4, labels: ['Page 1', 'Inserted section', 'Page 2', 'Page 3'] }))
await w(`${MARKER}-table.pdf`, await makeTable())
const broken = await makePdf({ marker: true })
await w(`${MARKER}-damaged.pdf`, broken.subarray(0, Buffer.from(broken).lastIndexOf('startxref')))
for (const lang of ['hin', 'guj']) await w(`scan-${lang}.pdf`, await makeLanguageScan(lang))
await w('rotated.pdf', await makePdf({ pages: 2, rotations: [0, 90] }))
await w('encrypted.pdf', await qpdf(await makePdf({ pages: 2 }), (i, o) => ['--encrypt', `--user-password=${MARKER}-pw`, `--owner-password=${MARKER}-pw`, '--bits=256', '--', i, o]))
await w('encrypted-classic.pdf', await qpdf(await makePdf({ pages: 2 }), (i, o) => ['--object-streams=disable', '--encrypt', `--user-password=${MARKER}-pw`, `--owner-password=${MARKER}-pw`, '--bits=256', '--', i, o]))
await w('owner-only.pdf', await qpdf(await makePdf({ pages: 2 }), (i, o) => ['--encrypt', '--user-password=', '--owner-password=x', '--bits=256', '--', i, o]))
await w('rich.pdf', await makeRich())
await w(`${MARKER}-workspace.pdf`, await makeWorkspace())
await w('signed-like.pdf', await makeSigned())
await w('huge-page.pdf', await makeHuge())
await w('cmap-needed.pdf', await makeCmapPdf())
await w('photos.pdf', await makePhotos())
await w(`${MARKER}-photos.pdf`, await makePhotos({ marker: true }))
await w('scan.pdf', await makeScan())
await w(`${MARKER}-scan.pdf`, await makeScan({ marker: true }))
await w('not-a-pdf.pdf', new TextEncoder().encode('This is plain text, not a PDF.\n'))
await w('big-500p.pdf', await makePdf({ pages: 500, size: [300, 400], label: 'Huge page' }))
await w('big-100p.pdf', await makePdf({ pages: 100, label: 'Big page' }))

const src = join(root, 'tests', 'fixtures')
for (const f of await readdir(src)) if (/\.(jpe?g|png|heic)$/i.test(f)) await copyFile(join(src, f), join(out, f))
// Same PNG under a marker name, for the privacy run of images-to-pdf.
await copyFile(join(src, 'landscape.png'), join(out, `${MARKER}.png`))
console.log('e2e fixtures written to', out)
