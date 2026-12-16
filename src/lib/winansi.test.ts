import { describe, expect, it } from 'vitest'
import { PDFDocument, StandardFonts } from 'pdf-lib'
import { isWinAnsiText } from './winansi'

describe('isWinAnsiText agrees with pdf-lib HelveticaBold.encodeText', () => {
  it('for every code point up to U+30FF and a sample of astral ones', async () => {
    const font = await (await PDFDocument.create()).embedFont(StandardFonts.HelveticaBold)
    const cps = [...Array(0x3100).keys(), 0x1f512, 0x1f600, 0x20000, 0x10ffff]
    const bad: string[] = []
    for (const c of cps) {
      if (c >= 0xd800 && c <= 0xdfff) continue
      const ch = String.fromCodePoint(c)
      let encodes = true
      try { font.encodeText(ch) } catch { encodes = false }
      if (isWinAnsiText(ch) !== encodes) bad.push(c.toString(16))
    }
    expect(bad).toEqual([])
  })
  it('handles whole strings', () => {
    expect(isWinAnsiText('CONFIDENTIAL – café €5')).toBe(true)
    expect(isWinAnsiText('')).toBe(true)
    expect(isWinAnsiText('गोपनीय')).toBe(false)
    expect(isWinAnsiText('DRAFT 机密')).toBe(false)
    expect(isWinAnsiText('🔒 SECRET')).toBe(false)
    expect(isWinAnsiText('a\nb')).toBe(false)
  })
})
