import { describe, expect, it, vi } from 'vitest'
import { serveFromMemory, type FetchScope } from './memory-fetch'

describe('serveFromMemory', () => {
  it('answers the registered URL from memory, any number of times, and forwards the rest', async () => {
    const real = vi.fn(async () => new Response('net'))
    const scope: FetchScope = { fetch: real as unknown as typeof fetch, location: { href: 'https://pdf.test/assets/ops.worker.js' } }
    serveFromMemory(scope, '/assets/q.wasm', new Uint8Array([0, 97, 115, 109]).buffer, 'application/wasm')
    for (let i = 0; i < 2; i++) {
      const r = await scope.fetch('https://pdf.test/assets/q.wasm', { credentials: 'same-origin' })
      expect(r.headers.get('content-type')).toBe('application/wasm')
      expect([...new Uint8Array(await r.arrayBuffer())]).toEqual([0, 97, 115, 109])
    }
    expect(real).not.toHaveBeenCalled()
    expect(await (await scope.fetch('/other.js')).text()).toBe('net')
    expect(real).toHaveBeenCalledTimes(1)
  })
})
