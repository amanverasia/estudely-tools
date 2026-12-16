import { ValidationError } from '../lib/errors'
import { MiB } from '../lib/file-limits'
import { read } from './files-data'
import type { Run } from './types'

export type Comparison = 'verify' | 'quick'
type Job = Pick<Run, 'signal' | 'progress'>
type Info = { bytes: number; modifiedUtc: string | null }
export interface Difference {
  path: string
  status: 'added' | 'removed' | 'modified' | 'verified' | 'same-size'
  original: Info | null
  revised: Info | null
}

// Strip exactly one picker root. Never flatten paths, fold case, normalise
// Unicode or let a second entry silently overwrite an earlier one.
export function indexFolder(files: FileList | File[]) {
  if (!files.length) throw new ValidationError('Select a folder containing at least one file.')
  if (files.length > 5000) throw new ValidationError('Select a smaller folder with at most 5,000 files.')
  const entries = new Map<string, File>()
  let root = '', chars = 0, bytes = 0
  for (const file of files) {
    const full = file.webkitRelativePath
    if (!full?.includes('/')) {
      throw new ValidationError('The picker did not provide folder paths. Try a different browser.')
    }
    chars += full.length
    if (full.length > 4096 || chars > 1024 * 1024) {
      throw new ValidationError('There are too many long paths. Select a smaller subfolder.')
    }
    const top = full.slice(0, full.indexOf('/'))
    const path = full.slice(top.length + 1)
    if ((root && top !== root) || full.split('/').some(part => !part || part === '.' || part === '..')) {
      throw new ValidationError('Select one folder with valid relative paths.')
    }
    if (entries.has(path)) throw new ValidationError('A relative path occurs twice. Select a different folder.')
    root = top
    entries.set(path, file)
    bytes += file.size
  }
  return { root, entries, bytes }
}
export type Folder = ReturnType<typeof indexFolder>

function info(file: File | undefined): Info | null {
  if (!file) return null
  const date = new Date(file.lastModified)
  return { bytes: file.size, modifiedUtc: Number.isNaN(date.getTime()) ? null : date.toISOString() }
}

async function sameBytes(a: File, b: File, signal: AbortSignal, advance: (fraction: number) => void) {
  for (let offset = 0; offset < a.size; offset += MiB) {
    signal.throwIfAborted()
    const end = Math.min(offset + MiB, a.size)
    const chunk = async (file: File) => new Uint8Array(await read(file.slice(offset, end), signal))
    try {
      const [left, right] = await Promise.all([chunk(a), chunk(b)])
      signal.throwIfAborted()
      if (left.length !== end - offset || right.length !== left.length) throw new Error()
      for (let i = 0; i < left.length; i++) if (left[i] !== right[i]) return false
    } catch {
      signal.throwIfAborted()
      throw new ValidationError('A file could not be read. Select the folders again and retry.')
    }
    if (end < a.size) advance(end / a.size)
  }
  return true
}

export async function compareFolders(original: Folder, revised: Folder, mode: Comparison, { signal, progress }: Job) {
  signal.throwIfAborted()
  const left = original.entries, right = revised.entries
  if (mode === 'verify') {
    let candidates = 0
    for (const [path, file] of left) {
      if (right.get(path)?.size === file.size) candidates += file.size
    }
    if (candidates > 512 * MiB) {
      throw new ValidationError('Verification would read over 512 MiB per folder. Compare smaller subfolders or use Quick check.')
    }
  }
  const paths = [...new Set([...left.keys(), ...right.keys()])].sort()
  const rows: Difference[] = []
  const advance = (fraction = 0) => progress('Comparing files…', rows.length + fraction, paths.length)
  for (const path of paths) {
    // Metadata-only passes and empty files don't otherwise yield to Cancel.
    if (rows.length % 128 === 0) {
      advance()
      await new Promise(resolve => setTimeout(resolve, 0))
    }
    signal.throwIfAborted()
    const a = left.get(path), b = right.get(path)
    let status: Difference['status']
    if (!a) status = 'added'
    else if (!b) status = 'removed'
    else if (a.size !== b.size) status = 'modified'
    else if (mode === 'quick') status = 'same-size'
    else status = await sameBytes(a, b, signal, advance) ? 'verified' : 'modified'
    rows.push({ path, status, original: info(a), revised: info(b) })
  }
  signal.throwIfAborted()
  return rows
}

// JSON keeps formula-like names as data and round-trips unusual filenames.
// Escape direction changes and markup in the human-readable source as well.
export function folderReport(mode: Comparison, rows: Difference[]) {
  return JSON.stringify({ comparison: mode === 'verify' ? 'byte-for-byte' : 'size only (unverified)', files: rows }, null, 2)
    .replace(/[<>&\u007f-\u009f\u061c\u200e\u200f\u2028-\u202e\u2066-\u2069]/g,
      char => `\\u${char.charCodeAt(0).toString(16).padStart(4, '0')}`)
}
