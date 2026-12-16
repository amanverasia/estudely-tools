import { createHash } from 'node:crypto'
import { strToU8, zipSync } from 'fflate'
import { describe, expect, it, vi } from 'vitest'
import { ValidationError } from '../lib/errors'
import { MiB } from '../lib/file-limits'
import type { OutSpec } from '../tools/types'
import { checksums, duplicates, lock } from './files-crypto'
import { compare, folderSize, identify, join, metadata, rename, split } from './files-data'
import { browseZip, createZip, extractZip } from './files-zip'

const signal = new AbortController().signal
const job = (...files: File[]) => ({ files, signal, progress: vi.fn() })
const asFile = (o: OutSpec) => new File([o.bytes as Blob], o.name, { type: o.type })
const marker = 'ESDY-LEAK-7f3a9c'

describe('ZIP directory and extraction', () => {
  it('reads only the footer and directory of a streamed ZIP, then extracts stored entries with descriptors', async () => {
    const data = new Uint8Array(MiB + 7).fill(145)
    const zip = asFile(await createZip([new File([data], 'માહિતી.dat'), new File([], 'માહિતી.dat')], signal))
    const slice = vi.spyOn(zip, 'slice')
    const read = vi.spyOn(zip, 'arrayBuffer')
    expect(await browseZip(zip, signal)).toContain(`માહિતી.dat\t${data.length}\t${data.length}`)
    expect(read).not.toHaveBeenCalled()
    expect(slice.mock.calls.every(([start]) => start! >= data.length)).toBe(true)
    const out = await extractZip(job(zip))
    expect(out.map(o => o.name)).toEqual(['માહિતી.dat', 'માહિતી-2.dat'])
    expect(asFile(out[0]!).size).toBe(data.length)
    expect(asFile(out[1]!).size).toBe(0)
    expect(await compare(job(asFile(out[0]!), new File([data], 'a')))).toContain('Identical')
  })

  it('unpacks Deflate, handles comments, removes paths, numbers collisions and keeps markup inert', async () => {
    const payload = '<svg onload="unused"/>'.repeat(5000)
    const bytes = zipSync({
      'one/': new Uint8Array(),
      'one/a.svg': strToU8(payload),
      '../../A.SVG': strToU8('second'),
      'c:\\folder\\A-2.svg': strToU8('third'),
      'empty.html': new Uint8Array(),
    })
    new DataView(bytes.buffer).setUint16(bytes.length - 2, 4, true)
    const zip = new File([bytes, 'note'], 'test.zip')
    expect(await browseZip(zip, signal)).toContain('one/a.svg')
    const out = await extractZip(job(zip))
    expect(out.map(o => o.name)).toEqual(['a.svg', 'A-2.SVG', 'A-2-2.svg', 'empty.html'])
    expect(out.every(o => o.type === 'application/octet-stream' && (o.bytes as Blob).type === o.type)).toBe(true)
    expect(await Promise.all(out.map(o => asFile(o).text()))).toEqual([payload, 'second', 'third', ''])
  })

  it('bounds declared and actual expansion, rejects encrypted or corrupt data and never quotes names in errors', async () => {
    const bytes = zipSync({ [marker]: new Uint8Array(2 * MiB) })
    const index = new DataView(bytes.buffer).getUint32(bytes.length - 6, true)
    for (const [pos, value] of [[24, 257 * MiB], [24, 1], [16, 0], [8, 1]] as const) {
      const altered = bytes.slice()
      new DataView(altered.buffer).setUint32(index + pos, value, true)
      const file = new File([altered], 'test.zip')
      const failed = extractZip(job(file))
      await expect(failed).rejects.toThrow(ValidationError)
      await expect(failed).rejects.not.toThrow(marker)
    }
    await expect(browseZip(new Blob([marker]), signal)).rejects.toThrow(ValidationError)
  })

  it('stops before reading a cancelled archive', async () => {
    const file = new File([zipSync({ sample: new Uint8Array(20) })], 'test.zip')
    await expect(extractZip({ ...job(file), signal: AbortSignal.abort() })).rejects.toMatchObject({ name: 'AbortError' })
  })
})

describe('Web Crypto', () => {
  it.each(['SHA-256', 'SHA-384', 'SHA-512'] as const)('verifies %s hex digests and reports mismatches', async algorithm => {
    const hash = createHash(algorithm.replace('-', '')).update('abc').digest('hex')
    const ctx = job(new File(['abc'], 'first'), new File(['xyz'], 'second'))
    const report = await checksums(ctx, algorithm, hash.toUpperCase())
    expect(report).toContain(`Match: ${hash}  first`)
    expect(report).toMatch(/Mismatch: [a-f0-9]+ {2}second/)
    await expect(checksums(ctx, algorithm, marker)).rejects.toThrow(ValidationError)
  })

  it('skips unique sizes and keeps same-size files with different bytes out of duplicate groups', async () => {
    const unique = new File(['x'], 'unique')
    const read = vi.spyOn(unique, 'arrayBuffer')
    const report = await duplicates(job(unique, new File(['abc'], 'a'), new File(['xyz'], 'b'), new File(['abc'], 'c')))
    expect(read).not.toHaveBeenCalled()
    expect(report).toContain('#2 a\n#4 c')
    expect(report).not.toContain('#3 b')
  })

  it('encrypts the name and binary bytes, randomizes each run and authenticates the file and password', async () => {
    const source = new File([marker, Uint8Array.of(0, 255, 17)], `${marker} ગુજરાતી.html`, { type: 'text/html' })
    const password = 'a synthetic phrase 🔐'
    const encrypted = asFile(await lock(source, password, 'encrypt', signal))
    const again = asFile(await lock(source, password, 'encrypt', signal))
    expect(encrypted.name).not.toContain(marker)
    expect(await encrypted.text()).not.toContain(marker)
    expect(await compare(job(encrypted, again))).toContain('First difference')
    const reopened = asFile(await lock(encrypted, password, 'decrypt', signal))
    expect(reopened.name).toBe(source.name)
    expect(reopened.type).toBe('application/octet-stream')
    expect(await compare(job(source, reopened))).toContain('Identical')
    const corrupt = new Uint8Array(await encrypted.arrayBuffer())
    corrupt[corrupt.length - 1] = corrupt.at(-1)! ^ 1
    const bad = new File([corrupt], 'renamed')
    await expect(lock(bad, password, 'decrypt', signal)).rejects.toThrow('Could not decrypt')
    await expect(lock(encrypted, marker, 'decrypt', signal)).rejects.toThrow('Could not decrypt')
    corrupt[8] = 2
    await expect(lock(new File([corrupt], 'other'), password, 'decrypt', signal)).rejects.toThrow('version 1')
  })
})

