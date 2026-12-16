// @vitest-environment jsdom
import { describe, it, expect, vi } from 'vitest'
import { type PDFDict, PDFDocument, PDFName, PDFString, StandardFonts, degrees } from 'pdf-lib'
import * as ws from '../../lib/page-workspace'
import { makePdf, pageTexts } from '../../test/fixtures'
import { ValidationError } from '../../lib/errors'
import type { InputFile } from '../../job/task'
import type { ToolCtx, ToolDef } from '../types'
import { WorkspaceHistory, moveItems, reverseItems, rotateItems, type WorkspaceItem } from './organise-state'

// pageGrid needs pdf.js and a canvas; the real grid is covered in a browser.
vi.mock('../../lib/render', () => ({ openPdf: async () => { throw new Error('No preview in jsdom') } }))
vi.mock('../../ui/page-grid', () => ({
  pageGrid: (file: InputFile) => {
    const el = document.createElement('div')
    return { el, selected: () => [], setSelected() {}, order: () => Array.from({ length: file.pageCount ?? 0 }, (_, i) => i), destroy() {} }
  },
}))

import crop from './crop'
import resize from './resize'
import nUp from './n-up'
import booklet from './booklet'
import interleave from './interleave'
import splitBookmarks from './split-bookmarks'
import blankPages from './blank-pages'
import organise from './organise'

const N = (s: string) => PDFName.of(s)
const ops = { run: (op: string, args: unknown[]) => (ws as unknown as Record<string, (...a: unknown[]) => unknown>)[op]!(...args) } as never
const signal = new AbortController().signal

async function makeTextPdf(labels: string[], o: { size?: [number, number]; rotations?: number[] } = {}): Promise<Uint8Array> {
  const size = o.size ?? [300, 400]
  const doc = await PDFDocument.create()
  const font = await doc.embedFont(StandardFonts.Helvetica)
  labels.forEach((label, i) => {
    const p = doc.addPage(size)
    if (label) p.drawText(label, { x: 20, y: size[1] - 50, size: 20, font })
    if (o.rotations?.[i]) p.setRotation(degrees(o.rotations[i]!))
  })
  return doc.save()
}

async function file(name: string, bytes: Uint8Array, pageCount: number): Promise<InputFile> {
  return { id: name, name, size: bytes.length, type: 'application/pdf', bytes, pageCount }
}
const ctx = (files: InputFile[], warns: string[] = []): ToolCtx => ({ files, ops, signal, progress() {}, warn: m => warns.push(m) })

async function exec<O>(def: ToolDef<O>, files: InputFile[], fill: (el: HTMLElement) => void = () => {}, warns: string[] = []) {
  const form = def.form({ files, signal })
  document.body.append(form.el)
  fill(form.el)
  const out = await def.run(ctx(files, warns), form.read())
  form.el.remove()
  return out
}
const inputs = (el: HTMLElement) => [...el.querySelectorAll('input:not([type="radio"])')] as HTMLInputElement[]
const choose = (el: HTMLElement, v: string) => {
  const r = el.querySelector<HTMLInputElement>(`input[type="radio"][value="${v}"]`)!
  r.checked = true
  r.dispatchEvent(new Event('change', { bubbles: true }))
}
const button = (el: HTMLElement, text: string) => [...el.querySelectorAll('button')].find(b => b.textContent === text)!
async function cropSizes(bytes: Uint8Array) {
  const doc = await PDFDocument.load(bytes)
  return doc.getPages().map(p => { const b = p.getCropBox(); return [Math.round(b.width), Math.round(b.height)] })
}
async function pageSizes(bytes: Uint8Array) {
  const doc = await PDFDocument.load(bytes)
  return doc.getPages().map(p => [Math.round(p.getWidth()), Math.round(p.getHeight())])
}

