import { PDFArray, PDFBool, PDFDict, PDFName, PDFNumber, PDFRawStream, PDFRef, type PDFDocument, type PDFObject } from 'pdf-lib'
import { unzlibSync } from 'fflate'
import { jpegOrientation } from './jpeg'
import { loadPdf } from './pdf-ops'
import { userUnit } from './pdf-stamp'

// Compression, step 1: re-save raster images as JPEG at a chosen quality, and
// scale down images larger than a full page at the chosen resolution. Text,
// fonts, vector drawings, forms and annotations are not touched. Decoding and
// encoding go through an injected ImageCodec (canvas in the browser worker, a
// fake in Node tests). An image is replaced only when the new JPEG is smaller.
// Step 2 (qpdf object-stream / Flate rewrite) is optimizePdf in qpdf-ops.ts.

export interface CompressOptions { grayscale?: boolean; quality: number; maxDpi: number /* 0 = keep resolution */ }
export type SourceImage =
  | { kind: 'jpeg'; bytes: Uint8Array; width: number; height: number; orientation: number /* EXIF 1-8 */ }
  | { kind: 'rgba'; data: Uint8ClampedArray; width: number; height: number }
export interface Recoded { jpeg: Uint8Array; width: number; height: number }
export interface ImageCodec { recode(src: SourceImage, o: { grayscale?: boolean; quality: number; width: number; height: number }): Promise<Recoded | null> }
// Why images were not re-saved, for the result note. `images` counts every image
// except soft masks; the skip counts and notSmaller add up to images - replaced.
export interface CompressStats {
  images: number; replaced: number
  masked: number; tooLarge: number; unsupported: number; notSmaller: number
  scaledTo: number | null /* dpi cap that actually shrank at least one image */
}
export interface CompressResult { bytes: Uint8Array; replaced: number; candidates: number; stats: CompressStats }

// 16,777,216 px: the smallest canvas area limit among the target browsers (Safari).
export const MAX_IMAGE_PIXELS = 4096 * 4096
// The pixel limit alone would still admit a canvas millions of pixels wide.
export function fitsImageCanvas(width: number, height: number): boolean {
  return Number.isInteger(width) && Number.isInteger(height) && width > 0 && height > 0
    && Math.max(width, height) <= 16_384 && width * height <= MAX_IMAGE_PIXELS
}
// A JPEG bigger than that can still be decoded straight to a smaller size (createImageBitmap
// resizeWidth/Height), as long as the size it is written at fits the canvas limit. Above this
// many pixels even the decoder is not tried.
export const MAX_DECODE_PIXELS = 100_000_000
const MIN_STREAM_BYTES = 512

const N = (s: string) => PDFName.of(s)

function filters(d: PDFDict, doc: PDFDocument): string[] | null {
  const f = doc.context.lookup(d.get(N('Filter')))
  if (f instanceof PDFName) return [f.decodeText()]
  if (f instanceof PDFArray) {
    const out: string[] = []
    for (let i = 0; i < f.size(); i++) { const x = f.lookup(i); if (!(x instanceof PDFName)) return null; out.push(x.decodeText()) }
    return out
  }
  return f === undefined ? [] : null
}

// Components of a colour space the canvas can reproduce: DeviceGray/RGB, or ICCBased with N 1 or 3.
function components(cs: PDFObject | undefined, doc: PDFDocument): 1 | 3 | null {
  const v = doc.context.lookup(cs)
  if (v instanceof PDFName) return v === N('DeviceRGB') ? 3 : v === N('DeviceGray') ? 1 : null
  if (v instanceof PDFArray && v.size() === 2 && v.lookup(0) === N('ICCBased')) {
    const s = v.lookup(1)
    const n = s instanceof PDFRawStream ? s.dict.lookup(N('N')) : undefined
    return n instanceof PDFNumber && (n.asNumber() === 1 || n.asNumber() === 3) ? (n.asNumber() as 1 | 3) : null
  }
  return null
}

// ICCBased with a profile that is not sRGB (the profile's description names it).
function isProfiled(cs: PDFObject | undefined, doc: PDFDocument): boolean {
  const v = doc.context.lookup(cs)
  if (!(v instanceof PDFArray) || v.lookup(0) !== N('ICCBased')) return false
  const s = v.lookup(1)
  if (!(s instanceof PDFRawStream)) return true
  let bytes = s.contents
  try {
    if (s.dict.lookup(N('Filter')) === N('FlateDecode')) bytes = unzlibSync(bytes, { out: new Uint8Array(64 * 1024) })
  } catch { return true }
  return !new TextDecoder('latin1').decode(bytes.subarray(0, 1024)).includes('sRGB')
}

