// @vitest-environment jsdom
import { readFileSync } from 'node:fs'
import { describe, expect, it, vi } from 'vitest'
import { PDFDocument } from 'pdf-lib'
import type { OpsClient } from '../../job/ops-client'
import type { InputFile } from '../../job/task'
import { ValidationError, WrongPasswordError } from '../../lib/errors'
import { MAX_IMAGE_PAGES, planPageImages } from '../../lib/image-names'
import { pageCount } from '../../lib/pdf-ops'
import { addPageNumbers, watermark } from '../../lib/pdf-stamp'
import { imagesToPdf } from '../../lib/pdf-images'
import { decryptPdf, encryptPdf } from '../../lib/qpdf-ops'
import { makePdf, pageTexts } from '../../test/fixtures'
import { nodeQpdfFactory } from '../../test/qpdf-node'
import type { OpArgs, OpName, OpResult } from '../../worker/protocol'
import type { ToolCtx, ToolDef } from '../types'
import imagesToPdfDef from './images-to-pdf'
import pageNumbersDef from './page-numbers'
import protectDef from './protect'
import unlockDef from './unlock'
import watermarkDef from './watermark'

// jsdom has no canvas; the real renderer is covered by e2e in real browsers.
const PNG_1X1 = Uint8Array.from(atob('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg=='), c => c.charCodeAt(0))
const renderTextPng = vi.hoisted(() => vi.fn())
vi.mock('../../lib/stamp-image', () => ({ renderTextPng }))
renderTextPng.mockImplementation(async () => ({ png: PNG_1X1, widthPt: 100, heightPt: 30, scale: 4, clamped: false }))

const impl: { [K in OpName]?: (...a: OpArgs[K]) => Promise<OpResult[K]> } = {
  imagesToPdf, watermark, addPageNumbers, pageCount,
  encryptPdf: (i, p) => encryptPdf(nodeQpdfFactory, i, p),
  decryptPdf: (i, p) => decryptPdf(nodeQpdfFactory, i, p),
}
const ops = { run: async (op: OpName, args: unknown[]) => (impl[op] as (...a: unknown[]) => Promise<unknown>)(...args) } as unknown as OpsClient

const file = (name: string, bytes: Uint8Array, type = 'application/pdf'): InputFile => ({ id: name, name, size: bytes.length, type, bytes })
const fx = (n: string) => new Uint8Array(readFileSync(`${process.cwd()}/tests/fixtures/${n}`))
const warnings: string[] = []
const ctx = (files: InputFile[]): ToolCtx => ({ files, ops, signal: new AbortController().signal, progress: () => {}, warn: m => { warnings.push(m) } })

async function go<O>(def: ToolDef<O>, files: InputFile[], set?: (el: HTMLElement) => void) {
  const form = def.form({ files, signal: new AbortController().signal })
  set?.(form.el)
  return def.run(ctx(files), form.read())
}
const inputs = (el: HTMLElement) => [...el.querySelectorAll<HTMLInputElement>('input:not([type="radio"])')]
const choose = (el: HTMLElement, v: string) => {
  const r = el.querySelector<HTMLInputElement>(`input[type="radio"][value="${v}"]`)!
  r.checked = true
  r.dispatchEvent(new Event('change', { bubbles: true }))
}
const type = (i: HTMLInputElement, v: string) => { i.value = v }

