import { describe, expect, it } from 'vitest'
import { outName, safeBase, uniqueNames } from './names'

describe('names', () => {
  it('safeBase strips extension, path separators and control chars, keeps unicode', () => {
    expect(safeBase('Report Final.PDF')).toBe('Report Final')
    expect(safeBase('../../etc/passwd.pdf')).toBe('passwd')
    expect(safeBase('C:\\Users\\a\\scan.pdf')).toBe('scan')
    expect(safeBase('रिपोर्ट.pdf')).toBe('रिपोर्ट')
    expect(safeBase('a\u0000b:c*?.pdf')).toBe('a_b_c__')
    expect(safeBase('.pdf')).toBe('document')
  })
  it('outName joins base, suffix and extension and caps length', () => {
    expect(outName('report.pdf', 'merged', 'pdf')).toBe('report-merged.pdf')
    expect(outName('x'.repeat(300) + '.pdf', 'p1', 'png').length).toBeLessThanOrEqual(120)
  })
  it('budgets both UTF-8 bytes and characters without splitting the stem or dropping the extension', () => {
    expect(outName('頁'.repeat(83) + '.pdf', 'pages-1-2', 'pdf')).toBe('頁'.repeat(80) + '-pages-1-2.pdf')
    expect(outName('📄'.repeat(60) + '.pdf', 'p1', 'png')).toBe('📄'.repeat(56) + '-p1.png')
    expect(outName('report.pdf', '頁'.repeat(100), 'pdf')).toBe('report-result.pdf')
  })
  it('uniqueNames de-duplicates case-insensitively before the extension', () => {
    expect(uniqueNames(['a.pdf', 'A.pdf', 'a.pdf', 'b.pdf'])).toEqual(['a.pdf', 'A-2.pdf', 'a-3.pdf', 'b.pdf'])
  })
  it('numbers collisions after shortening and makes room for the number within 255 bytes', () => {
    const prefix = '頁'.repeat(83)
    const full = `${prefix}ab.pdf`
    const names = uniqueNames([full, `${prefix}-2.pdf`, `${prefix}ABc.pdf`, full])
    expect(names).toEqual([full, `${prefix}-2.pdf`, `${prefix}-3.pdf`, `${prefix}-4.pdf`])
    expect(uniqueNames(names)).toEqual(names)
  })
  it('uniqueNames never produces a duplicate, even when a generated name matches a later input', () => {
    for (const input of [['a.pdf', 'a.pdf', 'a-2.pdf'], ['a.pdf', 'a-2.pdf', 'a.pdf'], ['x', 'x', 'X-2', 'x']]) {
      const out = uniqueNames(input)
      expect(new Set(out.map(n => n.toLowerCase())).size).toBe(out.length)
    }
    expect(uniqueNames(['a.pdf', 'a.pdf', 'a-2.pdf'])).toEqual(['a.pdf', 'a-2.pdf', 'a-2-2.pdf'])
  })
})