describe('crop', () => {
  it('trims the chosen pages in points', async () => {
    const f = await file('doc.pdf', await makePdf({ pages: 2, size: [400, 400] }), 2)
    const [o] = await exec(crop, [f], el => {
      choose(el, 'pt')
      const nums = inputs(el).filter(i => i.type === 'number')
      nums[0]!.value = '10'; nums[1]!.value = '20'; nums[2]!.value = '30'; nums[3]!.value = '40'
      inputs(el).find(i => i.type === 'text')!.value = '2'
    })
    expect(o!.name).toBe('doc-cropped.pdf')
    expect(await cropSizes(o!.bytes as Uint8Array)).toEqual([[400, 400], [370, 330]])
  })
  it('refuses a negative margin', async () => {
    const f = await file('doc.pdf', await makePdf({ pages: 1 }), 1)
    await expect(exec(crop, [f], el => { inputs(el).filter(i => i.type === 'number')[0]!.value = '-5' })).rejects.toBeInstanceOf(ValidationError)
  })
})

describe('resize', () => {
  it('defaults to A4 portrait and honours landscape', async () => {
    const f = await file('doc.pdf', await makeTextPdf(['One', 'Two']), 2)
    const [o] = await exec(resize, [f])
    expect(o!.name).toBe('doc-resized.pdf')
    expect(await pageSizes(o!.bytes as Uint8Array)).toEqual([[595, 842], [595, 842]])
    const [land] = await exec(resize, [f], el => choose(el, 'landscape'))
    expect(await pageSizes(land!.bytes as Uint8Array)).toEqual([[842, 595], [842, 595]])
  })
  it('custom size is read in millimetres', async () => {
    const f = await file('doc.pdf', await makeTextPdf(['One']), 1)
    const [o] = await exec(resize, [f], el => {
      choose(el, 'custom')
      const nums = inputs(el).filter(i => i.type === 'number')
      nums[0]!.value = '100'; nums[1]!.value = '50'
    })
    expect(await pageSizes(o!.bytes as Uint8Array)).toEqual([[283, 142]])
  })
})

describe('n-up', () => {
  it('arranges four pages to an A4 sheet', async () => {
    const f = await file('doc.pdf', await makeTextPdf(['P1', 'P2', 'P3', 'P4']), 4)
    const [o] = await exec(nUp, [f])
    expect(o!.name).toBe('doc-4-up.pdf')
    expect(await pageSizes(o!.bytes as Uint8Array)).toEqual([[595, 842]])
    const [sheet] = await pageTexts(o!.bytes as Uint8Array)
    for (const t of ['P1', 'P2', 'P3', 'P4']) expect(sheet).toContain(t)
  })
})

describe('booklet', () => {
  it('imposes four pages on two sheets', async () => {
    const f = await file('doc.pdf', await makeTextPdf(['P1', 'P2', 'P3', 'P4']), 4)
    const [o] = await exec(booklet, [f])
    expect(o!.name).toBe('doc-booklet.pdf')
    expect(await pageSizes(o!.bytes as Uint8Array)).toEqual([[842, 595], [842, 595]])
    const texts = await pageTexts(o!.bytes as Uint8Array)
    expect(texts[0]).toContain('P4'); expect(texts[0]).toContain('P1')
    expect(texts[1]).toContain('P2'); expect(texts[1]).toContain('P3')
  })
})

describe('interleave', () => {
  it('alternates pages from the two files', async () => {
    const a = await file('a.pdf', await makeTextPdf(['A1', 'A2']), 2)
    const b = await file('b.pdf', await makeTextPdf(['B1', 'B2', 'B3']), 3)
    const [o] = await exec(interleave, [a, b])
    expect(o!.name).toBe('a-interleaved.pdf')
    expect(await pageTexts(o!.bytes as Uint8Array)).toEqual(['A1', 'B1', 'A2', 'B2', 'B3'])
  })
  it('refuses a fraction of a page at a time', async () => {
    const a = await file('a.pdf', await makeTextPdf(['A1']), 1)
    const form = interleave.form({ files: [a, a], signal })
    inputs(form.el).find(i => i.type === 'number')!.value = '1.5'
    expect(() => form.read()).toThrow(ValidationError)
  })
})