describe('images-to-pdf', () => {
  const imgs = [
    file('a.jpg', fx('landscape-orient1.jpg'), 'image/jpeg'),
    file('b.jpg', fx('landscape-orient6.jpg'), 'image/jpeg'),
    file('c.png', fx('landscape.png'), 'image/png'),
  ]
  it('fit: three images -> three pages; the orient-6 one is portrait', async () => {
    const [out] = await go(imagesToPdfDef, imgs)
    expect(out!.name).toBe('a-images.pdf')
    const pages = (await PDFDocument.load(out!.bytes as Uint8Array)).getPages()
    expect(pages).toHaveLength(3)
    expect(pages[0]!.getWidth()).toBeGreaterThan(pages[0]!.getHeight())
    expect(pages[1]!.getHeight()).toBeGreaterThan(pages[1]!.getWidth())
  })
  it('reuses the original JPEG and PNG bytes and transfers only a redraw, including on rerun', async () => {
    const files = [...imgs, file('m.jpg', fx('landscape-orient5.jpg'), 'image/jpeg'), file('f.webp', new Uint8Array([1]), 'image/webp')]
    const drawImage = vi.fn(), close = vi.fn()
    const decode = vi.fn(async (_blob: Blob) => ({ width: 1, height: 1, close }))
    vi.stubGlobal('createImageBitmap', decode)
    vi.stubGlobal('OffscreenCanvas', class {
      getContext() { return { drawImage } }
      async convertToBlob() { return new Blob([PNG_1X1]) }
    })
    const run = vi.fn(async (_op: string, [batch]: OpArgs['imagesToPdf'], _signal: AbortSignal, { transfer }: { transfer: Transferable[] }) => {
      imgs.forEach((f, index) => expect(batch[index]!.bytes).toBe(f.bytes))
      expect(transfer).toEqual([batch[3]!.bytes.buffer, batch[4]!.bytes.buffer])
      expect(batch.slice(3).map(img => img.type)).toEqual(['image/png', 'image/png'])
      structuredClone(batch, { transfer })
      expect(batch[3]!.bytes.byteLength).toBe(0)
      expect(files.every(f => f.bytes.byteLength === f.size)).toBe(true)
      return new Uint8Array([1])
    })
    try {
      const job = { ...ctx(files), ops: { run } as unknown as OpsClient }
      for (let n = 0; n < 2; n++) await imagesToPdfDef.run(job, { pageSize: 'a4', margin: 0 })
      expect(run).toHaveBeenCalledTimes(2)
      expect(decode.mock.calls.map(([blob]) => blob.type)).toEqual(['image/jpeg', 'image/webp', 'image/jpeg', 'image/webp'])
      expect(drawImage).toHaveBeenCalledTimes(4)
      expect(close).toHaveBeenCalledTimes(4)
    } finally { vi.unstubAllGlobals() }
  })
  it('keeps the originals available after cancelling the conversion loop', async () => {
    const ac = new AbortController()
    const run = vi.fn()
    const job = { ...ctx(imgs), signal: ac.signal, progress: () => ac.abort(), ops: { run } as unknown as OpsClient }
    await expect(imagesToPdfDef.run(job, { pageSize: 'fit', margin: 0 })).rejects.toMatchObject({ name: 'CancelledError' })
    expect(run).not.toHaveBeenCalled()
    const [out] = await go(imagesToPdfDef, imgs)
    expect(await pageCount(out!.bytes as Uint8Array)).toBe(3)
  })
  it('warns per file when a mirrored (orientation 5) JPEG cannot be decoded by the browser', async () => {
    const warn = vi.fn()
    const files = [file('m.jpg', fx('landscape-orient5.jpg'), 'image/jpeg'), imgs[0]!]
    const form = imagesToPdfDef.form({ files, signal: new AbortController().signal })
    const out = await imagesToPdfDef.run({ ...ctx(files), warn }, form.read()) // jsdom has no createImageBitmap
    expect(out).toHaveLength(1)
    const mirrored = warn.mock.calls.map(c => c[0] as string).filter(m => /mirrored/.test(m))
    expect(mirrored).toHaveLength(1)
    expect(mirrored[0]).toMatch(/^m\.jpg is a mirrored photo/)
    expect(warn.mock.calls.some(c => /print size/.test(c[0] as string))).toBe(true) // the fixtures store none
  })
  it('refuses more than 300 images before reading any', async () => {
    const many = Array.from({ length: 301 }, (_, i) => file(`i${i}.png`, imgs[2]!.bytes, 'image/png'))
    await expect(go(imagesToPdfDef, many)).rejects.toThrow('limit of 300')
  })
  it('margin default follows page size', () => {
    const form = imagesToPdfDef.form({ files: imgs, signal: new AbortController().signal })
    expect(form.read()).toEqual({ pageSize: 'fit', margin: 0 })
    choose(form.el, 'a4')
    expect(form.el.querySelector<HTMLInputElement>('input[value="36"]')!.checked).toBe(true)
    expect(form.read()).toEqual({ pageSize: 'a4', margin: 36 })
  })
  it('A4 -> Letter keeps a margin the user chose; back to Same as image resets it', () => {
    const form = imagesToPdfDef.form({ files: imgs, signal: new AbortController().signal })
    choose(form.el, 'a4'); choose(form.el, '18'); choose(form.el, 'letter')
    expect(form.read()).toEqual({ pageSize: 'letter', margin: 18 })
    choose(form.el, 'fit')
    expect(form.read()).toEqual({ pageSize: 'fit', margin: 0 })
  })
})

