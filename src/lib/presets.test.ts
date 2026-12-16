import { describe, expect, it } from 'vitest'
import { examPreset, packetPreset } from '../utilities/application-presets'
import { parseRecipe } from '../utilities/chains-model'
import { checkedEntries, exportPreset, parsePreset, presetLimit } from './presets'
import { workflowPreset } from './workflow-preset'

const marker = 'ESDY-LEAK-7f3a9c'
const sources = { kind: 'sources', options: { mode: 'scan', perspective: 'full', look: 'colour', cleanup: false, flatten: true } }
const resize = { kind: 'resize', options: { paper: 'a5', orientation: 'landscape' } }
const compress = { kind: 'compress', options: { targetKB: 123, quality: '0.85', resolution: '72', grayscale: true } }
const protect = { kind: 'protect', options: {} }
const workflow = { version: 1, tool: 'workflows', entries: [sources, resize, compress, protect] }
const picture = { format: 'PNG', width: 413, height: 531, minKB: 20, maxKB: 50, unit: 'both', strictMax: true }
const kit = [
  { kind: 'photo', options: picture }, { kind: 'signature', options: { ...picture, format: 'WebP', unit: 'decimal' } },
  { kind: 'certificates', options: { required: true, minKB: 1, maxKB: 102400000, unit: 'bytes', strictMax: false, straighten: true } },
]
const role = { kind: 'role', options: {
  role: 'Document', required: true, formats: ['JPEG', 'PNG', 'WebP', 'PDF'], width: 320, height: 600,
  pageWidth: 135.1, pageHeight: 200, minPages: 3, maxPages: 5, minKB: 0, maxKB: 100000, unit: 'binary', strictMax: false,
} }

describe('versioned local presets', () => {
  it('round trips the full rules including optional blanks, page dimensions and the size convention', () => {
    const exam = exportPreset(examPreset, checkedEntries(examPreset, kit))
    expect(parsePreset(examPreset, exam)).toEqual(kit)
    const roles = Array.from({ length: 30 }, () => role)
    const packet = exportPreset(packetPreset, checkedEntries(packetPreset, roles))
    expect(packet.length).toBeLessThan(presetLimit)
    expect(parsePreset(packetPreset, packet)).toEqual(roles)
    const blank = { ...role, options: { role: 'Certificates', required: false, formats: ['PDF'], unit: 'bytes', strictMax: false } }
    expect(JSON.parse(exportPreset(packetPreset, checkedEntries(packetPreset, [blank]))).entries).toEqual([blank])
    expect(() => checkedEntries(packetPreset, [...roles, role])).toThrow()
  })

  it('keeps the Tool chains v1 format independent and rejects other tools, bad versions and malformed JSON', () => {
    const recipe = JSON.stringify({ version: 1, steps: [{ kind: 'unwrap', options: { paragraphs: true, hyphens: false } }] })
    expect(parseRecipe(recipe)).toEqual(JSON.parse(recipe).steps)
    const text = JSON.stringify(workflow)
    expect(JSON.parse(exportPreset(workflowPreset, parsePreset(workflowPreset, text)))).toEqual(workflow)
    expect(() => parseRecipe(text)).toThrow()
    expect(() => parsePreset(examPreset, text)).toThrow(/different tool/)
    expect(() => parsePreset(workflowPreset, JSON.stringify({ ...workflow, version: 2 }))).toThrow(/version/)
    for (const bad of [recipe, `{${marker}`, 'null', '[]', JSON.stringify({ ...workflow, file: marker }),
      JSON.stringify({ ...workflow, entries: {} }), JSON.stringify({ ...workflow, entries: [] })]) {
      expect(() => parsePreset(workflowPreset, bad)).toThrow()
      expect(() => parsePreset(workflowPreset, bad)).not.toThrow(marker)
    }
    expect(() => parsePreset(workflowPreset, 'अ'.repeat(6000))).toThrow(/16 KiB/)
    expect(() => parsePreset(workflowPreset, ' '.repeat(presetLimit) + text)).toThrow(/16 KiB/)
  })

  it('rejects out-of-order, duplicate or unknown steps and non-allowlisted options in either direction', () => {
    for (const entries of [
      [resize], [sources, sources], [sources, protect, resize], [sources, compress, compress],
      [sources, { kind: 'bookmarks', options: { mode: 'files' } }, resize],
      [sources, { kind: 'constructor', options: {} }], [sources, { ...resize, extra: marker }],
      [sources, { ...resize, options: { ...resize.options, paper: marker } }],
      [sources, { ...compress, options: { ...compress.options, quality: 0.85 } }],
      [sources, { ...compress, options: { ...compress.options, targetKB: 0 } }],
      [sources, { ...compress, options: { ...compress.options, targetKB: null } }],
      [sources, { ...protect, options: { password: marker } }],
      [sources, { kind: 'rotate', options: { angle: '90', scope: '2-3' } }],
      [sources, { kind: 'rotate', options: { angle: '90' } }],
    ]) {
      const bad = JSON.stringify({ ...workflow, entries })
      expect(() => parsePreset(workflowPreset, bad)).toThrow()
      expect(() => exportPreset(workflowPreset, JSON.parse(bad).entries)).toThrow()
    }
    expect(() => parsePreset(workflowPreset, JSON.stringify(workflow).replace('"options":{}', '"options":{"__proto__":{}}'))).toThrow()
  })

  it('checks the complete kit including the pixel budget and intersections between size limits', () => {
    for (const change of [
      { width: 16385, height: 2 }, { width: 10000, height: 10000 }, { width: 1.25 }, { format: 'PDF' },
      { unit: 'kb' }, { maxKB: 100001 }, { minKB: 50 }, { minKB: 49 }, { strictMax: 'false' },
      { unit: 'bytes', minKB: 0, maxKB: 1 }, { consent: true }, { instructions: marker },
    ]) expect(() => checkedEntries(examPreset, [{ kind: 'photo', options: { ...picture, ...change } }, ...kit.slice(1)])).toThrow()
    expect(() => checkedEntries(examPreset, kit.slice(0, 2))).toThrow()
    expect(() => checkedEntries(examPreset, kit.toReversed())).toThrow()
  })

  it('requires valid role rules, compatible formats, fixed labels and meaningful page limits', () => {
    for (const change of [
      { formats: [] }, { formats: ['PDF', 'PDF'] }, { formats: ['PNG'] }, { formats: ['PDF'] },
      { formats: ['JPEG', 'Other', 'PDF'] }, { role: marker }, { required: 1 }, { minPages: 6 },
      { pageWidth: 0 }, { pageWidth: 0.15 }, { pageHeight: 5080.1 }, { height: -1 },
      { unit: 'bytes', minKB: 150, maxKB: 150, strictMax: true }, { maxKB: undefined, strictMax: true },
    ]) expect(() => checkedEntries(packetPreset, [role, { ...role, options: { ...role.options, ...change } }])).toThrow()
  })
})
