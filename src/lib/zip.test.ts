// src/lib/zip.test.ts
import { describe, expect, it } from 'vitest'
import { unzipSync } from 'fflate'
import { zipFiles } from './zip'
import { formatBytes } from './bytes'

describe('zipFiles', () => {
  it('stores every file under a unique name', () => {
    const z = unzipSync(zipFiles([{ name: 'a.pdf', bytes: new Uint8Array([1]) }, { name: 'a.pdf', bytes: new Uint8Array([2]) }]))
    expect(Object.keys(z).sort()).toEqual(['a-2.pdf', 'a.pdf'])
    expect([...z['a-2.pdf']!]).toEqual([2])
  })
})
describe('formatBytes', () => {
  it('formats', () => { expect(formatBytes(512)).toBe('512 B'); expect(formatBytes(1536)).toBe('1.5 KB'); expect(formatBytes(50 * 1024 * 1024)).toBe('50 MB') })
})

describe('zipBlobs', () => {
  it('preserves chunk boundaries, empty files and unique names', async () => {
    const { zipBlobs } = await import('./zip')
    const data = new Uint8Array(1024 * 1024 + 2).fill(8)
    data[data.length - 1] = 42
    const zip = await zipBlobs([{ name: 'a.pdf', blob: new Blob([data]) }, { name: 'a.pdf', blob: new Blob() }])
    const entries = unzipSync(new Uint8Array(await zip.arrayBuffer()))
    expect(entries['a.pdf']?.length).toBe(data.length)
    expect(entries['a.pdf']?.at(-1)).toBe(42)
    expect(entries['a-2.pdf']?.length).toBe(0)
  })
})
