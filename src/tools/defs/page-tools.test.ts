// @vitest-environment jsdom
import { describe, it, expect, vi } from 'vitest'
import * as pdf from '../../lib/pdf-ops'
import { makePdf, pageTexts, pageRotations } from '../../test/fixtures'
import { ValidationError } from '../../lib/errors'
import type { InputFile } from '../../job/task'
import type { ToolCtx, ToolDef } from '../types'

// pageGrid needs pdf.js and a canvas; Task 13 covers it in a real browser.
vi.mock('../../ui/page-grid', () => ({
  pageGrid: (file: InputFile) => {
    const el = document.createElement('div')
    return { el, selected: () => [], setSelected() {}, order: () => Array.from({ length: file.pageCount ?? 0 }, (_, i) => i), destroy() {} }
  },
}))

import merge from './merge'
import split from './split'
import extract from './extract'
import del from './delete'
import reorder from './reorder'
import rotate from './rotate'

// Fake OpsClient: same call shape as the real one, running in-process.
const ops = { run: (op: string, args: unknown[]) => (pdf as unknown as Record<string, (...a: unknown[]) => unknown>)[op]!(...args) } as never
const signal = new AbortController().signal

async function file(name: string, o: Parameters<typeof makePdf>[0] = {}): Promise<InputFile> {
  const bytes = await makePdf(o)
  return { id: name, name, size: bytes.length, type: 'application/pdf', bytes, pageCount: o.pages ?? 3 }
}
const ctx = (files: InputFile[]): ToolCtx => ({ files, ops, signal, progress() {}, warn() {} })

// Builds the form, lets `fill` edit it, then reads options and runs.
async function exec<O>(def: ToolDef<O>, files: InputFile[], fill: (el: HTMLElement) => void = () => {}) {
  const form = def.form({ files, signal })
  document.body.append(form.el)
  fill(form.el)
  const out = await def.run(ctx(files), form.read())
  form.el.remove()
  return out
}
const inputs = (el: HTMLElement) => [...el.querySelectorAll('input:not([type="radio"])')] as HTMLInputElement[]
const choose = (el: HTMLElement, v: string) => {
  const r = el.querySelector<HTMLInputElement>(`input[type="radio"][value="${v}"]`)!
  r.checked = true
  r.dispatchEvent(new Event('change', { bubbles: true }))
}

describe('merge', () => {
  it('joins files in the order given', async () => {
    const a = await file('a.pdf', { pages: 2 })
    const b = await file('b.pdf', { pages: 1 })
    const [o] = await exec(merge, [b, a])
    expect(o!.name).toBe('b-merged.pdf')
    expect(await pageTexts(o!.bytes as Uint8Array)).toEqual(['Page 1', 'Page 1', 'Page 2'])
  })
})

