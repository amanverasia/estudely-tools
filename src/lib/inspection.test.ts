import { readFileSync } from 'node:fs'
import { describe, expect, it, vi } from 'vitest'
import { PDFDocument } from 'pdf-lib'
import { OPS } from 'pdfjs-dist'
import { LEAK_MARKER } from '../test/fixtures'
import { nodeQpdfFactory } from '../test/qpdf-node'
import { MiB } from './file-limits'
import { inspectFiles } from './inspection'
import { imagePage } from './inspection-pdf'
import { gpsJpeg } from './inspection.fixture'
import { encryptPdf } from './qpdf-ops'

// Exercise the real page operators without a browser worker or font requests.
vi.mock('pdfjs-dist', async () => {
  const lib = await import('pdfjs-dist/legacy/build/pdf.mjs')
  return { ...lib, GlobalWorkerOptions: {}, getDocument: (options: object) =>
    lib.getDocument({ ...options, useSystemFonts: true, standardFontDataUrl: undefined }) }
})

const inspect = (files: File[]) => inspectFiles(files, new AbortController().signal)
const png = readFileSync(new URL('../../tests/fixtures/landscape.png', import.meta.url))
const jpeg = readFileSync(new URL('../../tests/fixtures/landscape-orient1.jpg', import.meta.url))

async function pdf(pages: ('image' | 'text' | 'logo' | 'empty' | 'offscreen')[]) {
  const doc = await PDFDocument.create()
  const image = await doc.embedPng(png)
  for (const type of pages) {
    const page = doc.addPage([300, 300])
    const size = type === 'logo' ? 30 : 300
    if (type !== 'empty') page.drawImage(image, { x: type === 'offscreen' ? 400 : 0, y: 0, width: size, height: size })
    if (type === 'text') page.drawText(LEAK_MARKER)
  }
  return doc.save()
}

