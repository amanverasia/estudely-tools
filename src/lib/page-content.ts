import { unzlibSync } from 'fflate'
import {
  PDFArray, PDFContentStream, PDFDict, PDFName, PDFNull, PDFNumber, PDFRawStream,
  type PDFObject, type PDFPage,
} from 'pdf-lib'
import { ValidationError } from './errors'
import { unpredictPng } from './png-predictor'

const N = (name: string) => PDFName.of(name)

// Do not turn an unresolved reference or the wrong parameter type into a default.
function parameter(dict: PDFDict, key: string, fallback: number): number {
  if (!dict.has(N(key))) return fallback
  const value = dict.lookup(N(key))
  if (!(value instanceof PDFNumber) || !Number.isSafeInteger(value.asNumber())) return NaN
  return value.asNumber()
}

function undoPrediction(bytes: Uint8Array, params: PDFDict): Uint8Array | null {
  const predictor = parameter(params, 'Predictor', 1)
  if (predictor === 1) return bytes
  const colors = parameter(params, 'Colors', 1)
  const columns = parameter(params, 'Columns', 1)
  if (parameter(params, 'BitsPerComponent', 8) !== 8 || parameter(params, 'BPC', 8) !== 8) return null
  const row = colors * columns
  if (!(colors > 0 && columns > 0) || !Number.isSafeInteger(row)) return null
  if (predictor === 2) {
    if (bytes.length % row) return null
    for (let i = colors; i < bytes.length; i++) {
      if (i % row >= colors) bytes[i] = bytes[i]! + bytes[i - colors]!
    }
    return bytes
  }
  if (!(predictor >= 10 && predictor <= 15) || bytes.length % (row + 1)) return null
  return unpredictPng(bytes, columns, colors, bytes.length / (row + 1))
}

// fflate doesn't check the zlib trailer. A partial inflate isn't evidence of a blank page.
function inflate(data: Uint8Array): Uint8Array | null {
  if (data.length < 8) return null
  let bytes: Uint8Array
  try { bytes = unzlibSync(data) } catch { return null }
  let a = 1, b = 0
  for (const byte of bytes) {
    a = (a + byte) % 65521
    b = (b + a) % 65521
  }
  const trailer = new DataView(data.buffer, data.byteOffset + data.byteLength - 4, 4)
  return trailer.getUint32(0) === b * 65536 + a ? bytes : null
}

function single(value: PDFObject | undefined) {
  return value instanceof PDFArray ? value.size() === 1 ? value.lookup(0) : undefined : value
}

// External data and competing long/short parameter keys are ambiguous.
function ambiguous(dict: PDFDict) {
  return dict.has(N('F')) || (dict.has(N('DecodeParms')) && dict.has(N('DP')))
}

/** Inspect only streams whose full decoded contents can be established. */
export function streamBytes(stream: PDFObject | undefined): Uint8Array | null {
  if (stream instanceof PDFContentStream) return stream.getUnencodedContents()
  if (!(stream instanceof PDFRawStream)) return null
  const { dict, contents } = stream
  if (ambiguous(dict)) return null
  const parms = dict.has(N('DecodeParms')) ? N('DecodeParms') : N('DP')
  if (!dict.has(N('Filter'))) return dict.has(parms) ? null : contents
  const filters = dict.lookup(N('Filter'))
  const filter = single(filters)
  if (filter !== PDFName.FlateDecode && filter !== N('Fl')) return null
  const bytes = inflate(contents)
  if (!bytes || !dict.has(parms)) return bytes
  const parameters = dict.lookup(parms)
  if ((filters instanceof PDFArray) !== (parameters instanceof PDFArray)) return null
  const params = single(parameters)
  if (params === PDFNull) return bytes
  return params instanceof PDFDict ? undoPrediction(bytes, params) : null
}

/** A /Contents array is one byte sequence. Even a token can span two streams. */
export function pageContentBytes(page: PDFPage): Uint8Array | null {
  if (!page.node.has(PDFName.Contents)) return new Uint8Array()
  const contents = page.node.Contents()
  try {
    if (!(contents instanceof PDFArray)) return streamBytes(contents)
    if (contents.size() === 1) return streamBytes(contents.lookup(0))
    const parts: Uint8Array[] = []
    for (let i = 0; i < contents.size(); i++) {
      const part = streamBytes(contents.lookup(i))
      if (part === null) return null
      parts.push(part)
    }
    const bytes = new Uint8Array(parts.reduce((sum, part) => sum + part.length, 0))
    let offset = 0
    for (const part of parts) { bytes.set(part, offset); offset += part.length }
    return bytes
  } catch { return null }
}

// Other standard lossless encodings can be retained verbatim when no stream
// joining is required. Never ask the blank scanner to guess at their contents.
const LOSSLESS = new Set(['FlateDecode', 'Fl', 'LZWDecode', 'LZW', 'ASCII85Decode', 'A85', 'ASCIIHexDecode', 'AHx', 'RunLengthDecode', 'RL'])
function canPlaceVerbatim(stream: PDFRawStream): boolean {
  if (ambiguous(stream.dict)) return false
  const filters = stream.dict.lookup(N('Filter'))
  const filter = single(filters)
  if (!filters || filter === PDFName.FlateDecode || filter === N('Fl')) return streamBytes(stream) !== null
  const known = (f: PDFObject | undefined) => f instanceof PDFName && LOSSLESS.has(f.decodeText())
  if (!(filters instanceof PDFArray)) return known(filters)
  for (let i = 0; i < filters.size(); i++) if (!known(filters.lookup(i))) return false
  return filters.size() > 0
}

/** Build a fresh stream dictionary so shared source streams are never modified. */
export function formContent(page: PDFPage): PDFRawStream | null {
  const ctx = page.doc.context
  const stream = single(page.node.Contents())
  const message = 'A PDF page could not be decoded completely. Try saving a new copy of the source PDF first.'
  if (stream instanceof PDFRawStream) {
    if (!canPlaceVerbatim(stream)) throw new ValidationError(message)
    // One encoded stream can be placed verbatim. Keep the complete filter chain
    // and its parameters together, including encodings we can't safely inspect.
    const { dict, contents } = stream
    return ctx.stream(contents, {
      Filter: dict.get(N('Filter')), DecodeParms: dict.get(N('DecodeParms')) ?? dict.get(N('DP')),
    })
  }
  // Multiple streams must be joined *after* decoding. pdf-lib's embedPage
  // inflates them without reversing predictors, leaving non-operator bytes.
  const bytes = pageContentBytes(page)
  if (!bytes) throw new ValidationError(message)
  return bytes.length ? ctx.flateStream(bytes) : null
}
