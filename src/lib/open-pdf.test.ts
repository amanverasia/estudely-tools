import { describe, expect, it, vi } from 'vitest'
import * as lib from 'pdfjs-dist/legacy/build/pdf.mjs'
import { openWith } from './open-pdf'
import { makePdf } from '../test/fixtures'
import { CancelledError, CorruptPdfError } from './errors'

describe('openWith (browser openPdf core, run on the legacy build)', () => {
  it('leaves the caller bytes usable (pdf.js detaches only its copy)', async () => {
    const bytes = await makePdf({ pages: 2 })
    const len = bytes.byteLength
    const doc = await openWith(lib as never, bytes)
    expect((doc as { numPages: number }).numPages).toBe(2)
    expect(bytes.byteLength).toBe(len)
    expect(bytes.buffer.byteLength).toBe(len)
    // Open it again from the same bytes: would fail if the buffer were detached.
    const again = await openWith(lib as never, bytes)
    expect((again as { numPages: number }).numPages).toBe(2)
    await (doc as { loadingTask: { destroy(): Promise<void> } }).loadingTask.destroy()
    await (again as { loadingTask: { destroy(): Promise<void> } }).loadingTask.destroy()
  })
  it('maps unreadable data to CorruptPdfError', async () => {
    await expect(openWith(lib as never, new TextEncoder().encode('not a pdf'))).rejects.toBeInstanceOf(CorruptPdfError)
  })
  it('stops a pending load even if pdf.js never resolves it, without opening the next file', async () => {
    const destroy = vi.fn(async () => {})
    const getDocument = vi.fn(() => ({ promise: new Promise<never>(() => {}), destroy }))
    const engine = { getDocument, PasswordResponses: lib.PasswordResponses }
    const controller = new AbortController()
    const open = () => openWith(engine, new Uint8Array(3), undefined, {}, controller.signal)
    const pending = open()
    controller.abort()
    await expect(pending).rejects.toBeInstanceOf(CancelledError)
    expect(destroy).toHaveBeenCalledOnce()
    await expect(open()).rejects.toBeInstanceOf(CancelledError)
    expect(getDocument).toHaveBeenCalledOnce()
  })
})

describe('control: why openWith copies', () => {
  it('raw getDocument({data}) detaches the caller buffer', async () => {
    const bytes = await makePdf({ pages: 1 })
    const task = (lib as typeof import('pdfjs-dist/legacy/build/pdf.mjs')).getDocument({ data: bytes })
    await task.promise
    expect(bytes.byteLength).toBe(0)
    await task.destroy()
  })
})