describe('split', () => {
  it('chunk N=2 on 5 pages makes 3 named parts', async () => {
    const f = await file('doc.pdf', { pages: 5 })
    const out = await exec(split, [f], el => { choose(el, 'chunk'); inputs(el).find(i => i.type === 'number')!.value = '2' })
    expect(out.map(o => o.name)).toEqual(['doc-pages-1-2.pdf', 'doc-pages-3-4.pdf', 'doc-pages-5.pdf'])
    expect(await pageTexts(out[2]!.bytes as Uint8Array)).toEqual(['Page 5'])
  })
  it('every page makes one file per page', async () => {
    const out = await exec(split, [await file('doc.pdf', { pages: 3 })])
    expect(out.map(o => o.name)).toEqual(['doc-pages-1.pdf', 'doc-pages-2.pdf', 'doc-pages-3.pdf'])
  })
  it('after "2" on 3 pages makes 2 files', async () => {
    const f = await file('doc.pdf', { pages: 3 })
    const out = await exec(split, [f], el => { choose(el, 'after'); inputs(el).find(i => i.type === 'text')!.value = '2' })
    expect(out).toHaveLength(2)
    expect(await pageTexts(out[0]!.bytes as Uint8Array)).toEqual(['Page 1', 'Page 2'])
    expect(await pageTexts(out[1]!.bytes as Uint8Array)).toEqual(['Page 3'])
  })
  it('refuses more than 500 files', () => {
    const f = { id: 'x', name: 'x.pdf', size: 0, type: 'application/pdf', bytes: new Uint8Array(), pageCount: 501 }
    expect(() => split.form({ files: [f], signal }).read()).toThrow(ValidationError)
    expect(() => split.form({ files: [f], signal }).read()).toThrow('more than 500')
  })
  it('refuses a split that leaves one piece, and says so before Run', () => {
    const f = { id: 'x', name: 'x.pdf', size: 0, type: 'application/pdf', bytes: new Uint8Array(), pageCount: 6 }
    const form = split.form({ files: [f], signal })
    choose(form.el, 'after')
    const text = inputs(form.el).find(i => i.type === 'text')!
    text.value = '6'
    text.dispatchEvent(new Event('input'))
    expect(() => form.read()).toThrow('split after a page from 1 to 5')
    expect(form.el.querySelector('.notice')!.textContent).toContain('one piece')
    choose(form.el, 'chunk')
    inputs(form.el).find(i => i.type === 'number')!.value = '6'
    expect(() => form.read()).toThrow('fewer than 6 pages')
    const one = split.form({ files: [{ ...f, pageCount: 1 }], signal })
    expect(() => one.read()).toThrow('nothing to split')
  })
  it('only the active mode field is applied', () => {
    const f = { id: 'x', name: 'x.pdf', size: 0, type: 'application/pdf', bytes: new Uint8Array(), pageCount: 4 }
    // Garbage in the hidden split-after field must not matter in "every" mode.
    const form = split.form({ files: [f], signal })
    inputs(form.el).find(i => i.type === 'text')!.value = 'garbage'
    expect(() => form.read()).not.toThrow()
    // Invalid chunk size is ignored outside chunk mode, but rejected in it.
    const num = inputs(form.el).find(i => i.type === 'number')!
    num.value = '0'
    expect(() => form.read()).not.toThrow()
    choose(form.el, 'chunk')
    expect(() => form.read()).toThrow(ValidationError)
    // And the split-after list is rejected only in its own mode.
    choose(form.el, 'after')
    expect(() => form.read()).toThrow(ValidationError)
  })
  it('toggles field visibility with the mode', () => {
    const f = { id: 'x', name: 'x.pdf', size: 0, type: 'application/pdf', bytes: new Uint8Array(), pageCount: 4 }
    const form = split.form({ files: [f], signal })
    const fieldOf = (t: string) => inputs(form.el).find(i => i.type === t)!.closest('.field') as HTMLElement
    expect(fieldOf('number').hidden).toBe(true)
    expect(fieldOf('text').hidden).toBe(true)
    choose(form.el, 'chunk')
    expect(fieldOf('number').hidden).toBe(false)
    expect(fieldOf('text').hidden).toBe(true)
    choose(form.el, 'after')
    expect(fieldOf('number').hidden).toBe(true)
    expect(fieldOf('text').hidden).toBe(false)
  })
})

describe('extract (typed order and repeats)', () => {
  it('keeps the typed order', async () => {
    const [o] = await exec(extract, [await file('doc.pdf')], el => { inputs(el)[0]!.value = '3,1' })
    expect(o!.name).toBe('doc-pages-3_1.pdf')
    expect(await pageTexts(o!.bytes as Uint8Array)).toEqual(['Page 3', 'Page 1'])
  })
  it('uses a short name for a long sparse selection without shortening the selection itself', async () => {
    const pages = Array.from({ length: 50 }, (_, i) => 99 - 2 * i)
    const [o] = await exec(extract, [await file('資料.pdf', { pages: 100 })], el => { inputs(el)[0]!.value = pages.join(',') })
    expect(o!.name).toBe('資料-extracted.pdf')
    expect(await pageTexts(o!.bytes as Uint8Array)).toEqual(pages.map(n => `Page ${n}`))
  })
})