describe('optional file inspection', () => {
  it('checks actual drawing instructions across a PDF, excluding blanks, logos, text layers and mixed samples', async () => {
    const files = await Promise.all(([['image', 'image'], ['empty'], ['logo'], ['text'], ['offscreen'], ['image', 'image', 'image', 'image', 'text']] as const)
      .map(async pages => new File([new Uint8Array(await pdf([...pages]))], 'document.pdf')))
    const report = await inspect(files)
    expect(report.notes).toEqual([])
    expect(report.findings.map(f => f.kind)).toEqual(['scan'])
    expect(report.findings[0]?.matches.map(m => m.index)).toEqual([0])
    expect(JSON.stringify(report)).not.toContain(LEAK_MARKER)
  })

  it('skips a compact PDF with too many drawing operations and still recognises the next scan', async () => {
    const doc = await PDFDocument.create()
    const page = doc.addPage([300, 300])
    const stream = doc.context.flateStream('1 w\n'.repeat(24_000))
    page.node.addContentStream(doc.context.register(stream))
    const report = await inspect([
      new File([new Uint8Array(await doc.save())], `${LEAK_MARKER}.pdf`),
      new File([new Uint8Array(await pdf(['image']))], 'scan.pdf'),
    ])
    expect(report.notes.join(' ')).toMatch(/File 1: .*too complex/)
    expect(report.findings.find(f => f.kind === 'scan')?.matches.map(m => m.index)).toEqual([1])
    expect(JSON.stringify(report)).not.toContain(LEAK_MARKER)
  })

  it('distinguishes password protection from an unreadable document and continues with later files', async () => {
    const bytes = await pdf(['image'])
    const protectedBytes = await encryptPdf(nodeQpdfFactory, bytes, { userPassword: LEAK_MARKER, ownerPassword: '' })
    const qpdf = await nodeQpdfFactory({ printErr: () => {} })
    qpdf.FS.writeFile('/in.pdf', bytes)
    qpdf.callMain(['--encrypt', '--user-password=', `--owner-password=${LEAK_MARKER}`, '--bits=256', '--', '/in.pdf', '/owner.pdf'])
    const report = await inspect([
      new File([new Uint8Array(protectedBytes)], 'private.pdf'),
      new File([`%PDF-1.7\n${LEAK_MARKER}`], `${LEAK_MARKER}.pdf`),
      new File([png], 'wrong.jpg'),
      new File([new Uint8Array(qpdf.FS.readFile('/owner.pdf'))], 'owner.pdf'),
    ])
    expect(report.findings.find(f => f.kind === 'protected')?.matches.map(m => m.index)).toEqual([0, 3])
    expect(report.findings.find(f => f.kind === 'mismatch')?.matches[0]?.index).toBe(2)
    expect(report.findings.some(f => f.kind === 'scan')).toBe(false)
    expect(report.notes.join(' ')).toMatch(/file 2/i)
    expect(JSON.stringify(report)).not.toContain(LEAK_MARKER)
  })

  it('uses real GPS fields, never strings or ordinary EXIF tags, and keeps coordinates out of the report', async () => {
    const report = await inspect([
      new File([jpeg, 'GPSLatitude GPSLongitude'], 'first.JPEG'),
      new File([gpsJpeg(jpeg)], 'second.jpg', { type: 'image/jpeg' }),
      new File([png], 'third.png'),
    ])
    expect(report.findings.map(f => f.kind)).toEqual(['gps'])
    expect(report.findings[0]?.matches.map(m => m.index)).toEqual([1])
    expect(JSON.stringify(report)).not.toMatch(/23\.5|72\.75/)
  })

  it('reads just image headers for oversized pictures and distinguishes pixels from byte size', async () => {
    const header = Buffer.from(png)
    header.writeUInt32BE(6000, 16)
    header.writeUInt32BE(4000, 20)
    const large = new File([png], 'large.png')
    Object.defineProperty(large, 'size', { value: 100 * MiB })
    const full = vi.spyOn(large, 'arrayBuffer')
    const slice = vi.spyOn(large, 'slice')
    const report = await inspect([new File([header], 'wide.png'), large])
    expect(report.findings.find(f => f.kind === 'dimensions')?.matches).toMatchObject([{ index: 0, detail: '6000 × 4000 px' }])
    expect(report.findings.find(f => f.kind === 'large')?.matches).toMatchObject([{ index: 1 }])
    expect(full).not.toHaveBeenCalled()
    expect(slice.mock.calls.every(([, end]) => end! <= 256 * 1024)).toBe(true)
  })

  it('checks known signatures and declared type against extensions without guessing unknown data or mislabelling aliases and containers', async () => {
    const files = [
      new File([png], 'actually.png', { type: 'application/octet-stream' }),
      new File([jpeg], 'photo.JpG', { type: 'image/jpeg' }),
      new File(['PK\x03\x04container'], 'document.docx'),
      new File(['not an image'], 'unknown.jpg'),
      new File([png], 'wrong.pdf', { type: 'application/pdf' }),
      new File(['unknown bytes'], 'wrong.txt', { type: 'image/png' }),
      new File([jpeg], 'wrong.png', { type: 'image/png' }),
      new File(['BMI,Height\n18,164'], 'data.csv', { type: 'text/csv' }),
      new File(['RIFF\x04\x00\x00\x00WAVE'], 'sound.pdf'),
    ]
    const report = await inspect(files)
    const mismatch = report.findings.find(f => f.kind === 'mismatch')!
    expect(mismatch.matches.map(m => m.index)).toEqual([4, 5, 6, 8])
    expect(mismatch.matches[0]?.detail).toMatch(/PNG.*PDF/)
    expect(report.findings.some(f => f.kind === 'scan')).toBe(false)
    expect(report.notes.join(' ')).toMatch(/files? 4/i)
  })

  it('requires matching whole-file content, retaining interleaved groups and repeated picks in order', async () => {
    const a = new File(['a'.repeat(8192) + 'A'], 'same.txt')
    const b = new File(['a'.repeat(8192) + 'B'], 'same.txt')
    const other = new File(['a'.repeat(8192) + 'C'], 'same.txt')
    const files = [a, b, other, b, new File([a], 'renamed.txt'), a]
    const report = await inspect(files)
    expect(report.findings.map(f => f.kind)).toEqual(['duplicates'])
    expect(report.findings[0]?.matches.map(m => m.index)).toEqual([0, 1, 3, 4, 5])
    expect(JSON.stringify(report)).not.toMatch(/[0-9a-f]{64}/)
  })

  it('bounds whole-file work and file count, with explicit skipped checks instead of prefix matches', async () => {
    const huge = new File(['%PDF-'], 'huge.pdf')
    Object.defineProperty(huge, 'size', { value: 200 * MiB })
    const full = vi.spyOn(huge, 'arrayBuffer')
    const progress = vi.fn()
    const report = await inspectFiles(Array<File>(100).fill(huge), new AbortController().signal, progress)
    expect(progress.mock.calls.length).toBeGreaterThan(1)
    expect(progress.mock.calls.length).toBeLessThan(100)
    expect(full).not.toHaveBeenCalled()
    expect(report.findings).toEqual([])
    expect(report.notes.join(' ')).toMatch(/first .* files/i)
    expect(report.notes.join(' ')).toMatch(/MiB/)
  })

  it('stops full reads at the shared budget but still checks later headers', async () => {
    const candidate = new File([new Uint8Array(8 * MiB)], 'large.bin')
    const full = vi.spyOn(candidate, 'arrayBuffer')
    const report = await inspect([...Array<File>(5).fill(candidate), new File([png], 'wrong.pdf')])
    expect(full).toHaveBeenCalledTimes(4)
    expect(report.findings.find(f => f.kind === 'duplicates')?.matches.map(m => m.index)).toEqual([0, 1, 2, 3])
    expect(report.notes.join(' ')).toMatch(/File 5: .*32 MiB/)
    expect(report.findings.find(f => f.kind === 'mismatch')?.matches[0]?.index).toBe(5)
  })

  it('reports read failures by position, and stops immediately during a stalled read', async () => {
    const unreadable = new File(['x'], LEAK_MARKER)
    vi.spyOn(unreadable, 'slice').mockImplementation(() => { throw new Error(LEAK_MARKER) })
    const next = new File([png], 'sample.jpg')
    const report = await inspect([unreadable, next])
    expect(report.notes.join(' ')).toMatch(/file 1/i)
    expect(JSON.stringify(report)).not.toContain(LEAK_MARKER)
    expect(report.findings[0]?.matches.map(m => m.index)).toEqual([1])
    const stalled = new File(['x'], 'stalled')
    vi.spyOn(stalled, 'slice').mockReturnValue(Object.assign(new Blob(), { arrayBuffer: () => new Promise<ArrayBuffer>(() => {}) }))
    const read = vi.spyOn(next, 'slice')
    const abort = new AbortController()
    const job = inspectFiles([stalled, next], abort.signal)
    abort.abort()
    await expect(job).rejects.toThrow()
    expect(read).not.toHaveBeenCalled()
  })
})

