import { h } from '../dom'
import { ValidationError } from '../lib/errors'
import { decodeImage } from '../lib/scan-image'
import type { RgbaImage } from '../lib/scan-pixels'
import { type Code, readRetail } from './barcode'
import { readQr } from './qr-code'
import { scannerCamera } from './scanner-camera'
import { type Setup, textOutput } from './types'

const bundled = new Map([
  ['qr_code', 'QR code'], ['ean_13', 'EAN-13'], ['ean_8', 'EAN-8'], ['upc_a', 'UPC-A'],
])
const labels = new Map([
  ...bundled, ['aztec', 'Aztec'], ['codabar', 'Codabar'], ['code_39', 'Code 39'],
  ['code_93', 'Code 93'], ['code_128', 'Code 128'], ['data_matrix', 'Data Matrix'],
  ['itf', 'ITF'], ['pdf417', 'PDF417'], ['upc_e', 'UPC-E'],
])

// BarcodeDetector isn't part of every browser's DOM library or implementation.
interface Detector {
  detect(image: ImageData): Promise<{ format: string; rawValue: string }[]>
}
interface DetectorConstructor {
  new(options?: { formats: string[] }): Detector
  getSupportedFormats?(): Promise<string[]>
}

async function nativeReader(info: HTMLElement, signal: AbortSignal) {
  const Detector = (globalThis as { BarcodeDetector?: DetectorConstructor }).BarcodeDetector
  if (!Detector) return
  try {
    const formats = (await Detector.getSupportedFormats?.())?.filter(id => labels.has(id))
    if (signal.aborted || formats?.length === 0) return
    const detector = new Detector(formats ? { formats } : undefined)
    const extra = formats?.filter(id => !bundled.has(id)).map(id => labels.get(id))
    if (extra?.length) info.append(` Also available in this browser: ${extra.join(', ')}.`)
    return detector
  } catch { return } // A browser may expose the API without an installed detector.
}

async function imagePixels(file: File, signal: AbortSignal) {
  signal.throwIfAborted()
  // Do not pass markup to the image decoder even with a misleading extension.
  const head = String.fromCharCode(...new Uint8Array(await file.slice(0, 12).arrayBuffer()))
  signal.throwIfAborted()
  if (!/^(?:\x89PNG\r\n\x1a\n|\xff\xd8\xff|GIF8[79]a|BM|II\*\0|MM\0\*)/.test(head) &&
    !(head.startsWith('RIFF') && head.endsWith('WEBP')) && !head.startsWith('ftyp', 4)) {
    throw new ValidationError('Choose a photo or screenshot containing a code, such as a PNG or JPEG.')
  }
  try { return await decodeImage(file, 2048, signal) }
  catch {
    signal.throwIfAborted()
    throw new ValidationError('This image could not be read. Try a smaller PNG or JPEG.')
  }
}

export const scanner: Setup = editor => {
  const formats = h('p', { class: 'blurb' }, `Formats: ${[...bundled.values()].join(', ')}.`)
  editor.options.append(h('p', {}, 'Read one code as plain text. Links stay closed. The text can include passwords.'), formats)
  const native = nativeReader(formats, editor.signal)
  async function scan(image: RgbaImage, signal: AbortSignal): Promise<Code | undefined> {
    signal.throwIfAborted()
    const retail = readRetail(image)
    if (retail) return retail
    // Prefer the same UTF-8 decoding for our QR codes across browsers.
    const value = await readQr(image, signal)
    if (value) return { format: 'QR code', value }
    const detector = await native
    signal.throwIfAborted()
    if (!detector) return
    try {
      const pixels = new ImageData(image.data as Uint8ClampedArray<ArrayBuffer>, image.width, image.height)
      for (const item of await detector.detect(pixels)) {
        const format = labels.get(item.format)
        if (!format || !item.rawValue) continue
        if (item.format === 'ean_13' && /^0\d{12}$/.test(item.rawValue)) {
          return { format: 'UPC-A', value: item.rawValue.slice(1) }
        }
        return { format, value: item.rawValue }
      }
    } catch { /* Native failures are not user-facing; keep looking on the next frame. */ }
  }

  // Reuse the exact detection for this still, never for a replacement file.
  let captured: { file: File; code: Code } | undefined
  editor.signal.addEventListener('abort', () => { captured = undefined }, { once: true })
  const stop = scannerCamera(editor, scan, (file, code) => {
    captured = { file, code }
    editor.acceptFiles?.([file])
  })
  return {
    selection(files) {
      stop()
      if (captured?.file !== files[0]) captured = undefined
    },
    async run(ctx) {
      stop()
      const file = ctx.files[0]!
      const code = captured?.file === file ? captured.code : await scan(await imagePixels(file, ctx.signal), ctx.signal)
      ctx.signal.throwIfAborted()
      if (!code) throw new ValidationError('No code found. Try a closer, sharper image with the whole code and its margins in view.')
      ctx.detail(h('p', {}, `Symbology: ${code.format}`))
      return [textOutput(code.value, code.format === 'QR code' ? 'qr-content.txt' : 'barcode-content.txt')]
    },
  }
}
