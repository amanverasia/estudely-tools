import { describe, expect, it } from 'vitest'
import { TOOLS, toolMeta, loadTool, nextTools } from './registry'

describe('registry', () => {
  it('has 45 tools with unique ids', () => {
    expect(TOOLS).toHaveLength(45)
    expect(new Set(TOOLS.map(t => t.id)).size).toBe(TOOLS.length)
  })
  it('offers pipelines for compatible results and restricts protected workflow results', () => {
    const pdf = { name: 'example.pdf', type: 'application/pdf' }
    expect(nextTools('workflows', [{ ...pdf, protected: true }]).map(t => t.id).sort()).toEqual(['inspect', 'unlock'])
    expect(nextTools('split', [pdf, pdf]).map(t => t.id)).toEqual(expect.arrayContaining(['submission', 'workflows', 'search']))
    expect(nextTools('tables', [{ name: 'table.csv', type: 'text/csv' }])).toEqual([])
  })
  it('keeps titles short and avoids the word "upload" in titles and blurbs', () => {
    for (const t of TOOLS) {
      expect(t.title.length).toBeLessThanOrEqual(20)
      expect(t.blurb.toLowerCase()).not.toContain('upload')
      expect(t.title.toLowerCase()).not.toContain('upload')
    }
  })
  it('lists both image tools', () => {
    expect(TOOLS.filter(t => t.accept === 'image').map(t => t.id)).toEqual(['images-to-pdf', 'photo-scan'])
  })
  it('looks up metadata by id', () => {
    expect(toolMeta('merge')?.title).toBe('Merge PDFs')
    expect(toolMeta('nope')).toBeUndefined()
  })
  it('loadTool rejects with "tool not built" for a missing def', async () => {
    await expect(loadTool('zzz' as never)).rejects.toThrow('tool not built')
  })
})