describe('watermark', () => {
  it('stamps basic Latin text', async () => {
    const [out] = await go(watermarkDef, [file('d.pdf', await makePdf({ pages: 1 }))])
    expect(out!.name).toBe('d-watermarked.pdf')
    expect((await pageTexts(out!.bytes as Uint8Array))[0]).toContain('DRAFT')
  })
  it('Devanagari is drawn as an image: renderTextPng is called and every page gets the picture', async () => {
    renderTextPng.mockClear()
    const [out] = await go(watermarkDef, [file('d.pdf', await makePdf({ pages: 2 }))], el => type(inputs(el)[0]!, 'गोपनीय'))
    expect(renderTextPng).toHaveBeenCalledWith('गोपनीय', { fontSizePt: 60, color: 'gray' })
    const doc = await PDFDocument.load(out!.bytes as Uint8Array)
    expect(doc.getPageCount()).toBe(2)
    expect(await pageTexts(out!.bytes as Uint8Array)).toEqual(['Page 1', 'Page 2']) // no vector text added
  })
  it('Latin text never loads the canvas renderer', async () => {
    renderTextPng.mockClear()
    await go(watermarkDef, [file('d.pdf', await makePdf({ pages: 1 }))])
    expect(renderTextPng).not.toHaveBeenCalled()
  })
  it('a renderer failure becomes a ValidationError', async () => {
    renderTextPng.mockRejectedValueOnce(new Error('canvas broke'))
    await expect(go(watermarkDef, [file('d.pdf', await makePdf({ pages: 1 }))], el => type(inputs(el)[0]!, '机密'))).rejects.toBeInstanceOf(ValidationError)
  })
  it('validates size range', () => {
    const form = watermarkDef.form({ files: [], signal: new AbortController().signal })
    type(inputs(form.el)[2]!, '500') // Text, Pages, Size
    expect(() => form.read()).toThrow(ValidationError)
  })
  it('stamps only the chosen pages, and says which', async () => {
    warnings.length = 0
    const f = { ...file('d.pdf', await makePdf({ pages: 4 })), pageCount: 4 }
    const [out] = await go(watermarkDef, [f], el => type(inputs(el)[1]!, '2-3'))
    expect((await pageTexts(out!.bytes as Uint8Array)).map(t => t.includes('DRAFT'))).toEqual([false, true, true, false])
    expect(warnings).toContain('Watermarked pages 2-3.')
  })
  it('rejects a page that does not exist', async () => {
    const f = { ...file('d.pdf', await makePdf({ pages: 2 })), pageCount: 2 }
    const form = watermarkDef.form({ files: [f], signal: new AbortController().signal })
    type(inputs(form.el)[1]!, '5')
    expect(() => form.read()).toThrow(/Page 5 doesn't exist/)
  })
})

describe('page-numbers', () => {
  it('n-of-total puts "3 of 3" on page 3', async () => {
    const [out] = await go(pageNumbersDef, [file('p.pdf', await makePdf({ pages: 3 }))], el => {
      choose(el, 'n-of-total')
    })
    expect(out!.name).toBe('p-numbered.pdf')
    expect((await pageTexts(out!.bytes as Uint8Array))[2]).toContain('3 of 3')
  })
})

describe('page-numbers: some pages', () => {
  it('numbers only the chosen pages, the first one gets "Start at", and the note says so', async () => {
    warnings.length = 0
    const f = { ...file('p.pdf', await makePdf({ pages: 4 })), pageCount: 4 }
    const [out] = await go(pageNumbersDef, [f], el => { type(inputs(el)[0]!, '2-4'); choose(el, 'n-of-total') })
    const texts = await pageTexts(out!.bytes as Uint8Array)
    expect(texts[0]).toBe('Page 1')
    expect(texts.slice(1).map(t => t.replace(/^Page \d+ /, ''))).toEqual(['1 of 3', '2 of 3', '3 of 3'])
    expect(warnings).toContain('Numbered pages 2-4, starting at 1.')
  })
  it('shows the words only for the format that uses them', () => {
    const form = pageNumbersDef.form({ files: [], signal: new AbortController().signal })
    const wordFields = [...form.el.querySelectorAll<HTMLElement>('.field')].filter(f => /Word for/.test(f.textContent ?? ''))
    expect(wordFields.map(f => f.hidden)).toEqual([true, true])
    choose(form.el, 'page-n')
    expect(wordFields.map(f => f.hidden)).toEqual([false, true])
    choose(form.el, 'n-of-total')
    expect(wordFields.map(f => f.hidden)).toEqual([true, false])
  })
})

describe('page-numbers: non-Latin', () => {
  it('Devanagari digits: one picture per page, renderer called per distinct number, nothing vector added', async () => {
    renderTextPng.mockClear()
    const [out] = await go(pageNumbersDef, [file('p.pdf', await makePdf({ pages: 3 }))], el => { choose(el, 'devanagari') })
    expect(renderTextPng.mock.calls.map(c => c[0])).toEqual(['१', '२', '३'])
    expect(renderTextPng.mock.calls[0]![1]).toMatchObject({ color: 'ink', weight: 400 })
    expect(await pageTexts(out!.bytes as Uint8Array)).toEqual(['Page 1', 'Page 2', 'Page 3'])
    const doc = await PDFDocument.load(out!.bytes as Uint8Array)
    expect(doc.getPageCount()).toBe(3)
  })
  it('a custom non-Latin word counts as non-Latin even with Latin digits', async () => {
    renderTextPng.mockClear()
    await go(pageNumbersDef, [file('p.pdf', await makePdf({ pages: 1 }))], el => {
      choose(el, 'page-n')
      inputs(el)[4]!.value = 'पृष्ठ' // Pages, Start at, Size, Distance, then the word for Page
    })
    expect(renderTextPng.mock.calls.map(c => c[0])).toEqual(['पृष्ठ 1'])
  })
  it('Latin settings never load the canvas renderer', async () => {
    renderTextPng.mockClear()
    await go(pageNumbersDef, [file('p.pdf', await makePdf({ pages: 2 }))])
    expect(renderTextPng).not.toHaveBeenCalled()
  })
  it('warns when the renderer reports missing glyphs', async () => {
    warnings.length = 0
    renderTextPng.mockImplementationOnce(async () => ({ png: PNG_1X1, widthPt: 10, heightPt: 10, scale: 4, clamped: false, missing: ['१'] }))
    await go(pageNumbersDef, [file('p.pdf', await makePdf({ pages: 1 }))], el => { choose(el, 'devanagari') })
    expect(warnings).toHaveLength(1)
    expect(warnings[0]).toContain('१')
  })
  it('watermark also warns about missing glyphs', async () => {
    warnings.length = 0
    renderTextPng.mockImplementationOnce(async () => ({ png: PNG_1X1, widthPt: 10, heightPt: 10, scale: 4, clamped: false, missing: ['机'] }))
    await go(watermarkDef, [file('d.pdf', await makePdf({ pages: 1 }))], el => type(inputs(el)[0]!, '机密'))
    expect(warnings[0]).toContain('机')
  })
})

describe('protect / unlock', () => {
  const src = async () => file('s.pdf', await makePdf({ pages: 2 }))
  it('mismatched confirm -> ValidationError', () => {
    const form = protectDef.form({ files: [], signal: new AbortController().signal })
    const [a, b] = inputs(form.el)
    type(a!, 'secret1'); type(b!, 'secret2')
    expect(() => form.read()).toThrow(ValidationError)
    expect(() => form.read()).toThrow('Passwords don’t match.')
  })
  it('empty password -> ValidationError', () => {
    const form = protectDef.form({ files: [], signal: new AbortController().signal })
    expect(() => form.read()).toThrow(ValidationError)
  })
  it('protect then unlock round-trips the text; password inputs are cleared after both', async () => {
    const f = await src()
    const pform = protectDef.form({ files: [f], signal: new AbortController().signal })
    const pins = inputs(pform.el)
    type(pins[0]!, 'pa55 word'); type(pins[1]!, 'pa55 word'); type(pins[2]!, 'own')
    const [locked] = await protectDef.run(ctx([f]), pform.read())
    expect(locked!.name).toBe('s-protected.pdf')
    expect(pins.map(i => i.value)).toEqual(['', '', ''])
    await expect(pageCount(locked!.bytes as Uint8Array)).rejects.toThrow()

    const uform = unlockDef.form({ files: [], signal: new AbortController().signal })
    const uin = inputs(uform.el)[0]!
    type(uin, 'pa55 word')
    const [open] = await unlockDef.run(ctx([file('s-protected.pdf', locked!.bytes as Uint8Array)]), uform.read())
    expect(open!.name).toBe('s-protected-unlocked.pdf')
    expect(uin.value).toBe('')
    expect(await pageTexts(open!.bytes as Uint8Array)).toEqual(['Page 1', 'Page 2'])
  })
  it('wrong password -> WrongPasswordError, and the typed password is kept for a retry', async () => {
    const f = await src()
    const [locked] = await go(protectDef, [f], el => { const i = inputs(el); type(i[0]!, 'right1'); type(i[1]!, 'right1') })
    const form = unlockDef.form({ files: [], signal: new AbortController().signal })
    const uin = inputs(form.el)[0]!
    type(uin, 'wrong')
    await expect(unlockDef.run(ctx([file('l.pdf', locked!.bytes as Uint8Array)]), form.read())).rejects.toBeInstanceOf(WrongPasswordError)
    expect(uin.value).toBe('wrong')
  })
  it('unlocking a PDF with no password -> ValidationError, and the input is kept', async () => {
    const form = unlockDef.form({ files: [], signal: new AbortController().signal })
    const uin = inputs(form.el)[0]!
    type(uin, 'anything')
    await expect(unlockDef.run(ctx([await src()]), form.read())).rejects.toBeInstanceOf(ValidationError)
    expect(uin.value).toBe('anything')
  })
  it('protect keeps inputs when run fails, so the user can retry', async () => {
    const form = protectDef.form({ files: [], signal: new AbortController().signal })
    const i = inputs(form.el)
    type(i[0]!, 'abc123'); type(i[1]!, 'abc123')
    await expect(protectDef.run(ctx([file('bad.pdf', new TextEncoder().encode('nope'))]), form.read())).rejects.toThrow()
    expect(i.map(x => x.value)).toEqual(['abc123', 'abc123', ''])
  })
  it('inputs are cleared when the form is aborted (Clear / leaving the page); no password in attributes', () => {
    const ac = new AbortController()
    const form = protectDef.form({ files: [], signal: ac.signal })
    const i = inputs(form.el)
    type(i[0]!, 'zzz-secret'); type(i[1]!, 'zzz-secret')
    expect(form.el.outerHTML).not.toContain('zzz-secret')
    ac.abort()
    expect(i.map(x => x.value)).toEqual(['', '', ''])
  })
  it('password fields are type=password with the specified autocomplete', () => {
    const p = inputs(protectDef.form({ files: [], signal: new AbortController().signal }).el)
    expect(p.every(i => i.type === 'password')).toBe(true)
    expect(p[0]!.autocomplete).toBe('off')
    expect(inputs(unlockDef.form({ files: [], signal: new AbortController().signal }).el)[0]!.autocomplete).toBe('off')
  })
})

describe('pdf-to-images naming (pure part)', () => {
  it('zero-pads to the page-count width and honours the page list', () => {
    expect(planPageImages('all', 12, 'Doc.pdf', 'image/png').map(p => p.name).slice(0, 2)).toEqual(['Doc-page-01.png', 'Doc-page-02.png'])
    expect(planPageImages('2, 10-', 100, 'Doc.pdf', 'image/jpeg').slice(0, 2)).toEqual([{ index: 1, name: 'Doc-page-002.jpg' }, { index: 9, name: 'Doc-page-010.jpg' }])
    expect(planPageImages('3', 5, 'Doc.pdf', 'image/png')[0]!.name).toBe('Doc-page-3.png')
  })
  it('rejects pages out of range', () => {
    expect(() => planPageImages('9', 5, 'x.pdf', 'image/png')).toThrow(ValidationError)
  })
  it('caps a run at MAX_IMAGE_PAGES and points to the page field (B4a)', () => {
    expect(MAX_IMAGE_PAGES).toBe(300)
    expect(planPageImages('all', MAX_IMAGE_PAGES, 'x.pdf', 'image/png')).toHaveLength(MAX_IMAGE_PAGES)
    expect(() => planPageImages('all', MAX_IMAGE_PAGES + 1, 'x.pdf', 'image/png')).toThrow(/page.*(field|range)|range/i)
    expect(() => planPageImages('all', MAX_IMAGE_PAGES + 1, 'x.pdf', 'image/png')).toThrow(ValidationError)
    expect(planPageImages('1-3', 5000, 'x.pdf', 'image/png')).toHaveLength(3)
  })
})
