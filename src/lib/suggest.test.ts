import { describe, expect, it } from 'vitest'
import { TOOLS } from '../tools/registry'
import { suggestTools } from './suggest'

const pdf = (name = 'a.pdf') => ({ name, type: 'application/pdf' })
const img = (name = 'a.png', type = 'image/png') => ({ name, type })
const SINGLE = TOOLS.filter(t => t.accept !== 'image' && t.minFiles === 1).map(t => t.id)
const PHOTOS = ['images-to-pdf', 'photo-scan', 'submission', 'workflows']

describe('suggestTools', () => {
  it('one PDF -> all single-file tools', () => {
    expect(suggestTools([pdf()])).toEqual({ kind: 'pdf', tools: SINGLE, skipped: 0 })
  })
  it('several PDFs -> compatible multi-document tools', () => {
    expect(suggestTools([pdf('a.pdf'), pdf('b.pdf'), pdf('c.pdf')])).toEqual({ kind: 'pdf', tools: ['merge', 'organise', 'submission', 'workflows', 'search'], skipped: 0 })
  })
  it('recognises PDFs by extension alone, any case', () => {
    expect(suggestTools([{ name: 'X.PDF', type: '' }]).kind).toBe('pdf')
    expect(suggestTools([{ name: 'x.pdf', type: 'application/octet-stream' }]).kind).toBe('pdf')
  })
  it('recognises PDFs by MIME type alone', () => {
    expect(suggestTools([{ name: 'noext', type: 'application/pdf' }]).kind).toBe('pdf')
  })
  it('offers image workflows for a set of photos', () => {
    expect(suggestTools([img(), img('b.jpg', 'image/jpeg')])).toEqual({ kind: 'images', tools: PHOTOS, skipped: 0 })
  })
  it('recognises images by extension alone', () => {
    for (const n of ['a.jpg', 'a.JPEG', 'a.png', 'a.webp', 'a.gif', 'a.bmp', 'a.avif']) expect(suggestTools([{ name: n, type: '' }]).kind, n).toBe('images')
  })
  it('accepts HEIC/HEIF/TIFF (by type or extension) and still rejects SVG', () => {
    expect(suggestTools([img('a.heic', 'image/heic'), img('b.HEIC', ''), img('c.tif', 'image/tiff')])).toEqual({ kind: 'images', tools: PHOTOS, skipped: 0 })
    expect(suggestTools([img('a.svg', 'image/svg+xml')])).toEqual({ kind: 'none', tools: [], skipped: 1 })
  })
  it('only offers tools that can use the entire mixed selection', () => {
    expect(suggestTools([pdf(), img()])).toEqual({ kind: 'mixed', tools: ['submission', 'workflows'], skipped: 0 })
  })
  it('counts skipped files and ignores them for classification', () => {
    expect(suggestTools([pdf(), { name: 'notes.txt', type: 'text/plain' }, { name: 'z.zip', type: '' }])).toEqual({ kind: 'pdf', tools: SINGLE, skipped: 2 })
    expect(suggestTools([img(), { name: 'n.txt', type: 'text/plain' }]).skipped).toBe(1)
  })
  it('nothing valid -> none', () => {
    expect(suggestTools([])).toEqual({ kind: 'none', tools: [], skipped: 0 })
    expect(suggestTools([{ name: 'n.txt', type: 'text/plain' }])).toEqual({ kind: 'none', tools: [], skipped: 1 })
  })
})
