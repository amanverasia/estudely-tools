import { describe, expect, it } from 'vitest'
import { catalog, searchTools } from './catalog'

const ids = (query: string) => searchTools(query).map(t => t.id)

describe('tool search', () => {
  it.each([
    ['jpg to pdf', 'images-to-pdf', 'pdf-to-images'],
    ['  Convert JPEG   to PDF ', 'images-to-pdf', 'pdf-to-images'],
    ['photo → PDF', 'images-to-pdf', 'pdf-to-images'],
    ['pdf to jpg', 'pdf-to-images', 'images-to-pdf'],
    ['PDF-to-PNG', 'pdf-to-images', 'images-to-pdf'],
    ['pdf to image', 'pdf-to-images', 'images-to-pdf'],
    ['pdf to imgaes', 'pdf-to-images', 'images-to-pdf'],
    ['jpeg to png', 'convert-image', 'images-to-pdf'],
    ['text to pdf', 'text-pdf', 'pdf-to-text'],
  ])('keeps the conversion direction for %s', (query, target, reverse) => {
    const results = ids(query)
    expect(results[0]).toBe(target)
    expect(results).not.toContain(reverse)
  })

  it.each([
    ['reduce pdf size', 'compress'],
    ['shrink PDF', 'compress'],
    ['join pdf', 'merge'],
    ['combine pdfs', 'merge'],
    ['organize pages', 'organise'],
    ['photo 50kb', 'target-size'],
    ['image 125 KB', 'target-size'],
    ['application photo 20-50kb', 'form-photo'],
    ['signature 10–20 KB', 'signature'],
    ['signature 10 KB - 20 KB', 'signature'],
    ['signature 15kb', 'signature'],
    ['comprss pdf', 'compress'],
    ['megre pdf', 'merge'],
    ['signatture', 'signature'],
  ])('ranks the task first for %s', (query, target) => {
    expect(ids(query)[0]).toBe(target)
  })

  it('prefers every exact title and ID and keeps the original order on an empty search', () => {
    const original = [...catalog]
    for (const tool of original) {
      expect(searchTools(tool.title.toUpperCase())[0], tool.title).toBe(tool)
      expect(searchTools(tool.id)[0], tool.id).toBe(tool)
    }
    expect(searchTools('  ')).toEqual(original)
  })

  it('still searches categories, partial words and descriptions across the catalog', () => {
    expect(ids('workflows')).toEqual(expect.arrayContaining(['workflows', 'bulk-images', 'exam-pack']))
    expect(ids('files & archives')).toContain('checksum')
    expect(ids('gujar OCR')).toEqual(expect.arrayContaining(['ocr', 'image-to-text']))
    expect(ids('pixel dimen')).toContain('resize-image')
    expect(ids('photo 50 kb')).toContain('form-photo')
  })

  it.each(['zzzz', 'weather forecast', 'unicorn pdf', 'unrelated photo 50kb', 'zzz'])(
    'does not drop unknown words or guess short terms for %s', query => {
      expect(ids(query)).toEqual([])
    })
})
