import { unzipSync } from 'fflate'
import { afterEach, expect, it, vi } from 'vitest'
import { MiB } from './file-limits'
import { zipBlobs } from './zip'

afterEach(() => { vi.unstubAllGlobals() })

it('composes a stored archive from immutable results and only materialises the ZIP records again', async () => {
  const files = Array.from({ length: 8 }, (_, i) => ({
    name: `photo-00${i + 1}.jpg`,
    blob: new Blob([new Uint8Array(MiB + 257).fill(i + 1)]),
  }))
  // Count bytes passed to Blob as raw buffers, not the size of a Blob made
  // from other Blobs. This does not measure browser-internal allocations.
  let copied = 0, maxRead = 0, reading = 0, peakReads = 0
  vi.stubGlobal('Blob', class extends Blob {
    constructor(parts: BlobPart[] = [], options?: BlobPropertyBag) {
      super(parts, options)
      for (const part of parts) {
        if (ArrayBuffer.isView(part) || part instanceof ArrayBuffer) copied += part.byteLength
      }
    }
  })
  for (const { blob } of files) {
    const slice = blob.slice.bind(blob)
    vi.spyOn(blob, 'slice').mockImplementation((...args) => {
      const part = slice(...args)
      const read = part.arrayBuffer.bind(part)
      part.arrayBuffer = async () => {
        maxRead = Math.max(maxRead, part.size)
        peakReads = Math.max(peakReads, ++reading)
        try { return await read() } finally { reading-- }
      }
      return part
    })
  }
  const zip = await zipBlobs(files)
  const payload = files.reduce((n, f) => n + f.blob.size, 0)
  expect(peakReads).toBe(1)
  expect(maxRead).toBeLessThanOrEqual(MiB)
  expect(copied).toBe(zip.size - payload)
  const entries = unzipSync(new Uint8Array(await zip.arrayBuffer()))
  expect(Object.keys(entries)).toEqual(files.map(f => f.name))
  for (const [i, file] of files.entries()) {
    expect(entries[file.name]?.length).toBe(file.blob.size)
    expect(entries[file.name]?.every(b => b === i + 1)).toBe(true)
  }
})

it('reports bytes across entries and honours Cancel before the next CRC read', async () => {
  const ac = new AbortController()
  const file = new Blob([new Uint8Array(2 * MiB + 7)])
  const slice = vi.spyOn(file, 'slice')
  const progress = vi.fn((done: number) => { if (done > MiB) ac.abort() })
  const files = [{ name: 'a', blob: new Blob(['one']) }, { name: 'b', blob: file }]
  await expect(zipBlobs(files, ac.signal, progress)).rejects.toMatchObject({ name: 'AbortError' })
  expect(slice).toHaveBeenCalledTimes(1)
  expect(progress.mock.calls).toEqual([[3, file.size + 3], [MiB + 3, file.size + 3]])
  const zip = await zipBlobs(files)
  expect(Object.keys(unzipSync(new Uint8Array(await zip.arrayBuffer())))).toEqual(['a', 'b'])
})

it('refuses a truncated slice rather than saving an incomplete ZIP', async () => {
  const blob = new Blob(['abc'])
  vi.spyOn(blob, 'slice').mockReturnValue(new Blob(['a']))
  await expect(zipBlobs([{ name: 'a.pdf', blob }])).rejects.toThrow('Incomplete ZIP read')
})
