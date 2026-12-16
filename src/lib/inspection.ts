import { identify, read } from '../utilities/files-data'
import { abortable } from './abortable'
import { formatBytes } from './bytes'
import { isImage, isPdf } from './file-kind'
import { MiB } from './file-limits'
import { hasGps, imageDimensions } from './inspection-image'

const MAX_FILES = 32
const MAX_PDFS = 6
const HEADER = 256 * 1024
const PER_FILE = 8 * MiB
const TOTAL = 32 * MiB

export type FindingKind = 'scan' | 'protected' | 'gps' | 'dimensions' | 'large' | 'duplicates' | 'mismatch'
interface Match { index: number; detail?: string }
export interface Finding { kind: FindingKind; matches: Match[] }

// Only compare specific, known formats. ZIP is also the container for many
// document types. Generic binary MIME types and unknown signatures aren't evidence.
const formats = [
  ['PDF', 'pdf', 'application/pdf'],
  ['JPEG', 'jpg jpeg jpe jfif', 'image/jpeg image/jpg'],
  ['PNG', 'png apng', 'image/png image/apng'],
  ['GIF', 'gif', 'image/gif'],
  ['WebP', 'webp', 'image/webp'],
  ['BMP', 'bmp dib', 'image/bmp'],
  ['TIFF', 'tif tiff', 'image/tiff'],
  ['ICO', 'ico', 'image/x-icon image/vnd.microsoft.icon'],
  ['AVIF', 'avif avifs', 'image/avif'],
  ['HEIC / HEIF', 'heic heif', 'image/heic image/heif'],
  ['WAV', 'wav wave', 'audio/wav audio/wave audio/x-wav'],
  ['FLAC', 'flac', 'audio/flac audio/x-flac'],
  ['Ogg', 'ogg oga ogv opus', 'audio/ogg video/ogg application/ogg'],
  ['ZIP', 'zip', 'application/zip application/x-zip-compressed'],
  ['TAR', 'tar', 'application/x-tar'],
  ['Gzip', 'gz tgz', 'application/gzip'],
  ['7-Zip', '7z', 'application/x-7z-compressed'],
  ['RAR', 'rar', 'application/vnd.rar'],
  ['Text', 'txt md csv tsv json xml log', 'text/plain text/markdown text/csv application/json application/xml'],
] as const

function mismatch(file: File, signature: string) {
  const extension = /\.([a-z0-9]+)$/i.exec(file.name)?.[1]?.toLowerCase()
  if (!extension) return
  const named = formats.find(([, names]) => names.split(' ').includes(extension))?.[0]
  if (!named) return
  const header = signature.startsWith('ZIP ') ? 'ZIP' : signature
  const actual = formats.find(([name]) => name === header)?.[0]
  const declared = formats.find(([, , types]) => types.split(' ').includes(file.type.split(';')[0]!))?.[0]
  // "BM" is a particularly weak signal at the start of ordinary text.
  if (actual && named !== actual && !(actual === 'BMP' && named === 'Text')) return `${actual} header · ${named} extension`
  if (declared && named !== declared) return `${declared} browser type · ${named} extension`
}

