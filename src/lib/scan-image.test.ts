import { afterEach, expect, it, vi } from 'vitest'
import { decodeImage } from './scan-image'

afterEach(() => vi.unstubAllGlobals())

it('closes a late photo bitmap without painting it after switching photos', async () => {
  const ac = new AbortController(), close = vi.fn()
  vi.stubGlobal('createImageBitmap', async () => ({ width: 1200, height: 900, close }))
  const pending = decodeImage(new Blob(['synthetic']), 800, ac.signal)
  ac.abort()
  await expect(pending).rejects.toMatchObject({ name: 'CancelledError' })
  expect(close).toHaveBeenCalledOnce()
})

it('does not start the fallback decode after the form has gone away', async () => {
  const ac = new AbortController()
  const decode = vi.fn().mockRejectedValue(new Error('unsupported option'))
  vi.stubGlobal('createImageBitmap', decode)
  const pending = decodeImage(new Blob(['synthetic']), 800, ac.signal)
  ac.abort()
  await expect(pending).rejects.toMatchObject({ name: 'CancelledError' })
  expect(decode).toHaveBeenCalledOnce()
})
