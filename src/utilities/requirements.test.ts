import { describe, expect, it } from 'vitest'
import { parseRequirements } from './requirements'

const standard = 'Photograph: 200 × 230 pixels, JPEG, 20–50 KB. Signature: 140 × 60 pixels, 10–20 KB. Certificates: PDF, maximum 500 KB.'

describe('pasted application instructions', () => {
  it('isolates roles even on one line and never borrows a missing format', () => {
    const draft = parseRequirements(standard)
    expect(draft.warnings).toEqual([])
    expect(draft.items).toEqual([
      { part: 'photo', width: 200, height: 230, format: 'JPEG', minKB: 20, maxKB: 50, warnings: [] },
      { part: 'signature', width: 140, height: 60, minKB: 10, maxKB: 20, warnings: [expect.stringMatching(/Format not specified/)] },
      { part: 'certificates', format: 'PDF', maxKB: 500, warnings: [] },
    ])
    expect(parseRequirements(standard)).toEqual(draft)
  })

  it.each([
    'PHOTO: JPG, 200px X 230px, 20KB-50KB',
    'Photo : 200 by 230 pixels JPG between 20 and 50 kilobytes',
    'Photograph:200×230px\n.jpeg\n20 KiB\u00a0— 50 kB',
    'photo JPG 200 * 230 pixel, 20 to 50 K B',
    'Photo JPG 200x230px, minimum 20 KB; MAX. size: 50 KB',
    'Photograph: JPG 200 x 230 px; 20 KB min, 50 KB max',
    'Photo 200x230pixels jpeg 20480 bytes − 50 KiB',
  ])('recognises spacing, units and separators: %s', text => {
    expect(parseRequirements(text).items[0]).toEqual({
      part: 'photo', format: 'JPEG', width: 200, height: 230, minKB: 20, maxKB: 50, warnings: [],
    })
  })

  it('reads separate lower and upper bounds, different formats and explicit certificate status', () => {
    const result = parseRequirements('Certificate (mandatory): PDF up to 0.5 MB; Signature 140×60 px PNG, at least 10 kbytes and at most 20 KB.')
    expect(result.items).toEqual([
      { part: 'certificates', format: 'PDF', required: true, maxKB: 512, warnings: [] },
      { part: 'signature', format: 'PNG', width: 140, height: 60, minKB: 10, maxKB: 20, warnings: [] },
    ])
    expect(result.warnings.join(' ')).toMatch(/Photograph instructions missing/)
  })

  it.each([
    ['Required certificates: PDF, maximum 500 KB.', true],
    ['Mandatory: Certificates PDF, max 500 KB', true],
    ['Certificates: not mandatory. PDF, maximum 500 KB.', false],
    ['Not required certificates: PDF maximum 500 KB.', false],
    ['Certificates: not optional, PDF max 500 KB.', true],
    ['Optional certificates: PDF up to 500 kB.', false],
  ] as const)('binds the qualifier to the correct role: %s', (text, required) => {
    const [signature, certificates] = parseRequirements(`Signature: 140×60 px, JPG, 10-20KB. ${text}`).items
    expect(signature?.warnings).toEqual([])
    expect(certificates).toEqual({ part: 'certificates', format: 'PDF', maxKB: 500, required, warnings: [] })
  })

  it.each(['Required certificates: optional PDF', 'Certificates: not mandatory unless shortlisted', 'Certificates may be required'])(
    'does not turn an uncertain qualifier into a requirement: %s', text => {
      const item = parseRequirements(text).items[0]!
      expect(item.required).toBeUndefined()
      expect(item.warnings.join(' ')).toMatch(/Unclear whether/)
    })

  it('leaves contradictions blank rather than quietly choosing a value', () => {
    const result = parseRequirements('Photo 100x200 px or 130x200 px in JPEG/PNG. 50–20KB. Signature: min 6 KB max 19 KB. Signature max 30 KB.')
    const [photo, mark] = result.items
    expect(photo).toEqual({ part: 'photo', warnings: expect.arrayContaining([
      expect.stringMatching(/Conflicting dimensions/), expect.stringMatching(/Contradictory size/), expect.stringMatching(/Ambiguous formats/),
    ]) })
    expect(mark?.warnings.join(' ')).toMatch(/more than once.*Contradictory/)
    expect(mark?.maxKB).toBeUndefined()
  })

  it('flags incomplete, physical, imprecise or unsupported instructions without changing their units', () => {
    const draft = parseRequirements('Signature: 35 × 45 mm, 12 KB. Cert: optional PDF maximum 0.1234 MB.')
    expect(draft.items[0]?.warnings.join(' ')).toMatch(/not image pixels.*Unclear/)
    expect(draft.items[0]?.width).toBeUndefined()
    expect(draft.items[0]?.maxKB).toBeUndefined()
    expect(draft.items[1]?.warnings.join(' ')).toMatch(/cannot be entered exactly/)
    expect(draft.items[1]?.required).toBe(false)
    expect(draft.items[1]?.maxKB).toBeUndefined()
    expect(parseRequirements('120 × 90 pixels').items).toEqual([])
    expect(parseRequirements('Photo: JPEG, 200x250').items[0]?.warnings.join(' ')).toMatch(/No dimension unit/)
    expect(parseRequirements('Photo 200x230px AVIF 10-30 KB').items[0]?.warnings.join(' ')).toMatch(/unavailable/)
  })
})
