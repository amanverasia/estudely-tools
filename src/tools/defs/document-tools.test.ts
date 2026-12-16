// @vitest-environment jsdom
import { readFileSync } from 'node:fs'
import { describe, expect, it, vi } from 'vitest'
import { type PDFDict, PDFDocument, PDFName, PDFRawStream, StandardFonts } from 'pdf-lib'
import type { OpsClient } from '../../job/ops-client'
import type { InputFile } from '../../job/task'
import { ValidationError } from '../../lib/errors'
import {
  editMetadata,
  extractAttachments,
  extractImages,
  fillForm,
  flattenForms,
  inspectDocument,
  readFormFields,
  readMetadata,
} from '../../lib/document-tools'
import { makePdf } from '../../test/fixtures'
import type { ToolCtx } from '../types'
import attachmentsDef from './attachments'
import extractImagesDef from './extract-images'
import fillFormsDef from './fill-forms'
import flattenDef from './flatten'
import inspectDef from './inspect'
import metadataDef from './metadata'
import pdfToTextDef from './pdf-to-text'

// pdf.js is exercised for real in e2e; here a fake page returns fixed items.
const fakePages = vi.hoisted(() => ({ pages: [] as { str: string; eol?: boolean }[][] }))
vi.mock('../../lib/render', () => ({
  warmRenderer: async () => {},
  openPdf: async () => ({
    numPages: fakePages.pages.length,
    getPage: async (n: number) => ({
      cleanup() {},
      getTextContent: async () => ({
        items: fakePages.pages[n - 1]!.map((w, i) => ({
          str: w.str,
          transform: [12, 0, 0, 12, 50 + i * 80, 700 - i * 20],
          width: w.str.length * 7,
          hasEOL: !!w.eol,
        })),
      }),
    }),
    loadingTask: { destroy: async () => {} },
  }),
}))

const impl = { inspectDocument, readMetadata, editMetadata, extractImages, extractAttachments, flattenForms, fillForm, readFormFields } as unknown as Record<string, (...a: unknown[]) => Promise<unknown>>
const ops = { run: async (op: string, args: unknown[]) => impl[op]!(...args) } as unknown as OpsClient

const file = (name: string, bytes: Uint8Array): InputFile => ({ id: name, name, size: bytes.length, type: 'application/pdf', bytes })
const warnings: string[] = []
const details: HTMLElement[] = []
const ctx = (files: InputFile[]): ToolCtx => ({
  files, ops, signal: new AbortController().signal,
  progress: () => {}, warn: m => { warnings.push(m) }, detail: el => { details.push(el) },
})
const textInputs = (el: HTMLElement) => [...el.querySelectorAll<HTMLInputElement>('input[type="text"], input:not([type])')]

async function go<O>(def: { form: (c: { files: InputFile[]; signal: AbortSignal }) => { el: HTMLElement; read: (n?: number) => O }; run: (c: ToolCtx, o: O) => Promise<{ name: string; type: string; bytes: Uint8Array | Blob }[]> }, files: InputFile[], set?: (el: HTMLElement) => void) {
  const form = def.form({ files, signal: new AbortController().signal })
  set?.(form.el)
  return def.run(ctx(files), form.read(files[0]?.pageCount))
}

describe('pdf-to-text', () => {
  it('saves the chosen pages as a text file with headings', async () => {
    fakePages.pages = [
      [{ str: 'First', eol: true }],
      [{ str: 'Second', eol: true }],
      [{ str: 'Third', eol: true }],
    ]
    const f = file('doc.pdf', await makePdf({ pages: 3 }))
    const [out] = await pdfToTextDef.run(ctx([f]), { pages: '2-3', markers: true })
    expect(out!.name).toBe('doc-text.txt')
    expect(out!.type).toBe('text/plain;charset=utf-8')
    expect(new TextDecoder().decode(out!.bytes as Uint8Array)).toBe('--- Page 2 ---\nSecond\n\n--- Page 3 ---\nThird\n')
  })

  it('warns about pages with no text and validates the page list in the form', async () => {
    fakePages.pages = [[{ str: 'Only' }], []]
    const f = { ...file('doc.pdf', await makePdf({ pages: 2 })), pageCount: 2 }
    warnings.length = 0
    const [out] = await pdfToTextDef.run(ctx([f]), { pages: 'all', markers: false })
    expect(new TextDecoder().decode(out!.bytes as Uint8Array)).toContain('Only')
    expect(warnings.some(m => /No text was found on page 2/.test(m))).toBe(true)
    const form = pdfToTextDef.form({ files: [f], signal: new AbortController().signal })
    const input = textInputs(form.el)[0]!
    input.value = '9'
    expect(() => form.read()).toThrow(ValidationError)
  })
})

