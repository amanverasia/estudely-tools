import { PDFArray, PDFDict, PDFDocument, PDFHexString, PDFName, PDFNumber, PDFRef, PDFString } from 'pdf-lib'
import { getDocument } from 'pdfjs-dist/legacy/build/pdf.mjs'
import { describe, expect, it } from 'vitest'
import { LEAK_MARKER, makeFeaturePdf, makePdf, makeRichPdf, pageRotations, pageTexts } from '../test/fixtures'
import { readEditableBookmarks, writeBookmarks } from './bookmark-editor'
import { ValidationError } from './errors'
import { inspectPdf } from './pdf-ops'

const N = PDFName.of

describe('readEditableBookmarks', () => {
  it('resolves both kinds of named destination and preserves non-page parents for repair', async () => {
    const doc = await PDFDocument.load(await makeFeaturePdf())
    const ctx = doc.context
    const names = doc.catalog.lookup(N('Names'), PDFDict)
    const leaf = names.get(N('Dests'))!
    const branch = ctx.obj({ Kids: [leaf] })
    const tree = ctx.register(branch)
    branch.lookup(N('Kids'), PDFArray).push(tree) // cycle in a name tree with a missing key
    names.set(N('Dests'), tree)
    const missing = ctx.register(ctx.obj({ Title: PDFString.of('Broken'), Dest: PDFString.of('missing') }))
    const remote = ctx.register(ctx.obj({
      Title: PDFString.of('Another document'), A: { S: 'GoToR', F: PDFString.of(LEAK_MARKER), D: [0, 'Fit'] }, Next: missing,
    }))
    const child = ctx.register(ctx.obj({
      Title: PDFHexString.fromText('ધ્યેય'), A: { S: 'GoTo', D: PDFHexString.fromText('p3') },
    }))
    const heading = ctx.register(ctx.obj({
      Title: PDFString.of('Link'), A: { S: 'URI', URI: PDFString.of(LEAK_MARKER) }, First: child, Last: child, Next: remote,
    }))
    const first = ctx.register(ctx.obj({ Title: PDFString.of('Start'), Dest: N('p2'), Next: heading }))
    doc.catalog.set(N('Outlines'), ctx.obj({ First: first, Last: missing }))

    const result = await readEditableBookmarks(await doc.save())
    expect(result.entries).toEqual([
      { title: 'Start', page: 2, level: 0 },
      { title: 'Link', page: null, level: 0 },
      { title: 'ધ્યેય', page: 3, level: 1 },
      { title: 'Another document', page: null, level: 0 },
      { title: 'Broken', page: null, level: 0 },
    ])
    expect(result.incomplete).toBe(false)
    expect(JSON.stringify(result)).not.toContain(LEAK_MARKER)
  })

  it('bounds cyclic, broken outlines and never guesses a page for bad or chained actions', async () => {
    const doc = await PDFDocument.load(await makePdf())
    const ctx = doc.context
    const first = ctx.register(ctx.obj({ Title: PDFString.of('Numeric'), Dest: [2, 'Fit'] }))
    const last = ctx.register(ctx.obj({ Title: PDFString.of('Past end'), Dest: [3, 'Fit'], Next: first }))
    const bad = ctx.register(ctx.obj({ Title: PDFString.of('Missing page'), Dest: [PDFRef.of(999), 'Fit'], Next: last }))
    const chain = ctx.register(ctx.obj({
      Title: PDFString.of('Chain'), Next: bad, First: 7,
      A: { S: 'GoTo', D: [doc.getPage(0).ref, 'Fit'], Next: { S: 'JavaScript', JS: PDFString.of(LEAK_MARKER) } },
    }))
    ctx.lookup(first, PDFDict).set(N('Next'), chain)
    doc.catalog.set(N('Outlines'), ctx.obj({ First: first, Last: last }))
    const result = await readEditableBookmarks(await doc.save())
    expect(result.incomplete).toBe(true)
    expect(result.entries.map(e => e.page)).toEqual([3, null, null, null])
    expect(JSON.stringify(result)).not.toContain(LEAK_MARKER)
  })

  it('reports an incomplete outline when a broken sibling chain hides the last bookmark', async () => {
    const doc = await PDFDocument.load(await makeRichPdf())
    const root = doc.catalog.lookup(N('Outlines'), PDFDict)
    root.set(N('Last'), doc.context.register(doc.context.obj({ Title: PDFString.of('Disconnected'), Dest: [doc.getPage(2).ref, 'Fit'] })))
    const result = await readEditableBookmarks(await doc.save())
    expect(result.incomplete).toBe(true)
    expect(result.entries).toEqual([{ title: 'Chapter', page: 2, level: 0 }])
  })
})