describe('streamed PDF drawing checks', () => {
  const view = [0, 0, 300, 300]
  const transform = { fnArray: [OPS.transform], argsArray: [[300, 0, 0, 300, 0, 0]], lastChunk: false }
  const picture = { fnArray: [OPS.paintImageXObject], argsArray: [[]], lastChunk: false }

  it('keeps the transform across chunks and only recommends a scan after a complete page without text', async () => {
    for (const kind of ['scan', 'late text', 'truncated']) {
      const cancel = vi.fn()
      const stream = new ReadableStream({
        start(controller) {
          controller.enqueue(transform)
          controller.enqueue({ ...picture, lastChunk: kind === 'scan' })
          if (kind === 'late text') controller.enqueue({ fnArray: [OPS.beginText], argsArray: [null], lastChunk: false })
          else controller.close()
        },
        cancel,
      })
      const check = imagePage(view, stream, new AbortController().signal)
      if (kind === 'truncated') await expect(check).rejects.toThrow(/incomplete/i)
      else await expect(check).resolves.toBe(kind === 'scan')
      if (kind === 'late text') expect(cancel).toHaveBeenCalledOnce()
      expect(stream.locked).toBe(false)
    }
  })

  it('cancels an unfinished producer at the first over-budget chunk, without consuming its tail', async () => {
    const cancel = vi.fn()
    let pulls = 0
    const stream = new ReadableStream({
      pull(controller) {
        if (++pulls > 11) throw new Error('Read beyond budget')
        controller.enqueue({ fnArray: Array(1000).fill(OPS.setLineWidth), argsArray: Array(1000).fill([1]), lastChunk: false })
      },
      cancel,
    }, { highWaterMark: 0 })
    await expect(imagePage(view, stream, new AbortController().signal)).rejects.toThrow(/complex/i)
    expect(pulls).toBe(11)
    expect(cancel).toHaveBeenCalledOnce()
    expect(stream.locked).toBe(false)
  })

  it('interrupts a stalled read without waiting for a worker cancellation acknowledgement', async () => {
    const cancel = vi.fn(() => new Promise<void>(() => {}))
    const stream = new ReadableStream({ cancel })
    const abort = new AbortController()
    const check = imagePage(view, stream, abort.signal)
    abort.abort()
    await expect(check).rejects.toThrow()
    expect(cancel).toHaveBeenCalledOnce()
    expect(stream.locked).toBe(false)
  })
})