describe('inspect', () => {
  it('shows the findings and saves a report', async () => {
    warnings.length = 0; details.length = 0
    const f = file('plain.pdf', await makePdf({ pages: 2 }))
    const [out] = await go(inspectDef as never, [f])
    expect(out!.name).toBe('plain-report.txt')
    const txt = new TextDecoder().decode(out!.bytes as Uint8Array)
    expect(txt).toContain('Helvetica (Type1) — not embedded')
    expect(txt).toContain('2 pages')
    expect(details).toHaveLength(1)
    expect(details[0]!.textContent).toContain('Page sizes')
    expect(details[0]!.textContent).toContain('Permissions')
  })
})

async function titledPdf(): Promise<Uint8Array> {
  const doc = await PDFDocument.load(await makePdf({ pages: 1 }))
  doc.setTitle('Before')
  doc.setAuthor('Someone')
  return doc.save()
}

describe('metadata', () => {
  it('pre-fills the boxes, then edits and clears entries', async () => {
    const f = file('doc.pdf', await titledPdf())
    const form = metadataDef.form(ctx([f]))
    expect(() => form.read()).toThrow(/Reading/)
    await vi.waitFor(() => expect(textInputs(form.el)[0]!.value).toBe('Before'))
    const inputs = textInputs(form.el)
    inputs[0]!.value = 'After'
    inputs[1]!.value = '' // clear the author
    const [out] = await metadataDef.run(ctx([f]), form.read())
    expect(out!.name).toBe('doc-metadata.pdf')
    const m = await readMetadata(out!.bytes as Uint8Array)
    expect(m.title).toBe('After')
    expect(m.author).toBeUndefined()
  })

  it('offers the original unchanged when nothing changed', async () => {
    warnings.length = 0
    const f = file('doc.pdf', await titledPdf())
    const form = metadataDef.form(ctx([f]))
    await vi.waitFor(() => expect(textInputs(form.el)[0]!.value).toBe('Before'))
    const [out] = await metadataDef.run(ctx([f]), form.read())
    expect(out!.name).toBe('doc.pdf')
    expect(out!.bytes).toEqual(f.bytes)
    expect(warnings.some(m => /Nothing changed/.test(m))).toBe(true)
  })
})

describe('extract-images and attachments', () => {
  const fx = (n: string) => new Uint8Array(readFileSync(`${process.cwd()}/tests/fixtures/${n}`))

  it('prefixes extracted JPEGs with the file name and keeps original bytes', async () => {
    warnings.length = 0
    const jpeg = fx('landscape-orient1.jpg')
    const doc = await PDFDocument.create()
    const page = doc.addPage([300, 200])
    page.drawImage(await doc.embedJpg(jpeg), { x: 0, y: 0, width: 300, height: 200 })
    const [out] = await go(extractImagesDef as never, [file('photo.pdf', await doc.save())])
    expect(out!.name).toBe('photo-image-01.jpg')
    expect(out!.bytes).toEqual(jpeg)
    expect(warnings.some(m => /Saved 1 picture/.test(m))).toBe(true)
  })

  it('explains when pictures are only in unsavable formats', async () => {
    const doc = await PDFDocument.create()
    const page = doc.addPage([200, 200])
    const ctx = doc.context
    const stream = ctx.register(PDFRawStream.of(
      ctx.obj({ Type: 'XObject', Subtype: 'Image', Width: 8, Height: 1, ColorSpace: 'DeviceGray', BitsPerComponent: 1, Filter: 'CCITTFaxDecode' }) as PDFDict,
      Uint8Array.from([0xff]),
    ))
    page.node.set(PDFName.of('Resources'), ctx.obj({ XObject: { Im1: stream } }))
    await expect(go(extractImagesDef as never, [file('scan.pdf', await doc.save({ useObjectStreams: false }))])).rejects.toThrow(/cannot save/)
  })

  it('saves attachments under their own names', async () => {
    warnings.length = 0
    const doc = await PDFDocument.create()
    doc.addPage([200, 200])
    await doc.attach('data:text/plain;base64,aGVsbG8=', 'greeting.txt')
    const [out] = await go(attachmentsDef as never, [file('doc.pdf', await doc.save())])
    expect(out!.name).toBe('greeting.txt')
    expect(new TextDecoder().decode(out!.bytes as Uint8Array)).toBe('hello')
    expect(warnings.some(m => /Saved 1 attached file/.test(m))).toBe(true)
    await expect(go(attachmentsDef as never, [file('bare.pdf', await makePdf({ pages: 1 }))])).rejects.toThrow(/no attached files/)
  })
})

