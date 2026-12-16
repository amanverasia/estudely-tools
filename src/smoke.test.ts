import { describe, expect, it } from 'vitest'
import html from '../index.html?raw'
import headers from '../public/_headers?raw'

describe('scaffold', () => {
  it('index.html has only external scripts and no inline handlers', () => {
    for (const [, attrs, body] of html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/gi)) {
      expect(attrs).toMatch(/\bsrc=/)
      expect(body!.trim()).toBe('')
    }
    expect(html).not.toMatch(/\son[a-z]+\s*=/i)
    expect(html).not.toMatch(/googleapis|gstatic|cdn\.|unpkg|jsdelivr/i)
  })
  it('CSP keeps connect-src to self and sets isolation headers', () => {
    expect(headers).toMatch(/connect-src 'self';/)
    expect(headers).toMatch(/worker-src 'self';/)
    expect(headers).toMatch(/img-src 'self' blob:;/)
    expect(headers).toMatch(/Cross-Origin-Embedder-Policy: require-corp/)
    expect(headers).toMatch(/Cross-Origin-Opener-Policy: same-origin/)
  })
})
