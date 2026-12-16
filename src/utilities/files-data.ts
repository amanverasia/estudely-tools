import { abortable } from '../lib/abortable'
import { formatBytes } from '../lib/bytes'
import { ValidationError } from '../lib/errors'
import { maxOutputs, MiB } from '../lib/file-limits'
import { carryRules } from '../lib/handoff'
import { displayName, leafName, splitBase, uniqueNames } from '../lib/names'
import type { OutSpec } from '../tools/types'
import type { Run } from './types'

export type Job = Pick<Run, 'files' | 'signal' | 'progress'>
const binary = 'application/octet-stream'

// Keep untrusted data inert, even if the browser opens a download in a new tab.
// Do not trust a File's declared type, or infer one from the extension.
export function download(name: string, blob: Blob): OutSpec {
  // Retyping a whole file for download preserves its bytes, including when
  // Rename is the only step in a recipe.
  return { name, type: binary, bytes: carryRules(blob, blob.slice(0, blob.size, binary)) }
}

export function read(blob: Blob, signal: AbortSignal) {
  signal.throwIfAborted()
  return abortable(blob.arrayBuffer(), signal)
}

export function numberedName(name: string, prefix: string, suffix: string, number: number, digits: number) {
  const dot = name.lastIndexOf('.')
  const ext = dot > 0 ? name.slice(dot) : ''
  const numbered = prefix + String(number).padStart(digits, '0') + suffix + ext
  return leafName(numbered.replace(/[\\/]/g, '_'))
}

export function rename(files: File[], prefix: string, suffix: string, start: number, digits: number) {
  if (files.length > maxOutputs) throw new ValidationError('Rename at most 1,000 files at a time.')
  const names = uniqueNames(files.map((file, i) => numberedName(file.name, prefix, suffix, start + i, digits)))
  return files.map((file, i) => download(names[i]!, file))
}

export function split(file: File, size: number) {
  const count = Math.max(1, Math.ceil(file.size / size))
  if (!Number.isSafeInteger(size) || size < 1 || count > maxOutputs) {
    throw new ValidationError('Choose a positive part size that makes at most 1,000 parts.')
  }
  const width = Math.max(3, String(count).length)
  const name = splitBase(file.name, width)
  return Array.from({ length: count }, (_, i) => download(
    `${name}.part${String(i + 1).padStart(width, '0')}`, file.slice(i * size, (i + 1) * size)))
}

export function join(files: File[], name: string) {
  const first = files[0]!.name
  const inferred = /\.part\d+$/i.test(first) ? first.replace(/\.part\d+$/i, '') : 'joined.bin'
  return download(leafName(name.trim() || inferred), new Blob(files))
}

export async function compare({ files, signal, progress }: Job) {
  const a = files[0]!, b = files[1]!
  const length = Math.max(a.size, b.size)
  const show = (n: number | undefined) => n === undefined ? 'end of file' : `0x${n.toString(16).padStart(2, '0')}`
  for (let offset = 0; offset < length; offset += MiB) {
    progress('Comparing bytes…', offset, length)
    const page = async (file: File) => new Uint8Array(await read(file.slice(offset, offset + MiB), signal))
    const [left, right] = await Promise.all([page(a), page(b)])
    const end = Math.max(left.length, right.length)
    for (let i = 0; i < end; i++) {
      if (left[i] !== right[i]) {
        return `First difference: byte ${offset + i + 1} (offset ${offset + i}, counting from zero).\n` +
          `File 1: ${show(left[i])}\nFile 2: ${show(right[i])}`
      }
    }
  }
  return `Identical. Both files contain ${length} bytes.`
}

// Signatures identify containers, not necessarily their contents. Read only the
// first KiB, regardless of extension or browser-provided MIME type.
const signatures: [string, string][] = [
  ['%PDF-', 'PDF'], ['\x89PNG\r\n\x1a\n', 'PNG'], ['\xff\xd8\xff', 'JPEG'],
  ['GIF87a', 'GIF'], ['GIF89a', 'GIF'], ['BM', 'BMP'], ['II*\0', 'TIFF'], ['MM\0*', 'TIFF'],
  ['\0\0\x01\0', 'ICO'], ['PK\x03\x04', 'ZIP container'], ['PK\x05\x06', 'ZIP (empty)'],
  ['\x1f\x8b', 'Gzip'], ['BZh', 'Bzip2'], ['7z\xbc\xaf\x27\x1c', '7-Zip'], ['Rar!\x1a\x07', 'RAR'],
  ['\xfd7zXZ\0', 'XZ'], ['OggS', 'Ogg'], ['fLaC', 'FLAC'], ['ID3', 'ID3 audio (often MP3)'],
  ['\x1a\x45\xdf\xa3', 'Matroska / WebM'], ['SQLite format 3\0', 'SQLite database'],
  ['wOFF', 'WOFF font'], ['wOF2', 'WOFF2 font'], ['OTTO', 'OpenType font'],
  ['ESDYLOCK', 'Estudely encrypted file'], ['\xef\xbb\xbf', 'UTF-8 text with BOM'],
  ['\xff\xfe', 'UTF-16 LE text with BOM'], ['\xfe\xff', 'UTF-16 BE text with BOM'],
]

export async function identify(file: File, signal: AbortSignal) {
  const bytes = new Uint8Array(await read(file.slice(0, 1024), signal))
  if (!bytes.length) return 'Empty file'
  const head = String.fromCharCode(...bytes)
  for (const [prefix, type] of signatures) if (head.startsWith(prefix)) return type
  const brand = head.slice(8, 12)
  if (head.startsWith('RIFF')) {
    if (brand === 'WEBP') return 'WebP'
    if (brand === 'WAVE') return 'WAV'
    if (brand === 'AVI ') return 'AVI'
  }
  if (head.startsWith('ftyp', 4)) {
    if (brand === 'avif' || brand === 'avis') return 'AVIF'
    if (/^(hei[csxm]|mif1|msf1)$/.test(brand)) return 'HEIC / HEIF'
    if (brand === 'qt  ') return 'QuickTime'
    return 'ISO media container (such as MP4)'
  }
  if (head.startsWith('ustar', 257)) return 'TAR'
  return 'Unknown signature'
}

export function metadata(file: File) {
  const date = new Date(file.lastModified)
  const modified = Number.isNaN(date.getTime()) ? 'Unknown' : date.toISOString()
  return `${displayName(file.name)}\nSize: ${file.size} bytes\nLast modified: ${modified}\nBrowser type: ${displayName(file.type) || 'Unknown'}`
}

export function folderSize(files: File[]) {
  const folders = new Map<string, number>()
  const items: [string, number][] = []
  let total = 0
  for (const file of files) {
    total += file.size
    const path = file.webkitRelativePath || file.name
    items.push([path, file.size])
    for (let i = path.indexOf('/'); i >= 0; i = path.indexOf('/', i + 1)) {
      const folder = path.slice(0, i + 1)
      folders.set(folder, (folders.get(folder) ?? 0) + file.size)
    }
  }
  const list = (entries: [string, number][]) => entries.sort((a, b) => b[1] - a[1]).map(([name, size]) =>
    `${(total ? 100 * size / total : 0).toFixed(1)}%\t${size} bytes\t${displayName(name)}`).join('\n')
  const summary = `${files.length} ${files.length === 1 ? 'file' : 'files'} · ${total} bytes (${formatBytes(total)})`
  const breakdown = folders.size ? `Folders (including subfolders)\n${list([...folders])}\n\n` : ''
  return `${summary}\n\n${breakdown}Files (largest first)\n${list(items)}`
}