async function makeBookmarkedPdf(): Promise<Uint8Array> {
  const doc = await PDFDocument.create()
  const font = await doc.embedFont(StandardFonts.Helvetica)
  const pages = ['One', 'Two', 'Three'].map(label => {
    const p = doc.addPage([300, 400])
    p.drawText(label, { x: 20, y: 350, size: 20, font })
    return p
  })
  const ctx = doc.context
  const entry = (title: string, at: number) => ctx.register(ctx.obj({ Title: PDFString.of(title), Dest: [pages[at]!.ref, 'Fit'] }))
  const first = entry('First part', 0)
  const second = entry('Second part', 1)
  const outlines = ctx.register(ctx.obj({ Type: 'Outlines', Count: 2 }))
  ;(ctx.lookup(first) as PDFDict).set(N('Parent'), outlines)
  ;(ctx.lookup(first) as PDFDict).set(N('Next'), second)
  ;(ctx.lookup(second) as PDFDict).set(N('Parent'), outlines)
  ;(ctx.lookup(outlines) as PDFDict).set(N('First'), first)
  ;(ctx.lookup(outlines) as PDFDict).set(N('Last'), second)
  doc.catalog.set(N('Outlines'), outlines)
  return doc.save({ useObjectStreams: false })
}

describe('split-bookmarks', () => {
  it('names each part after its bookmark', async () => {
    const f = await file('doc.pdf', await makeBookmarkedPdf(), 3)
    const out = await exec(splitBookmarks, [f])
    expect(out.map(o => o.name)).toEqual(['doc-First-part.pdf', 'doc-Second-part.pdf'])
    expect(await pageTexts(out[0]!.bytes as Uint8Array)).toEqual(['One'])
    expect(await pageTexts(out[1]!.bytes as Uint8Array)).toEqual(['Two', 'Three'])
  })
})

describe('blank-pages', () => {
  it('removes the blank page and reports its number', async () => {
    const warns: string[] = []
    const f = await file('doc.pdf', await makeTextPdf(['Keep', '', 'Also keep']), 3)
    const form = blankPages.form(ctx([f]))
    expect(() => form.read()).toThrow(/Checking/)
    await vi.waitFor(() => expect(form.read().indices).toEqual([1]))
    const [o] = await blankPages.run(ctx([f], warns), form.read())
    expect(o!.name).toBe('doc-edited.pdf')
    expect(await pageTexts(o!.bytes as Uint8Array)).toEqual(['Keep', 'Also keep'])
    expect(warns.join(' ')).toContain('page 2')
  })
})

describe('organise state helpers', () => {
  const item = (id: number, page: number | null, rotation = 0): WorkspaceItem => ({ id, source: 0, page, rotation })
  it('rotates, reverses a chosen subsequence and moves a block', () => {
    const items = [item(1, 0), item(2, 1), item(3, 2), item(4, 3)]
    expect(rotateItems(items, new Set([2]), -90).map(i => i.rotation)).toEqual([0, 270, 0, 0])
    expect(reverseItems(items, new Set([1, 3, 4])).map(i => i.page)).toEqual([3, 1, 2, 0])
    expect(reverseItems(items).map(i => i.page)).toEqual([3, 2, 1, 0])
    expect(moveItems(items, new Set([2, 3]), 'later').map(i => i.page)).toEqual([0, 3, 1, 2])
    expect(moveItems(items, new Set([4]), 'start').map(i => i.page)).toEqual([3, 0, 1, 2])
  })
  it('undoes and redoes snapshots', () => {
    const h = new WorkspaceHistory()
    const s0 = { items: [item(1, 0)], selected: [] as number[] }
    const s1 = { items: [item(1, 0), item(2, 1)], selected: [2] }
    h.commit(s0)
    expect(h.undo(s1)).toEqual(s0)
    expect(h.redo(s0)).toEqual(s1)
    expect(h.canUndo).toBe(true)
  })
})

