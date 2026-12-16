import { ValidationError } from '../lib/errors'
import { maxOutputs, maxZipTotal, MiB } from '../lib/file-limits'
import { displayName, leafName, uniqueNames } from '../lib/names'
import { zipBlobs } from '../lib/zip'
import type { OutSpec } from '../tools/types'
import { download, type Job, read } from './files-data'

const tooLarge = 'Use a ZIP with at most 1,000 files and 256 MiB of uncompressed data.'
const invalid = 'Could not read this ZIP. It may be incomplete or damaged.'
const unsupported = 'Choose a single-volume ZIP without ZIP64 extensions.'

export async function createZip(files: File[], signal: AbortSignal, progress?: Job['progress']): Promise<OutSpec> {
  if (files.length > maxOutputs || files.reduce((n, f) => n + f.size, 0) > maxZipTotal) {
    throw new ValidationError('Select at most 1,000 files totalling 256 MiB or less.')
  }
  const bytes = await zipBlobs(files.map(blob => ({ name: leafName(blob.name), blob })), signal,
    (done, total) => progress?.('Preparing zip…', done, total))
  return { name: 'archive.zip', type: 'application/zip', bytes }
}

interface Entry {
  name: string
  folder: boolean
  flags: number
  method: number
  crc: number
  packed: number
  size: number
  offset: number
}

// The original ZIP code page when the UTF-8 flag isn't set.
const cp437 = 'ÇüéâäàåçêëèïîìÄÅÉæÆôöòûùÿÖÜ¢£¥₧ƒáíóúñÑªº¿⌐¬½¼¡«»' +
  '░▒▓│┤╡╢╖╕╣║╗╝╜╛┐└┴┬├─┼╞╟╚╔╩╦╠═╬╧╨╤╥╙╘╒╓╫╪┘┌█▄▌▐▀' +
  'αßΓπΣσµτΦΘΩδ∞φε∩≡±≥≤⌠⌡÷≈°∙·√ⁿ²■ '
const utf8 = new TextDecoder('utf-8', { fatal: true })
function decodeName(raw: Uint8Array, flags: number) {
  if (flags & 0x800) return utf8.decode(raw)
  return Array.from(raw, b => b < 128 ? String.fromCharCode(b) : cp437[b - 128]).join('')
}

// Read the central directory, not local headers or payloads. This works even
// when the sizes appear *after* the data (streamed ZIPs, including zipBlobs).
async function directory(file: Blob, signal: AbortSignal) {
  const view = async (start: number, length: number) =>
    new DataView(await read(file.slice(start, start + length), signal))
  if (file.size < 22) throw new ValidationError(invalid)
  let start = file.size - 22
  let tail = await view(start, 22)
  let end = 0
  if (tail.getUint32(0, true) !== 0x06054b50 || tail.getUint16(20, true) !== 0) {
    // A comment can follow the end record, with a 16-bit length.
    start = Math.max(0, file.size - 22 - 0xffff)
    tail = await view(start, file.size - start)
    for (end = tail.byteLength - 22; end >= 0; end--) {
      if (tail.getUint32(end, true) === 0x06054b50 && end + 22 + tail.getUint16(end + 20, true) === tail.byteLength) break
    }
    if (end < 0) throw new ValidationError(invalid)
  }
  const count = tail.getUint16(end + 10, true)
  const length = tail.getUint32(end + 12, true)
  const offset = tail.getUint32(end + 16, true)
  if (tail.getUint32(end + 4, true) || tail.getUint16(end + 8, true) !== count ||
      count === 0xffff || length === 0xffffffff || offset === 0xffffffff) throw new ValidationError(unsupported)
  if (offset + length !== start + end) throw new ValidationError(invalid)
  if (count > 10_000 || length > 8 * MiB) throw new ValidationError('This ZIP directory is too large to list. Choose a smaller archive.')
  const dir = await view(offset, length)
  const entries: Entry[] = []
  let p = 0
  for (let i = 0; i < count; i++) {
    if (p + 46 > length || dir.getUint32(p, true) !== 0x02014b50) throw new ValidationError(invalid)
    const flags = dir.getUint16(p + 8, true)
    const packed = dir.getUint32(p + 20, true)
    const size = dir.getUint32(p + 24, true)
    const nameLength = dir.getUint16(p + 28, true)
    const next = p + 46 + nameLength + dir.getUint16(p + 30, true) + dir.getUint16(p + 32, true)
    const local = dir.getUint32(p + 42, true)
    if (dir.getUint16(p + 34, true) || [packed, size, local].includes(0xffffffff)) throw new ValidationError(unsupported)
    if (next > length || !nameLength || local + 30 + packed > offset) throw new ValidationError(invalid)
    const name = decodeName(new Uint8Array(dir.buffer, p + 46, nameLength), flags)
    const folder = /[\\/]$/.test(name) || !!(dir.getUint32(p + 38, true) & 0x10)
    entries.push({ name, folder, flags, method: dir.getUint16(p + 10, true), crc: dir.getUint32(p + 16, true), packed, size, offset: local })
    p = next
  }
  if (p !== length) throw new ValidationError(invalid)
  return { entries, offset }
}

