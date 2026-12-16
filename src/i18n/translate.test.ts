import { describe, expect, it } from 'vitest'
import { catalog, categories, searchTools } from '../tools/catalog'
import { directory } from './directory'
import { translate } from './translate'

describe('the local directory', () => {
  for (const lang of ['hi', 'gu'] as const) {
    const alphabet = lang === 'hi' ? /\p{Script=Devanagari}/u : /\p{Script=Gujarati}/u
    it(`has a ${lang} name and explanation for every tool and collection`, () => {
      for (const tool of catalog) {
        expect(directory[tool.title], tool.id).toBeDefined()
        expect(translate(tool.title, lang), tool.id).toMatch(alphabet)
        expect(translate(tool.blurb, lang), tool.id).toMatch(alphabet)
      }
      for (const title of Object.values(categories)) {
        if (title !== 'PDF') expect(translate(title, lang), title).toMatch(alphabet)
      }
    })
    it(`finds every exact ${lang} name first, even with the default English interface`, () => {
      for (const tool of catalog) {
        const title = translate(tool.title, lang)
        expect(searchTools(title)[0]?.id, title).toBe(tool.id)
      }
    })
  }
  it.each([
    ['PDF जोड़ें', 'merge'], ['પી ડી એફ જોડો', 'merge'], ['pdf jodo', 'merge'], ['पीडीएफ मिलाएं', 'merge'],
    ['पीडीएफ का साइज कम करें', 'compress'], ['PDFનું કદ ઓછું કરો', 'compress'], ['pdf chhota karo', 'compress'],
    ['ફોટો કાપો', 'crop-image'], ['फ़ोटो ५० KB', 'target-size'], ['સહી ૧૦–૨૦ કેબી', 'signature'],
    ['आवेदन photo २० से ५० केबी', 'form-photo'], ['arji photo', 'form-photo'], ['hastakshar 20kb', 'signature'],
    ['शब्द गिनती', 'word-count'], ['શબ્દ ગણતરી', 'word-count'], ['shabd ginti', 'word-count'],
    ['हाजिरी', 'attendance'], ['ઉંમર', 'age-cutoff'], ['પાસવર્ડ દૂર કરો', 'unlock'],
    ['mail merge', 'personalise'], ['bulk certificates', 'personalise'], ['પ્રમાણપત્ર CSV', 'personalise'],
  ])('ranks %s first', (query, expected) => expect(searchTools(query)[0]?.id).toBe(expected))

  it.each([
    ['फोटो से PDF', 'images-to-pdf', 'pdf-to-images'],
    ['PDF માંથી ફોટો', 'pdf-to-images', 'images-to-pdf'],
    ['ફોટામાંથી PDF', 'images-to-pdf', 'pdf-to-images'],
    ['લખાણ से PDF', 'text-pdf', 'pdf-to-text'],
    ['photo mathi lakhan', 'image-to-text', 'text-pdf'],
  ])('keeps direction for %s', (query, expected, reverse) => {
    const results = searchTools(query).map(entry => entry.id)
    expect(results[0]).toBe(expected)
    expect(results).not.toContain(reverse)
  })
  it('requires unrelated query words too', () => {
    expect(searchTools('unrelated हस्ताक्षर ૨૦ kb')).toEqual([])
  })
})

describe('UI messages', () => {
  it('formats page counts, progress and byte checks with Indic digits', () => {
    expect(translate('1 page', 'gu')).toBe('૧ પાનું')
    expect(translate('12 pages', 'gu')).toBe('૧૨ પાનાં')
    expect(translate('Page 2 of 13', 'hi')).toBe('१३ में से पन्ना २')
    expect(translate('43% · Reading page 20…', 'hi')).toBe('४३% · पन्ना २० पढ़ रहे हैं…')
    expect(translate('Word counter — Estudely Tools', 'gu')).toBe('શબ્દો ગણો — Estudely Tools')
    const photo = 'First image · 1200 × 900 px · 34011 bytes → 413 × 531 px · Within range: 25,560 bytes (24.96 KB) · requested 20–50 KB.'
    expect(translate(photo, 'gu')).toContain('મર્યાદામાં: ૨૫,૫૬૦ બાઇટ (૨૪.૯૬ KB)')
    expect(translate(photo, 'hi')).toContain('२०–५० KB')
    expect(translate('Expected: Under 50 KB (fit both) · maximum 49999 bytes', 'hi')).toContain('अधिकतम ४९९९९ बाइट')
    expect(translate('50000 bytes · Above maximum by 1 byte', 'gu')).toContain('મહત્તમ કરતાં ૧ બાઇટ વધુ')
    expect(translate('413 × 531 px · Within range: 23540 bytes · expected 20480–49999 bytes.', 'gu')).toContain('૨૦૪૮૦–૪૯૯૯૯ બાઇટ')
    expect(translate('Within the 511999-byte limit. Final PDF: 502180 bytes.', 'hi')).toContain('५११९९९ बाइट')
  })
  it('retains opaque values in errors and falls back to the original English string', () => {
    expect(translate('"Run-123" isn\'t a page or range. Use numbers like 2 or 4-7.', 'hi')).toContain('Run-123')
    expect(translate('The next new message 12…', 'gu')).toBe('The next new message 12…')
    expect(translate('constructor', 'hi')).toBe('constructor')
    expect(translate('Page 42', 'en')).toBe('Page 42')
  })
  it('localizes the same byte bounds in preset summaries and live checks, plus row numbers in a batch', () => {
    expect(translate('At most 49999 bytes', 'hi')).toBe('अधिकतम ४९९९९ बाइट')
    expect(translate(': 20480–49999 bytes', 'gu')).toBe(': ૨૦૪૮૦–૪૯૯૯૯ બાઇટ')
    expect(translate('2 selected · 1 skipped · 1 flagged · Rows: 3', 'hi')).toBe('चयन: २ · छोड़ी गई: १ · जाँचें: १ · पंक्तियाँ: ३')
    expect(translate('2 succeeded · 0 failed · 1 skipped. Print one sample at actual size (100%). Turn off “Fit to page” and check the margins.', 'gu'))
      .toContain('સફળ: ૨ · નિષ્ફળ: ૦ · છોડેલી: ૧. એક નમૂનો')
  })
})