describe('local file operations', () => {
  it('splits and rejoins binary bytes in selection order, preserving the original name and a short last part', async () => {
    const original = new File([Uint8Array.of(1, 0, 254, 3, 255)], 'part.test.html', { type: 'text/html' })
    const parts = split(original, 2).map(asFile)
    expect(parts.map(f => f.size)).toEqual([2, 2, 1])
    expect(parts[0]!.name).toBe('part.test.html.part001')
    const joined = asFile(join(parts, ''))
    expect(joined.name).toBe(original.name)
    expect(joined.type).toBe('application/octet-stream')
    expect(await compare(job(joined, original))).toContain('Identical')
    expect(await compare(job(asFile(join(parts.reverse(), 'other')), original))).toContain('offset 0')
    expect(() => split(new File([new Uint8Array(1001)], 'many'), 1)).toThrow(ValidationError)
  })

  it.each([
    ['a'.repeat(243), 'a'.repeat(243)],
    ['a'.repeat(244), 'a'.repeat(243)],
    ['頁'.repeat(80) + '📄', '頁'.repeat(80)],
  ])('reserves space for .txt and every part number at the byte boundary (case %#)', async (stem, expected) => {
    const parts = split(new File(['ABCD'], `${stem}.txt`), 2).map(asFile)
    expect(parts.map(f => f.name)).toEqual([`${expected}.txt.part001`, `${expected}.txt.part002`])
    const joined = asFile(join(parts, ''))
    expect(joined.name).toBe(`${expected}.txt`)
    expect(await joined.text()).toBe('ABCD')
  })

  it('reserves four digits for every part in a 1,000-file split', () => {
    const names = split(new File([new Uint8Array(1000)], 'a'.repeat(243) + '.bin'), 1).map(f => f.name)
    expect(new Set(names).size).toBe(1000)
    expect(names[0]).toBe('a'.repeat(242) + '.bin.part0001')
    expect(names.at(-1)).toBe('a'.repeat(242) + '.bin.part1000')
  })

  it('keeps the inferred Join name consistent if shortening exposes a trailing space', () => {
    const stem = 'a'.repeat(246)
    const parts = split(new File(['AB'], `${stem} tail`), 1).map(asFile)
    expect(parts[0]!.name).toBe(`${stem}.part001`)
    expect(join(parts, '').name).toBe(stem)
  })

  it('compares across a slice boundary and distinguishes a prefix from a byte difference', async () => {
    const bytes = new Uint8Array(MiB)
    const left = new File([bytes, 'a'], 'left')
    const read = vi.spyOn(left, 'arrayBuffer')
    expect(await compare(job(left, new File([bytes], 'prefix')))).toContain('end of file')
    expect(await compare(job(left, new File([bytes, 'b'], 'right')))).toContain(`byte ${MiB + 1} (offset ${MiB}`)
    expect(read).not.toHaveBeenCalled()
  })

  it('renames in order without propagating active browser types or changing contents', async () => {
    const first = new File(['hi'], 'input.html', { type: 'text/html' })
    const out = rename([first, new File([], 'raw')], 'photo/', '-new', 9, 3)
    expect(out.map(o => o.name)).toEqual(['photo_009-new.html', 'photo_010-new'])
    expect((out[0]!.bytes as Blob).type).toBe('application/octet-stream')
    expect(await asFile(out[0]!).text()).toBe('hi')
  })

  it('distinguishes browser metadata from content signatures and totals nested folders once', async () => {
    const a = new File(['%PDF-'], 'wrong.png', { type: 'image/png', lastModified: 0 })
    const b = new File(['abc'], 'b')
    Object.defineProperty(a, 'webkitRelativePath', { value: 'root/sub/wrong.png' })
    Object.defineProperty(b, 'webkitRelativePath', { value: 'root/b' })
    expect(await identify(a, signal)).toBe('PDF')
    expect(await identify(b, signal)).toBe('Unknown signature')
    expect(metadata(a)).toContain('5 bytes\nLast modified: 1970-01-01T00:00:00.000Z\nBrowser type: image/png')
    const report = folderSize([a, b])
    expect(report).toContain('100.0%\t8 bytes\troot/\n62.5%\t5 bytes\troot/sub/')
    expect(report).toContain('37.5%\t3 bytes\troot/b')
  })
})
