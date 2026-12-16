// src/lib/zip.ts
import { Zip, ZipPassThrough, zipSync } from 'fflate'
import { abortable } from './abortable'
import { ValidationError } from './errors'
import { MiB } from './file-limits'
import { uniqueNames } from './names'
// PDFs and PNGs are already compressed; level 0 keeps zipping instant.
export function zipFiles(files: { name: string; bytes: Uint8Array }[]): Uint8Array {
  const names = uniqueNames(files.map(f => f.name))
  return zipSync(Object.fromEntries(files.map((f, i) => [names[i]!, [f.bytes, { level: 0 }]])))
}

// The CRC needs a read of every byte, but a stored ZIP can use the immutable
// source slices themselves as its payload. Only the ZIP records need new bytes.
export async function zipBlobs(files: { name: string; blob: Blob }[], signal?: AbortSignal,
  progress?: (done: number, total: number) => void): Promise<Blob> {
  signal?.throwIfAborted()
  // ZipPassThrough writes classic ZIP, not ZIP64. Check the final names and
  // the entire stored archive before reading any of the selected blobs.
  const tooLarge = 'This ZIP would be too large. Select fewer files or save them individually.'
  if (files.length >= 0xffff) throw new ValidationError(tooLarge)
  const names = uniqueNames(files.map(f => f.name))
  const encoder = new TextEncoder()
  let size = 22 // end of central directory
  for (const [i, name] of names.entries()) {
    const length = encoder.encode(name).length
    // Local header + data descriptor + central header; both headers store the name.
    size += 30 + 16 + 46 + 2 * length + files[i]!.blob.size
    if (length > 0xffff) throw new ValidationError('Shorten the file names before saving this ZIP.')
    if (size >= 0xffffffff) throw new ValidationError(tooLarge)
  }
  const total = files.reduce((sum, f) => sum + f.blob.size, 0)
  const parts: BlobPart[] = []
  let current: { data: Uint8Array; part: Blob } | undefined
  let failure: Error | null = null
  const archive = new Zip((err, data) => {
    if (err) failure = err
    // ZipPassThrough forwards each input view synchronously and unchanged.
    // Identity, not length or contents, distinguishes data from ZIP records.
    else parts.push(current && current.data === data ? current.part : data as BlobPart)
  })
  let done = 0, reads = 0
  try {
    for (const [i, { blob }] of files.entries()) {
      signal?.throwIfAborted()
      const entry = new ZipPassThrough(names[i]!)
      archive.add(entry)
      for (let offset = 0; ; offset += MiB) {
        // A memory-backed read may resolve without a paint or an input event.
        if (reads && reads % 8 === 0) await new Promise(resolve => setTimeout(resolve, 0))
        signal?.throwIfAborted()
        const part = blob.slice(offset, offset + MiB)
        const read = part.arrayBuffer()
        const data = new Uint8Array(await (signal ? abortable(read, signal) : read))
        signal?.throwIfAborted()
        if (data.length !== Math.min(MiB, blob.size - offset)) throw new Error('Incomplete ZIP read')
        const last = offset + MiB >= blob.size
        current = { data, part }
        entry.push(data, last)
        current = undefined
        if (failure) throw failure
        done += data.length; reads++
        progress?.(done, total)
        signal?.throwIfAborted()
        if (last) break
      }
    }
    archive.end()
    if (failure) throw failure
    return new Blob(parts, { type: 'application/zip' })
  } finally { archive.terminate() }
}