describe('organise', () => {
  async function setup() {
    const a = await file('a.pdf', await makeTextPdf(['A1', 'A2', 'A3']), 3)
    const b = await file('b.pdf', await makeTextPdf(['B1', 'B2']), 2)
    const form = organise.form({ files: [a, b], signal })
    document.body.append(form.el)
    return { a, b, form }
  }
  const pagesOf = (form: { read(): { items: { source: number; page: number | null }[] } }) => form.read().items.map(i => i.page)

  it('selects, rotates, duplicates, deletes, reverses and undoes/redoes from the toolbar', async () => {
    const { form } = await setup()
    const el = form.el
    const selectBtns = () => [...el.querySelectorAll<HTMLButtonElement>('button')].filter(x => x.getAttribute('aria-label')?.startsWith('Select:'))
    selectBtns()[1]!.click() // page 2
    button(el, 'Rotate right').click()
    expect(form.read().items[1]).toMatchObject({ page: 1, rotation: 90 })
    button(el, 'Duplicate').click()
    expect(pagesOf(form)).toEqual([0, 1, 1, 2])
    button(el, 'Delete').click()
    expect(pagesOf(form)).toEqual([0, 1, 2])
    button(el, 'Undo').click()
    expect(pagesOf(form)).toEqual([0, 1, 1, 2])
    button(el, 'Redo').click()
    expect(pagesOf(form)).toEqual([0, 1, 2])
    button(el, 'Reverse').click()
    expect(pagesOf(form)).toEqual([2, 1, 0])
    button(el, 'Undo').click()
    expect(pagesOf(form)).toEqual([0, 1, 2])
    form.el.remove()
  })

  it('inserts blank pages and pages from another selected PDF', async () => {
    const { form } = await setup()
    const el = form.el
    button(el, 'Insert blank pages').click()
    expect(form.read().items.at(-1)).toMatchObject({ page: null, width: 595.276 })
    const pagesField = inputs(el).find(i => i.placeholder === 'e.g. 1-3, 5')!
    pagesField.value = '2'
    button(el, 'Insert pages').click()
    expect(form.read().items.at(-1)).toMatchObject({ source: 1, page: 1 })
    form.el.remove()
  })

  it('exports only the selected pages when asked, and refuses an empty workspace', async () => {
    const { form } = await setup()
    const el = form.el
    const selectBtns = () => [...el.querySelectorAll<HTMLButtonElement>('button')].filter(x => x.getAttribute('aria-label')?.startsWith('Select:'))
    selectBtns()[2]!.click()
    choose(el, 'selected')
    expect(pagesOf(form)).toEqual([2])
    choose(el, 'whole')
    button(el, 'Select all').click()
    button(el, 'Delete').click()
    expect(() => form.read()).toThrow(/no pages/)
    button(el, 'Undo').click()
    expect(pagesOf(form)).toEqual([0, 1, 2])
    form.el.remove()
  })

  it('selects with the keyboard and moves a page with Ctrl+arrow', async () => {
    const { form } = await setup()
    const el = form.el
    const li = el.querySelectorAll('li[data-id]')[0]!
    li.dispatchEvent(new KeyboardEvent('keydown', { key: ' ', bubbles: true }))
    expect(li.querySelector('button')!.getAttribute('aria-pressed')).toBe('true')
    el.querySelectorAll('li[data-id]')[0]!.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', ctrlKey: true, bubbles: true }))
    expect(pagesOf(form)).toEqual([1, 0, 2])
    form.el.remove()
  })

  it('runs the organised workspace through the worker op', async () => {
    const { a, form } = await setup()
    const el = form.el
    button(el, 'Reverse').click()
    const [o] = await organise.run(ctx([a, await file('b.pdf', a.bytes, 3)]), form.read())
    expect(o!.name).toBe('a-organised.pdf')
    expect(await pageTexts(o!.bytes as Uint8Array)).toEqual(['A3', 'A2', 'A1'])
    form.el.remove()
  })
})