// Reports contain positions and short observations only. File handles stay in
// the view; coordinates, hashes, page content and parser errors never reach it.
export async function inspectFiles(selection: File[], signal: AbortSignal, progress?: (current: number, total: number) => void) {
  const files = selection.slice(0, MAX_FILES)
  const groups = new Map<FindingKind, Match[]>()
  const skipped = new Map<string, number[]>()
  const sizes = new Map<number, number>()
  const hashes = new Map<string, number[]>()
  const list = <K, V>(map: Map<K, V[]>, key: K, value: V) => {
    const items = map.get(key) ?? []
    items.push(value)
    map.set(key, items)
  }
  for (const f of files) sizes.set(f.size, (sizes.get(f.size) ?? 0) + 1)
  let remaining = TOTAL, pdfs = 0
  for (const [index, file] of files.entries()) {
    signal.throwIfAborted()
    progress?.(index + 1, files.length)
    const add = (kind: FindingKind, detail?: string) => list(groups, kind, { index, detail })
    const skip = (message: string) => list(skipped, message, index + 1)
    let signature: string
    try { signature = await identify(file, signal) }
    catch { signal.throwIfAborted(); skip('Could not read the file.'); continue }
    const conflict = mismatch(file, signature)
    if (conflict) add('mismatch', conflict)
    if (signature === 'Empty file') skip('Empty file; no header to check.')
    else if (signature === 'Unknown signature' && (isImage(file) || isPdf(file)))
      skip('Could not recognise the image or PDF header.')

    const image = ['JPEG', 'PNG', 'GIF', 'WebP', 'BMP', 'TIFF', 'AVIF', 'HEIC / HEIF'].includes(signature)
    if (image && isImage(file)) {
      try {
        const header = await read(file.slice(0, HEADER), signal)
        const size = imageDimensions(signature, header)
        if (size && (Math.max(size.width, size.height) > 4096 || size.width * size.height > 12_000_000))
          add('dimensions', `${size.width} × ${size.height} px`)
        else if (file.size > 5 * MiB) add('large', formatBytes(file.size))
        if (!size && ['JPEG', 'PNG', 'GIF', 'WebP', 'BMP'].includes(signature))
          skip('Could not read the image dimensions from the header.')
        if (['JPEG', 'PNG', 'TIFF'].includes(signature) && await hasGps(header, signal)) add('gps')
      } catch { signal.throwIfAborted(); skip('Could not finish checking the image header.') }
    }

    // Share a full read between PDF sampling and hashing. No matching size
    // means no duplicate candidate; a prefix is never used as a checksum.
    const pdf = signature === 'PDF' && isPdf(file)
    const duplicateCandidate = sizes.get(file.size)! > 1
    if (!pdf && !duplicateCandidate) continue
    if (file.size > PER_FILE || file.size > remaining) {
      skip('Full checks skipped (8 MiB per file, 32 MiB total for PDF and duplicate checks).')
      continue
    }
    const sample = pdf && pdfs < MAX_PDFS
    if (pdf && !sample) skip(`PDF sampling skipped after ${MAX_PDFS} documents.`)
    if (!sample && !duplicateCandidate) continue
    remaining -= file.size
    let bytes: ArrayBuffer
    try { bytes = await read(file, signal) }
    catch { signal.throwIfAborted(); skip('Could not read the whole file.'); continue }
    if (bytes.byteLength !== file.size) { skip('Could not read the whole file.'); continue }
    if (duplicateCandidate) {
      signal.throwIfAborted()
      try {
        const digest = await abortable(crypto.subtle.digest('SHA-256', bytes), signal)
        list(hashes, `${file.size}:${new Uint8Array(digest).join(',')}`, index)
      } catch { signal.throwIfAborted(); skip('Could not check for duplicates.') }
    }
    if (sample) {
      pdfs++
      try {
        const { samplePdf } = await abortable(import('./inspection-pdf'), signal)
        const result = await samplePdf(new Uint8Array(bytes), signal)
        if (result === 'protected') add('protected')
        else if (result !== 'other') add('scan', result)
      } catch { signal.throwIfAborted(); skip('Could not sample this PDF. It may be damaged or too complex.') }
    }
  }
  signal.throwIfAborted()
  const duplicates = [...hashes.values()].filter(group => group.length > 1)
  const matches = duplicates.flatMap((group, i) => group.map(index => ({ index, detail: `Group ${i + 1}` })))
  if (matches.length) groups.set('duplicates', matches.sort((a, b) => a.index - b.index))
  const findings: Finding[] = Array.from(groups, ([kind, matches]) => ({ kind, matches }))
  const notes = Array.from(skipped, ([message, positions]) =>
    `${positions.length === 1 ? 'File' : 'Files'} ${positions.join(', ')}: ${message}`)
  if (files.length < selection.length) notes.unshift(`Only the first ${MAX_FILES} files were checked. Select a smaller batch to check the rest.`)
  return { findings, notes }
}
