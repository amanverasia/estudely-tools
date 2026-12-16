import { describe, expect, it } from 'vitest'
import { searchTools } from './catalog'
import { searchTask } from './search'

describe('reviewable size requests', () => {
  it.each([
    ['compress photo to 35 KB', 'target-size', 35],
    ['Photo ≤35KB', 'target-size', 35],
    ['resize jpg to 100000 kb', 'target-size', 100000],
    ['application photo 15kb', 'form-photo', 15],
    ['signature 8 KB max', 'signature', 8],
    ['PDF <= 500 KB', 'submission', 500],
    ['pdf ≤ 500 KB', 'submission', 500],
    ['PDF up to 200 kb', 'submission', 200],
    ['फ़ोटो को ३५ केबी तक कंप्रेस करें', 'target-size', 35],
    ['અરજી માટે ફોટો ૩૫ કેબી', 'form-photo', 35],
    ['hastakshar ૨૦kb', 'signature', 20],
  ] as const)('treats %s as a ceiling without inventing a lower bound', (query, id, maxKB) => {
    expect(searchTask(query).offer).toStrictEqual({ id, settings: { maxKB, strictMax: false } })
    expect(searchTools(query)[0]?.id).toBe(id)
  })

  it.each([
    ['PDF under 500 KB', 'submission'],
    ['PDF < 500 KB', 'submission'],
    ['PDF<500kb', 'submission'],
    ['signature less than 500 KB', 'signature'],
    ['photo below 500kb', 'target-size'],
    ['पीडीएफ ५०० केबी से कम करें', 'submission'],
    ['પી ડી એફ ૫૦૦ કેબીથી ઓછું કરો', 'submission'],
  ] as const)('keeps the upper bound exclusive for %s', (query, id) => {
    expect(searchTask(query).offer).toStrictEqual({ id, settings: { maxKB: 500, strictMax: true } })
  })

  it.each([
    ['signature 10–20 KB', 'signature'],
    ['signature 10kb - 20 kb', 'signature'],
    ['signature between 10 and 20 KB', 'signature'],
    ['image 10 to 20 KB', 'target-size'],
    ['आवेदन photo १० से २० केबी', 'form-photo'],
    ['हस्ताक्षर १० से २० केबी तक', 'signature'],
    ['સહીનું કદ ૧૦ થી ૨૦ કેબી', 'signature'],
    ['હસ્તાક્ષર ૧૦ થી ૨૦ કેબી સુધી', 'signature'],
    ['સહી ૧૦–२० kb', 'signature'],
  ] as const)('keeps both inclusive endpoints in %s', (query, id) => {
    expect(searchTask(query).offer).toEqual({ id, settings: { minKB: 10, maxKB: 20, strictMax: false } })
  })

  it.each([
    '35 KB', '35 KB to', 'photo 35', 'image -5 KB', 'image 0 KB', 'signature 35.5 KB',
    'photo 100001 KB', 'photo 1e3kb', 'PDF 1.5 MB', 'pdf 35–50 kb', 'signature 20-10kb',
    'signature 10 KB to', 'signature 10 KB or 20 KB', 'signature under 10–20 KB',
    'photo minimum 20KB', 'photo 34 KB or more', 'photo 10 KB and 35 KB',
    'signature at least 10kb', 'pdf under 30kb max', 'photo 10 MB - 20 KB',
    'compress photo 20kb 300px', 'photo and signature 10–20 kb', 'photo 10kb pdf 500kb',
    'unrelated हस्ताक्षर ૨૦ kb', 'photo to png 20 KB', 'split PDF under 100 KB',
    'હસ્તાક્ષર ૨૦ અથવા ૩૦ કેબી', 'फोटो २० केबी से अधिक', 'photo 30 KB not 20 KB',
  ])('declines conflicting, incomplete or unsupported settings in %s', query => {
    expect(searchTask(query).offer).toBeUndefined()
  })

  it.each([
    ['photo to PDF under 500 KB', 'images-to-pdf', 'pdf-to-images'],
    ['PDF to jpg 30 kb', 'pdf-to-images', 'images-to-pdf'],
    ['ફોટામાંથી PDF ૫૦૦ કેબી', 'images-to-pdf', 'pdf-to-images'],
    ['pdf to imgaes', 'pdf-to-images', 'images-to-pdf'],
    ['signatture 10 kb', 'signature', 'submission'],
  ])('keeps ordinary directional and typo results for %s', (query, first, wrong) => {
    expect(searchTask(query).offer).toBeUndefined()
    const ids = searchTools(query).map(t => t.id)
    expect(ids[0]).toBe(first)
    expect(ids).not.toContain(wrong)
  })
})