describe('writeBookmarks', () => {
  const entries = [
    { title: 'Part I · 漢字 📖', page: 3, level: 0 },
    { title: 'Section (a)', page: 1, level: 1 },
    { title: 'Inside', page: 1, level: 2 },
    { title: 'Section (b)', page: 2, level: 1 },
    { title: 'Part II', page: 2, level: 0 },
  ]

  it('writes linked, expanded subtrees with Unicode titles and real destinations recognised by PDF.js', async () => {
    const src = await makePdf({ rotations: [90, 0, 180] })
    const bytes = await writeBookmarks(src, entries)
    expect((await readEditableBookmarks(src)).hasOutline).toBe(false)
    expect((await readEditableBookmarks(bytes)).entries).toEqual(entries)
    expect(await pageRotations(bytes)).toEqual([90, 0, 180])
    expect(await pageTexts(bytes)).toEqual(['Page 1', 'Page 2', 'Page 3'])

    const doc = await PDFDocument.load(bytes)
    const root = doc.catalog.lookup(N('Outlines'), PDFDict)
    const part = root.lookup(N('First'), PDFDict)
    const section = part.lookup(N('First'), PDFDict)
    expect(root.get(N('Type'))).toBe(N('Outlines'))
    expect(root.lookup(N('Count'), PDFNumber).asNumber()).toBe(5)
    expect(part.lookup(N('Count'), PDFNumber).asNumber()).toBe(3)
    expect(section.lookup(N('Count'), PDFNumber).asNumber()).toBe(1)
    for (const parent of [root, part, section]) {
      const first = parent.lookup(N('First'), PDFDict)
      const last = parent.lookup(N('Last'), PDFDict)
      expect(first.lookup(N('Parent'))).toBe(parent)
      expect(last.lookup(N('Parent'))).toBe(parent)
      expect(first.has(N('Prev'))).toBe(false)
      expect(last.has(N('Next'))).toBe(false)
      if (parent === section) expect(first).toBe(last)
      else {
        expect(first.lookup(N('Next'))).toBe(last)
        expect(last.lookup(N('Prev'))).toBe(first)
      }
    }

    const task = getDocument({ data: bytes.slice() })
    try {
      const viewer = await task.promise
      const outline = await viewer.getOutline()
      const [one, two] = outline
      const [a, b] = one!.items
      const flat: typeof outline = [one!, a, a.items[0], b, two!]
      expect(flat.map(node => node.title)).toEqual(entries.map(e => e.title))
      for (const [i, node] of flat.entries()) {
        if (!Array.isArray(node.dest)) throw new Error('Expected a page destination')
        expect(node.dest[1].name).toBe('Fit')
        expect(await viewer.getPageIndex(node.dest[0])).toBe(entries[i]!.page - 1)
      }
    } finally { await task.destroy() }
  })

  it('replaces and clears the old outline without copying pages or losing annotations and form fields', async () => {
    const original = await PDFDocument.load(await makeRichPdf())
    original.catalog.set(N('PageMode'), N('UseOutlines'))
    const oldRoot = original.catalog.get(N('Outlines'))!
    const oldItem = original.catalog.lookup(N('Outlines'), PDFDict).get(N('First'))!
    const bytes = await writeBookmarks(await original.save(), entries)
    const doc = await PDFDocument.load(bytes)
    expect(doc.context.lookup(oldRoot)).toBeUndefined()
    expect(doc.context.lookup(oldItem)).toBeUndefined()
    expect(doc.catalog.get(N('PageMode'))).toBe(N('UseOutlines'))
    const cleared = await writeBookmarks(bytes, [])
    const result = await PDFDocument.load(cleared)
    expect(result.catalog.has(N('Outlines'))).toBe(false)
    expect(result.catalog.has(N('PageMode'))).toBe(false)
    expect(result.getForm().getTextField('synthetic.field').getText()).toBe('filled')
    expect(await inspectPdf(cleared)).toMatchObject({ hasForm: true, internalLinks: 1, hasOutline: false })
    expect(await pageTexts(cleared)).toEqual(['Rich 1', 'Rich 2', 'Rich 3'])
  })

  it('rejects blank titles, invalid targets and hierarchy jumps without quoting input', async () => {
    const src = await makePdf()
    const item = { title: LEAK_MARKER, page: 1, level: 0 }
    for (const invalid of [
      [{ ...item, title: '  ' }], [{ ...item, page: 0 }], [{ ...item, page: 4 }], [{ ...item, page: 1.5 }],
      [{ ...item, level: 1 }], [item, { ...item, level: 2 }], [item, { ...item, level: -1 }], [item, { ...item, level: 0.5 }],
    ]) {
      const write = writeBookmarks(src, invalid)
      await expect(write).rejects.toBeInstanceOf(ValidationError)
      await expect(write).rejects.not.toThrow(LEAK_MARKER)
    }
  })
})