async function smallFormPdf(): Promise<Uint8Array> {
  const doc = await PDFDocument.create()
  const font = await doc.embedFont(StandardFonts.Helvetica)
  const page = doc.addPage([400, 400])
  page.drawText('Form', { x: 20, y: 360, size: 18, font })
  const form = doc.getForm()
  const text = form.createTextField('person.name')
  text.setText('Ada')
  text.addToPage(page, { x: 20, y: 300, width: 160, height: 24 })
  const agree = form.createCheckBox('agree')
  agree.addToPage(page, { x: 20, y: 260, width: 20, height: 20 })
  const size = form.createRadioGroup('size')
  size.addOptionToPage('small', page, { x: 20, y: 220, width: 20, height: 20 })
  size.addOptionToPage('large', page, { x: 20, y: 190, width: 20, height: 20 })
  return doc.save()
}

describe('flatten', () => {
  it('flattens fields and says so', async () => {
    warnings.length = 0
    const f = file('form.pdf', await smallFormPdf())
    const [out] = await go(flattenDef as never, [f])
    expect(out!.name).toBe('form-flattened.pdf')
    expect(await readFormFields(out!.bytes as Uint8Array)).toEqual([])
    expect(warnings.some(m => /Flattened 3 form fields/.test(m))).toBe(true)
  })
})

describe('fill-forms', () => {
  it('builds controls from the fields, sends only changes, and fills them', async () => {
    warnings.length = 0
    const f = file('form.pdf', await smallFormPdf())
    const form = fillFormsDef.form(ctx([f]))
    await vi.waitFor(() => expect(textInputs(form.el).some(i => i.value === 'Ada')).toBe(true))
    const nameInput = textInputs(form.el).find(i => i.value === 'Ada')!
    nameInput.value = 'Grace'
    const agree = [...form.el.querySelectorAll<HTMLInputElement>('input[type="checkbox"]')][0]!
    agree.checked = true
    const sizeLarge = [...form.el.querySelectorAll<HTMLInputElement>('input[type="radio"]')].find(r => r.value === 'large')!
    sizeLarge.checked = true
    const opts = form.read()
    expect(opts.values).toEqual({ 'person.name': 'Grace', agree: true, size: 'large' })
    const [out] = await fillFormsDef.run(ctx([f]), opts)
    expect(out!.name).toBe('form-filled.pdf')
    const fields = new Map((await readFormFields(out!.bytes as Uint8Array)).map(x => [x.name, x]))
    expect(fields.get('person.name')!.value).toBe('Grace')
    expect(fields.get('agree')!.value).toBe(true)
    expect(fields.get('size')!.value).toBe('large')
    expect(warnings.some(m => /Filled in 3 fields/.test(m))).toBe(true)
  })

  it('offers the original unchanged when no field was touched', async () => {
    warnings.length = 0
    const f = file('form.pdf', await smallFormPdf())
    const form = fillFormsDef.form(ctx([f]))
    await vi.waitFor(() => expect(textInputs(form.el).some(i => i.value === 'Ada')).toBe(true))
    const [out] = await fillFormsDef.run(ctx([f]), form.read())
    expect(out!.name).toBe('form.pdf')
    expect(out!.bytes).toEqual(f.bytes)
    expect(warnings.some(m => /No fields were changed/.test(m))).toBe(true)
  })

  it('reads a refused Run before the fields load finishes', async () => {
    const f = file('form.pdf', await smallFormPdf())
    const form = fillFormsDef.form(ctx([f]))
    expect(() => form.read()).toThrow(/Still reading/)
  })
})