const num = (d: PDFDict, k: string): number | undefined => { const v = d.lookup(N(k)); return v instanceof PDFNumber ? v.asNumber() : undefined }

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

export function toRgba(samples: Uint8Array, width: number, height: number, comps: 1 | 3): Uint8ClampedArray {
  const px = width * height
  const out = new Uint8ClampedArray(px * 4)
  for (let i = 0, s = 0, d = 0; i < px; i++, d += 4) {
    if (comps === 1) { const g = samples[s++]!; out[d] = out[d + 1] = out[d + 2] = g }
    else { out[d] = samples[s++]!; out[d + 1] = samples[s++]!; out[d + 2] = samples[s++]! }
    out[d + 3] = 255
  }
  return out
}

// Target size: no larger than a full page of the document's largest side (in points, UserUnit applied) at maxDpi.
export function targetSize(w: number, h: number, maxSidePt: number, maxDpi: number): { width: number; height: number } {
  if (!maxDpi) return { width: w, height: h }
  const cap = Math.max(1, Math.ceil((maxSidePt / 72) * maxDpi))
  const long = Math.max(w, h)
  if (long <= cap) return { width: w, height: h }
  const s = cap / long
  return { width: Math.max(1, Math.round(w * s)), height: Math.max(1, Math.round(h * s)) }
}

interface Candidate { ref: PDFRef; stream: PDFRawStream; comps: 1 | 3; kind: 'jpeg' | 'flate'; width: number; height: number; orientation: number }

interface Found { list: Candidate[]; images: number; masked: number; tooLarge: number; unsupported: number }

function candidates(doc: PDFDocument): Found {
  const all = doc.context.enumerateIndirectObjects()
  // Soft masks and stencil masks are referenced by other images; they stay as they are.
  const masks = new Set<string>()
  for (const [, o] of all) {
    if (!(o instanceof PDFRawStream) || o.dict.get(N('Subtype')) !== N('Image')) continue
    for (const k of ['SMask', 'Mask']) { const r = o.dict.get(N(k)); if (r instanceof PDFRef) masks.add(r.toString()) }
  }
  const found: Found = { list: [], images: 0, masked: 0, tooLarge: 0, unsupported: 0 }
  const out = found.list
  for (const [ref, o] of all) {
    if (!(o instanceof PDFRawStream) || masks.has(ref.toString())) continue
    const d = o.dict
    if (d.lookup(N('Subtype')) !== N('Image')) continue
    found.images++
    // The image and its mask must keep the same size (PDF 32000, 8.9.5.3), and the mask is
    // not rescaled here, so any image that has one is left exactly as it is.
    if (d.has(N('SMask')) || d.has(N('Mask'))) { found.masked++; continue }
    if (d.lookup(N('ImageMask')) === PDFBool.True || d.has(N('Decode'))) { found.unsupported++; continue }
    if (num(d, 'BitsPerComponent') !== 8 || o.contents.length < MIN_STREAM_BYTES) { found.unsupported++; continue }
    const width = num(d, 'Width'), height = num(d, 'Height')
    if (!width || !height || width < 0 || height < 0 || !Number.isInteger(width) || !Number.isInteger(height)) { found.unsupported++; continue }
    if (width * height > MAX_DECODE_PIXELS) { found.tooLarge++; continue }
    const comps = components(d.get(N('ColorSpace')), doc)
    const f = filters(d, doc)
    if (!comps || !f || f.length !== 1 || isProfiled(d.get(N('ColorSpace')), doc)) { found.unsupported++; continue }
    if (f[0] === 'DCTDecode') {
      // PDF viewers ignore EXIF but the browser's decoder applies it: the codec turns the picture back
      // to its stored layout (see undoOrientation), so a phone photo can be re-saved like any other.
      out.push({ ref, stream: o, comps, kind: 'jpeg', width, height, orientation: jpegOrientation(o.contents) })
    } else if (f[0] === 'FlateDecode') {
      const p = doc.context.lookup(d.get(N('DecodeParms')))
      if (p !== undefined && !(p instanceof PDFDict)) { found.unsupported++; continue }
      if (p instanceof PDFDict) {
        const pred = num(p, 'Predictor') ?? 1
        if (pred !== 1 && (pred < 10 || pred > 15 || !Number.isInteger(pred) || (num(p, 'Colors') ?? 1) !== comps || (num(p, 'BitsPerComponent') ?? 8) !== 8 || (num(p, 'Columns') ?? 1) !== width)) { found.unsupported++; continue }
      }
      out.push({ ref, stream: o, comps, kind: 'flate', width, height, orientation: 1 })
    } else found.unsupported++ // JBIG2, CCITT, JPEG 2000, LZW...
  }
  return found
}