export async function browseZip(file: Blob, signal: AbortSignal) {
  try {
    const { entries } = await directory(file, signal)
    const total = entries.reduce((sum, e) => sum + e.size, 0)
    const lines = entries.map(e => {
      const method = e.folder ? 'Folder' : e.method === 0 ? 'Stored' : e.method === 8 ? 'Deflate' : `Method ${e.method}`
      return `${displayName(e.name)}\t${e.size}\t${e.packed}\t${method}${e.flags & 1 ? ' (encrypted)' : ''}`
    })
    return `${entries.length} entries · ${total} bytes uncompressed\n\nName\tBytes\tPacked bytes\tMethod\n${lines.join('\n')}`
  } catch (e) {
    signal.throwIfAborted()
    throw e instanceof ValidationError ? e : new ValidationError(invalid)
  }
}

const crcTable = Uint32Array.from({ length: 256 }, (_, i) => {
  let c = i
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
  return c
})

function entryStream(data: Blob, compressed: boolean, signal: AbortSignal) {
  // Bound input per decoder write even if the entry understates its real size.
  // Keep reads larger to avoid thousands of small filesystem requests.
  const chunk = compressed ? 8192 : MiB
  let offset = 0
  let page = new Uint8Array()
  const source = new ReadableStream<Uint8Array<ArrayBuffer>>({
    async pull(controller) {
      if (!page.length) {
        if (offset >= data.size) return controller.close()
        page = new Uint8Array(await read(data.slice(offset, offset + MiB), signal))
        offset += page.length
      }
      controller.enqueue(page.subarray(0, chunk))
      page = page.subarray(chunk)
    },
  })
  if (!compressed) return source
  let decoder: DecompressionStream
  try { decoder = new DecompressionStream('deflate-raw') }
  catch { throw new ValidationError('This browser cannot unpack Deflate ZIPs. Try a current browser.') }
  return source.pipeThrough(decoder, { signal })
}

async function unpack(file: Blob, e: Entry, limit: number, signal: AbortSignal) {
  const header = new DataView(await read(file.slice(e.offset, e.offset + 30), signal))
  const start = e.offset + 30 + header.getUint16(26, true) + header.getUint16(28, true)
  if (header.getUint32(0, true) !== 0x04034b50 || header.getUint16(6, true) !== e.flags ||
      header.getUint16(8, true) !== e.method || start + e.packed > limit) throw new ValidationError(invalid)
  const data = file.slice(start, start + e.packed)
  const reader = entryStream(data, e.method === 8, signal).getReader()
  const parts: Blob[] = []
  let size = 0, crc = 0xffffffff
  try {
    for (;;) {
      signal.throwIfAborted()
      const { done, value } = await reader.read()
      if (done) break
      size += value.length
      if (size > e.size) throw new ValidationError(invalid)
      for (let i = 0; i < value.length; i++) crc = crcTable[(crc ^ value[i]!) & 255]! ^ (crc >>> 8)
      if (e.method === 8) parts.push(new Blob([value]))
    }
  } finally { await reader.cancel().catch(() => {}) }
  if (size !== e.size || ((crc ^ 0xffffffff) >>> 0) !== e.crc) throw new ValidationError(invalid)
  return e.method === 0 ? data : new Blob(parts)
}

export async function extractZip({ files, signal, progress }: Job) {
  try {
    const file = files[0]!
    const { entries, offset } = await directory(file, signal)
    const items = entries.filter(e => !e.folder)
    if (!items.length) throw new ValidationError('There are no files to extract from this ZIP.')
    if (items.length > maxOutputs || items.reduce((sum, e) => sum + e.size, 0) > maxZipTotal ||
        items.reduce((sum, e) => sum + e.packed, 0) > maxZipTotal + 16 * MiB) throw new ValidationError(tooLarge)
    for (const e of items) {
      if (e.flags & ~0x80e || (e.method !== 0 && e.method !== 8)) {
        throw new ValidationError('Choose a ZIP with unencrypted Stored or Deflate entries.')
      }
      if (e.method === 0 && e.size !== e.packed) throw new ValidationError(invalid)
    }
    const names = uniqueNames(items.map(e => leafName(e.name)))
    const out: OutSpec[] = []
    for (const [i, item] of items.entries()) {
      progress('Extracting and checking files…', i, items.length)
      out.push(download(names[i]!, await unpack(file, item, offset, signal)))
    }
    return out
  } catch (e) {
    signal.throwIfAborted()
    throw e instanceof ValidationError ? e : new ValidationError(invalid)
  }
}