describe('delete', () => {
  it('rejects deleting every page', async () => {
    await expect(exec(del, [await file('doc.pdf')], el => { inputs(el)[0]!.value = 'all' })).rejects.toBeInstanceOf(ValidationError)
  })
  it('deletes page 2', async () => {
    const [o] = await exec(del, [await file('doc.pdf')], el => { inputs(el)[0]!.value = '2' })
    expect(o!.name).toBe('doc-edited.pdf')
    expect(await pageTexts(o!.bytes as Uint8Array)).toEqual(['Page 1', 'Page 3'])
  })
})

describe('reorder', () => {
  it('typed order wins', async () => {
    const [o] = await exec(reorder, [await file('doc.pdf')], el => { inputs(el)[0]!.value = '2,1,3' })
    expect(o!.name).toBe('doc-reordered.pdf')
    expect(await pageTexts(o!.bytes as Uint8Array)).toEqual(['Page 2', 'Page 1', 'Page 3'])
  })
  it('typed order must list every page once', async () => {
    await expect(exec(reorder, [await file('doc.pdf')], el => { inputs(el)[0]!.value = '2,1' })).rejects.toBeInstanceOf(ValidationError)
  })
  it('a repeated page in the typed order is rejected and named, even when the count matches', async () => {
    await expect(exec(reorder, [await file('doc.pdf')], el => { inputs(el)[0]!.value = '1,2,3,1' })).rejects.toThrow(/page 1 listed more than once/)
    await expect(exec(reorder, [await file('doc.pdf')], el => { inputs(el)[0]!.value = '1,1,2' })).rejects.toThrow(/page 1 listed more than once, page 3 missing/)
  })
  it('falls back to the grid order when the field is empty', async () => {
    const [o] = await exec(reorder, [await file('doc.pdf')])
    expect(await pageTexts(o!.bytes as Uint8Array)).toEqual(['Page 1', 'Page 2', 'Page 3'])
  })
  it('says the typed order is used while the field is filled in', async () => {
    const form = reorder.form({ files: [await file('doc.pdf')], signal })
    const box = form.el.querySelector('input')!
    const note = form.el.querySelector('p.hint')!
    box.value = '3,1,2'; box.dispatchEvent(new Event('input'))
    expect(note.textContent).toMatch(/typed order will be used/)
    box.value = ''; box.dispatchEvent(new Event('input'))
    expect(note.textContent).toBe('')
  })
})

describe('extract', () => {
  it('keeps a repeated page once and accepts other digits', async () => {
    const [o] = await exec(extract, [await file('doc.pdf')], el => { inputs(el)[0]!.value = '३,३,१' })
    expect(await pageTexts(o!.bytes as Uint8Array)).toEqual(['Page 3', 'Page 1'])
  })
})

describe('password fields', () => {
  it('Show/Hide switches the field between hidden and visible text', async () => {
    const { textField } = await import('../../ui/fields')
    const f = textField('Password', { type: 'password' })
    document.body.append(f.el)
    const btn = f.el.querySelector('button')!
    expect(f.input.type).toBe('password')
    btn.click()
    expect(f.input.type).toBe('text'); expect(btn.textContent).toBe('Hide'); expect(btn.getAttribute('aria-pressed')).toBe('true')
    btn.click()
    expect(f.input.type).toBe('password'); expect(btn.textContent).toBe('Show')
    f.el.remove()
  })
})

describe('rotate', () => {
  it('adds to an existing rotation', async () => {
    const f = await file('doc.pdf', { rotations: [90] })
    const [o] = await exec(rotate, [f], el => { choose(el, '90'); inputs(el)[0]!.value = '1' })
    expect(o!.name).toBe('doc-rotated.pdf')
    expect(await pageRotations(o!.bytes as Uint8Array)).toEqual([180, 0, 0])
  })
  it('defaults to all pages', async () => {
    const [o] = await exec(rotate, [await file('doc.pdf')], el => choose(el, '270'))
    expect(await pageRotations(o!.bytes as Uint8Array)).toEqual([270, 270, 270])
  })
})