function decodeFlate(c: Candidate, doc: PDFDocument): SourceImage | null {
  const p = doc.context.lookup(c.stream.dict.get(N('DecodeParms')))
  const pred = p instanceof PDFDict ? num(p, 'Predictor') ?? 1 : 1
  // Bound inflation to the declared rows plus one byte to detect excess data.
  const expected = (c.width * c.comps + (pred >= 10 ? 1 : 0)) * c.height
  let raw: Uint8Array
  try { raw = unzlibSync(c.stream.contents, { out: new Uint8Array(expected + 1) }) } catch { return null }
  if (raw.length !== expected) return null
  const samples = pred >= 10 ? unpredictPng(raw, c.width, c.comps, c.height) : raw
  if (!samples) return null
  return { kind: 'rgba', data: toRgba(samples, c.width, c.height, c.comps), width: c.width, height: c.height }
}

export async function compressImages(input: Uint8Array, o: CompressOptions, codec: ImageCodec | null, report?: (done: number, total: number) => void): Promise<CompressResult> {
  const doc = await loadPdf(input)
  const found = candidates(doc)
  const list = codec ? found.list : []
  // Longest page side in points; /UserUnit scales a page's units (1 = 1/72 inch).
  let maxSidePt = 1
  for (const page of doc.getPages()) {
    const { width, height } = page.getSize()
    maxSidePt = Math.max(maxSidePt, Math.max(width, height) * userUnit(page))
  }
  let replaced = 0
  let tooLarge = found.tooLarge // grows by the pictures only the chosen resolution can decide
  let unsupported = found.unsupported + (codec ? 0 : found.list.length)
  let notSmaller = 0
  let scaled = false
  for (const [i, c] of list.entries()) {
    report?.(i, list.length)
    const target = targetSize(c.width, c.height, maxSidePt, o.maxDpi)
    // Check before inflating pixels. Only non-rotated JPEGs can be decoded
    // directly at the smaller size, without a full-size RGBA source canvas.
    if (!fitsImageCanvas(target.width, target.height) || (!fitsImageCanvas(c.width, c.height) && (c.kind !== 'jpeg' || c.orientation !== 1))) {
      tooLarge++
      continue
    }
    const src: SourceImage | null = c.kind === 'jpeg' ? { kind: 'jpeg', bytes: c.stream.contents, width: c.width, height: c.height, orientation: c.orientation } : decodeFlate(c, doc)
    if (!src) { unsupported++; continue }
    let r: Recoded | null = null
    try { r = await codec!.recode(src, { quality: o.quality, ...(o.grayscale ? { grayscale: true } : {}), ...target }) } catch { r = null }
    if (!r?.jpeg.length) { unsupported++; continue }
    if (r.jpeg.length >= c.stream.contents.length) { notSmaller++; continue }
    const d = c.stream.dict.clone(doc.context)
    d.set(N('Filter'), N('DCTDecode'))
    d.delete(N('DecodeParms'))
    d.set(N('Width'), PDFNumber.of(r.width))
    d.set(N('Height'), PDFNumber.of(r.height))
    // The canvas always writes a three-component (YCbCr) JPEG.
    if (c.comps === 1) d.set(N('ColorSpace'), N('DeviceRGB'))
    doc.context.assign(c.ref, PDFRawStream.of(d, r.jpeg))
    if (r.width < c.width || r.height < c.height) scaled = true
    replaced++
  }
  const stats: CompressStats = {
    images: found.images, replaced, masked: found.masked, tooLarge, unsupported,
    notSmaller, scaledTo: scaled ? o.maxDpi : null,
  }
  // Nothing changed: hand back the input as it was, not a re-save.
  if (!replaced) return { bytes: input.slice(), replaced, candidates: list.length, stats }
  return { bytes: await doc.save({ useObjectStreams: true }), replaced, candidates: list.length, stats }
}
