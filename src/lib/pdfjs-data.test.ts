import { beforeEach, describe, expect, it, vi } from 'vitest'
import { RecordingBinaryDataFactory, fetchResource, resetResourceCacheForTests, resourceFailureCount } from './pdfjs-data'

const ok = (bytes: number[]) => vi.fn(async () => new Response(new Uint8Array(bytes)))

describe('pdf.js data fetching', () => {
  beforeEach(resetResourceCacheForTests)
  it('keeps a fetched resource in memory (works after the network goes away)', async () => {
    const f = ok([1, 2, 3])
    expect([...await fetchResource('/a.ttf', f)]).toEqual([1, 2, 3])
    const down = vi.fn(async () => { throw new TypeError('offline') })
    expect([...await fetchResource('/a.ttf', down)]).toEqual([1, 2, 3])
    expect(down).not.toHaveBeenCalled()
    expect(resourceFailureCount()).toBe(0)
  })
  it('records a failed fetch and throws', async () => {
    await expect(fetchResource('/b.ttf', vi.fn(async () => { throw new TypeError('offline') }))).rejects.toThrow(/Unable to load/)
    await expect(fetchResource('/c.ttf', vi.fn(async () => new Response('', { status: 404 })))).rejects.toThrow()
    expect(resourceFailureCount()).toBe(2)
  })
  it('does not count a best-effort warm-up failure', async () => {
    await expect(fetchResource('/d.ttf', vi.fn(async () => { throw new TypeError('x') }), false)).rejects.toThrow()
    expect(resourceFailureCount()).toBe(0)
  })
  it('the factory joins the base url and filename', async () => {
    const spy = vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response(new Uint8Array([9])))
    const fac = new RecordingBinaryDataFactory({ standardFontDataUrl: '/pdfjs/standard_fonts/' })
    expect([...await fac.fetch({ kind: 'standardFontDataUrl', filename: 'X.pfb' })]).toEqual([9])
    expect(spy).toHaveBeenCalledWith('/pdfjs/standard_fonts/X.pfb')
    await expect(fac.fetch({ kind: 'wasmUrl', filename: 'y.wasm' })).rejects.toThrow(/wasmUrl/)
    spy.mockRestore()
  })
})
