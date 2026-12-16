import {
  AnnotationFlags,
  PDFArray,
  PDFBool,
  PDFButton,
  PDFCheckBox,
  PDFDict,
  PDFDocument,
  PDFDropdown,
  PDFHexString,
  PDFName,
  PDFNumber,
  PDFOptionList,
  PDFRadioGroup,
  PDFRawStream,
  PDFRef,
  PDFSignature,
  PDFStream,
  PDFString,
  PDFTextField,
  decodePDFRawStream,
  type PDFObject,
  type PDFPage,
} from 'pdf-lib'
import { zlibSync } from 'fflate'
import { CorruptPdfError, ValidationError } from './errors'
import { uniqueNames } from './names'
import { loadPdf, preparePageForDrawing, saveCopy } from './pdf-ops'
import { effectiveBox } from './geometry'
import { userUnit } from './pdf-stamp'
import { inspectDoc, type SafetyReport } from './pdf-safety'

// Pure operations on PDF bytes for the inspector, metadata, extracted images
// and attachments, and AcroForm fill/flatten. They run in the ops worker and
// in Node tests; inputs are never mutated and nothing here touches the
// network or storage. Text extraction uses pdf.js separately in page-text.ts.

const N = (s: string) => PDFName.of(s)
const STATS_MAX_PIXELS = 100_000_000

const isStr = (o: PDFObject | undefined): o is PDFString | PDFHexString => o instanceof PDFString || o instanceof PDFHexString
const nameText = (o: PDFObject | undefined): string | undefined => (o instanceof PDFName ? o.decodeText() : undefined)
const numOf = (d: PDFDict, k: string): number | undefined => { const v = d.lookup(N(k)); return v instanceof PDFNumber ? v.asNumber() : undefined }
const strOf = (o: PDFObject | undefined): string | undefined => (isStr(o) ? o.decodeText() : undefined)

function dictOf(o: PDFObject | undefined): PDFDict | undefined {
  return o instanceof PDFDict ? o : o instanceof PDFStream ? o.dict : undefined
}

// ---------------------------------------------------------------------------
// stream decoding (Flate/LZW/ASCII85/ASCIIHex/RunLength, predictor reversal)
// ---------------------------------------------------------------------------

// Reverses the prediction DecodeParms of a Flate/LZW stream. pdf-lib's
// decoder stops after un-filtering, leaving PNG row predictors (Predictor
// >= 10) and TIFF horizontal differencing (Predictor 2) for us to undo.
function reversePredictor(data: Uint8Array, predictor: number, colors: number, bpc: number, columns: number): Uint8Array | null {
  if (predictor === 1) return data
  if (predictor === 2) {
    if (bpc !== 8) return null
    const row = columns * colors
    if (row <= 0 || data.length < row) return null
    const out = data.slice()
    for (let i = colors; i < out.length; i++) {
      if (i % row >= colors) out[i] = (out[i]! + out[i - colors]!) & 0xff
    }
    return out
  }
  if (predictor < 10) return null
  const rowBytes = Math.ceil((columns * colors * bpc) / 8)
  const bpp = Math.max(1, Math.ceil((colors * bpc) / 8))
  if (rowBytes <= 0 || data.length < (rowBytes + 1)) return null
  const rows = Math.floor(data.length / (rowBytes + 1))
  const out = new Uint8Array(rowBytes * rows)
  for (let y = 0; y < rows; y++) {
    const type = data[y * (rowBytes + 1)]!
    const src = y * (rowBytes + 1) + 1
    const dst = y * rowBytes
    const up = dst - rowBytes
    for (let x = 0; x < rowBytes; x++) {
      const raw = data[src + x]!
      const a = x >= bpp ? out[dst + x - bpp]! : 0
      const b = y > 0 ? out[up + x]! : 0
      const c = y > 0 && x >= bpp ? out[up + x - bpp]! : 0
      let p: number
      switch (type) {
        case 0: p = 0; break
        case 1: p = a; break
        case 2: p = b; break
        case 3: p = (a + b) >> 1; break
        case 4: { const q = a + b - c, pa = Math.abs(q - a), pb = Math.abs(q - b), pc = Math.abs(q - c); p = pa <= pb && pa <= pc ? a : pb <= pc ? b : c; break }
        default: return null
      }
      out[dst + x] = (raw + p) & 0xff
    }
  }
  return out
}

function predictorParms(doc: PDFDocument, stream: PDFRawStream): { predictor: number; colors: number; bpc: number; columns: number } | null {
  const parms = doc.context.lookup(stream.dict.get(N('DecodeParms')))
  const pick = parms instanceof PDFDict ? parms : parms instanceof PDFArray ? parms.asArray().find(p => p instanceof PDFDict) as PDFDict | undefined : undefined
  if (!pick) return null
  const predictor = numOf(pick, 'Predictor') ?? 1
  if (predictor === 1) return null
  return {
    predictor,
    colors: numOf(pick, 'Colors') ?? 1,
    bpc: numOf(pick, 'BitsPerComponent') ?? 8,
    columns: numOf(pick, 'Columns') ?? 1,
  }
}

// Decoded bytes of a stream whose filters are the ones pdf-lib can undo.
// Throws (UnsupportedEncodingError) for DCT/JPX/CCITT and friends.
function decodedBytes(doc: PDFDocument, stream: PDFRawStream): Uint8Array {
  const raw = decodePDFRawStream(stream).decode()
  const parms = predictorParms(doc, stream)
  if (!parms) return raw
  const out = reversePredictor(raw, parms.predictor, parms.colors, parms.bpc, parms.columns)
  if (!out) throw new Error('predictor')
  return out
}

function filtersOf(doc: PDFDocument, d: PDFDict): string[] | null {
  const f = doc.context.lookup(d.get(N('Filter')))
  if (f instanceof PDFName) return [f.decodeText()]
  if (f instanceof PDFArray) {
    const out: string[] = []
    for (let i = 0; i < f.size(); i++) { const x = f.lookup(i); if (!(x instanceof PDFName)) return null; out.push(x.decodeText()) }
    return out
  }
  return f === undefined ? [] : null
}

// ---------------------------------------------------------------------------
// metadata (Info dictionary + XMP read-out)
// ---------------------------------------------------------------------------

export interface XmpInfo {
  title?: string
  author?: string
  subject?: string
  keywords?: string
  creatorTool?: string
  producer?: string
  createDate?: string
  modifyDate?: string
  pdfVersion?: string
}

export interface MetadataInfo {
  title?: string
  author?: string
  subject?: string
  keywords?: string
  creator?: string
  producer?: string
  creationDate?: string /* ISO */
  modificationDate?: string /* ISO */
  hasXmp: boolean
  xmp: XmpInfo
}

// Fields the metadata tool may set. `undefined` leaves an entry alone;
// an empty string removes it.
export interface MetadataEdit {
  title?: string
  author?: string
  subject?: string
  keywords?: string
  creator?: string
  producer?: string
}

const xmlUnescape = (s: string): string => s
  .replace(/&#x([0-9a-fA-F]+);/g, (_, h: string) => String.fromCodePoint(parseInt(h, 16)))
  .replace(/&#(\d+);/g, (_, d: string) => String.fromCodePoint(Number(d)))
  .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'")
  .replace(/&amp;/g, '&')

// First <rdf:li> text inside <tag>...</tag>, or the element text itself.
function xmpText(xml: string, tag: string): string | undefined {
  const block = new RegExp(`<${tag}[ >][\\s\\S]*?</${tag}>`).exec(xml)?.[0]
  if (!block) return undefined
  const li = /<rdf:li[^>]*>([^<]*)<\/rdf:li>/.exec(block)?.[1]
  const text = xmlUnescape((li ?? />([^<]*)</.exec(block)?.[1] ?? '').trim())
  return text || undefined
}

function xmpList(xml: string, tag: string): string | undefined {
  const block = new RegExp(`<${tag}[ >][\\s\\S]*?</${tag}>`).exec(xml)?.[0]
  if (!block) return undefined
  const items = [...block.matchAll(/<rdf:li[^>]*>([^<]*)<\/rdf:li>/g)].map(m => xmlUnescape(m[1]!.trim())).filter(Boolean)
  return items.length ? items.join(', ') : undefined
}

function xmpAttr(xml: string, attr: string): string | undefined {
  const m = new RegExp(`${attr.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\s*=\\s*"([^"]*)"`).exec(xml)
  const text = m?.[1] ? xmlUnescape(m[1].trim()) : undefined
  return text || undefined
}

function parseXmp(xml: string): XmpInfo {
  return {
    title: xmpText(xml, 'dc:title'),
    author: xmpList(xml, 'dc:creator'),
    subject: xmpText(xml, 'dc:description'),
    keywords: xmpText(xml, 'pdf:Keywords') ?? xmpAttr(xml, 'pdf:Keywords'),
    creatorTool: xmpText(xml, 'xmp:CreatorTool') ?? xmpAttr(xml, 'xmp:CreatorTool'),
    producer: xmpText(xml, 'pdf:Producer') ?? xmpAttr(xml, 'pdf:Producer'),
    createDate: xmpText(xml, 'xmp:CreateDate') ?? xmpAttr(xml, 'xmp:CreateDate'),
    modifyDate: xmpText(xml, 'xmp:ModifyDate') ?? xmpAttr(xml, 'xmp:ModifyDate'),
    pdfVersion: xmpText(xml, 'pdf:PDFVersion') ?? xmpAttr(xml, 'pdf:PDFVersion'),
  }
}

function xmpOf(doc: PDFDocument): { present: boolean; info: XmpInfo } {
  const meta = doc.catalog.lookup(N('Metadata'))
  if (!(meta instanceof PDFStream)) return { present: false, info: {} }
  try {
    const bytes = meta instanceof PDFRawStream ? decodedBytes(doc, meta) : 'getUnencodedContents' in meta ? (meta as PDFStream & { getUnencodedContents(): Uint8Array }).getUnencodedContents() : meta.getContents()
    return { present: true, info: parseXmp(new TextDecoder().decode(bytes)) }
  } catch {
    return { present: true, info: {} }
  }
}

const safeGet = (f: () => string | undefined): string | undefined => { try { const v = f(); return v === '' ? undefined : v } catch { return undefined } }

export function readMetadataFrom(doc: PDFDocument): MetadataInfo {
  const xmp = xmpOf(doc)
  const iso = (d: Date | undefined) => (d && !Number.isNaN(d.getTime()) ? d.toISOString() : undefined)
  return {
    title: safeGet(() => doc.getTitle()),
    author: safeGet(() => doc.getAuthor()),
    subject: safeGet(() => doc.getSubject()),
    keywords: safeGet(() => doc.getKeywords()),
    creator: safeGet(() => doc.getCreator()),
    producer: safeGet(() => doc.getProducer()),
    creationDate: iso(safeGetDate(() => doc.getCreationDate())),
    modificationDate: iso(safeGetDate(() => doc.getModificationDate())),
    hasXmp: xmp.present,
    xmp: xmp.info,
  }
}

function safeGetDate(f: () => Date | undefined): Date | undefined { try { return f() } catch { return undefined } }

export async function readMetadata(input: Uint8Array): Promise<MetadataInfo> {
  return readMetadataFrom(await loadPdf(input))
}

const INFO_KEY = { title: 'Title', author: 'Author', subject: 'Subject', keywords: 'Keywords', creator: 'Creator', producer: 'Producer' } as const

// Sets the classic Info entries (empty string removes the entry) and stamps
// a new modification date. XMP is left as it is: many fields live there too,
// and some viewers prefer it, which the caller warns about.
export async function editMetadata(input: Uint8Array, fields: MetadataEdit): Promise<Uint8Array> {
  const values = Object.values(fields)
  for (const v of values) {
    if (v !== undefined && typeof v !== 'string') throw new ValidationError('Document information must be text.')
  }
  if (values.every(v => v === undefined)) return input.slice()
  const doc = await loadPdf(input)
  const info = (): PDFDict | undefined => dictOf(doc.context.lookup(doc.context.trailerInfo.Info))
  const apply = (k: keyof MetadataEdit, set: (v: string) => void) => {
    const v = fields[k]
    if (v === undefined) return
    if (v) set(v)
    else info()?.delete(N(INFO_KEY[k]))
  }
  apply('title', v => doc.setTitle(v))
  apply('author', v => doc.setAuthor(v))
  apply('subject', v => doc.setSubject(v))
  apply('keywords', v => doc.setKeywords([v]))
  apply('creator', v => doc.setCreator(v))
  apply('producer', v => doc.setProducer(v))
  doc.setModificationDate(new Date())
  return doc.save({ useObjectStreams: true })
}

// ---------------------------------------------------------------------------
// form fields
// ---------------------------------------------------------------------------

export type FormFieldType = 'text' | 'checkbox' | 'radio' | 'dropdown' | 'option-list' | 'button' | 'signature' | 'unknown'

export interface FormFieldInfo {
  name: string
  type: FormFieldType
  readOnly?: boolean
  value?: string | boolean | string[]
  options?: string[] /* labels, in PDF order */
  exportValues?: string[] /* dropdown/option-list: /Opt values in the same order */
  multiple?: boolean /* dropdown/option-list: several values at once */
  multiline?: boolean /* text field */
}

export type FormValue = string | boolean | string[]

export function formFieldsOf(doc: PDFDocument): FormFieldInfo[] {
  // getForm() drops XFA packets and emits a warning. Never call it for XFA.
  if (doc.catalog.lookupMaybe(N('AcroForm'), PDFDict)?.has(N('XFA'))) return []
  let fields: ReturnType<ReturnType<PDFDocument['getForm']>['getFields']>
  try { fields = doc.getForm().getFields() } catch { return [] }
  const out: FormFieldInfo[] = []
  for (const f of fields) {
    const name = f.getName()
    try {
      if (f instanceof PDFTextField && f.isPassword()) out.push({ name, type: 'text', readOnly: true })
      else if (f instanceof PDFTextField) out.push({ name, type: 'text', value: f.getText(), multiline: f.isMultiline() })
      else if (f instanceof PDFCheckBox) out.push({ name, type: 'checkbox', value: f.isChecked() })
      else if (f instanceof PDFRadioGroup) out.push({ name, type: 'radio', value: f.getSelected(), options: f.getOptions() })
      else if (f instanceof PDFDropdown || f instanceof PDFOptionList) {
        const options = f.acroField.getOptions()
        const multiple = f.isMultiselect()
        const selected = f.getSelected()
        out.push({
          name, type: f instanceof PDFDropdown ? 'dropdown' : 'option-list', multiple,
          value: multiple ? selected : selected[0],
          options: options.map(o => o.display.decodeText()),
          exportValues: options.map(o => o.value.decodeText()),
        })
      }
      else if (f instanceof PDFButton) out.push({ name, type: 'button' })
      else if (f instanceof PDFSignature) out.push({ name, type: 'signature' })
      else out.push({ name, type: 'unknown' })
      if (f.isReadOnly()) out[out.length - 1]!.readOnly = true
    } catch {
      out.push({ name, type: 'unknown' })
    }
  }
  return out
}

export async function readFormFields(input: Uint8Array): Promise<FormFieldInfo[]> {
  return formFieldsOf(await loadPdf(input))
}

export interface FillFormResult { bytes: Uint8Array; filled: string[] }

function writeChoice(field: PDFDropdown | PDFOptionList, values: string[]) {
  const options = new Map(field.acroField.getOptions().map((o, index) => [o.value.decodeText(), { ...o, index }]))
  const selected = values.map(v => {
    const option = options.get(v)
    if (option) return option
    // An editable dropdown may also contain free text.
    const text = PDFHexString.fromText(v)
    return { value: text, display: text, index: -1 }
  })
  // pdf-lib's select() validates labels and saves them as /V. Its appearance
  // providers also read /V literally, so use labels only while drawing.
  const { dict } = field.acroField
  dict.set(N('V'), dict.context.obj(selected.map(o => o.display)))
  field.defaultUpdateAppearances(field.doc.getForm().getDefaultFont())
  if (!selected.length) dict.delete(N('V'))
  else dict.set(N('V'), selected.length === 1 ? selected[0]!.value : dict.context.obj(selected.map(o => o.value)))
  const indices = selected.map(o => o.index).sort((a, b) => a - b)
  if (indices.length > 1 && indices[0]! >= 0) dict.set(N('I'), dict.context.obj(indices))
  else dict.delete(N('I'))
}

export async function fillForm(input: Uint8Array, values: Record<string, FormValue>): Promise<FillFormResult> {
  if (!values || typeof values !== 'object' || Array.isArray(values)) throw new ValidationError('No form values were given.')
  for (const v of Object.values(values)) {
    const ok = typeof v === 'string' || typeof v === 'boolean' || (Array.isArray(v) && v.every(x => typeof x === 'string'))
    if (!ok) throw new ValidationError('Form values must be text, ticked or unticked, or a list of choices.')
  }
  const doc = await loadPdf(input)
  if (inspectDoc(doc).hasXfa) throw new ValidationError('This is a dynamic (XFA) form. Its fields cannot be filled in here; open it in a form reader that supports XFA.')
  const form = doc.getForm()
  const byName = new Map(formFieldsOf(doc).map(f => [f.name, f]))
  if (!byName.size) throw new ValidationError('This PDF has no form fields to fill in.')
  const names = Object.keys(values)
  if (!names.length) return { bytes: input.slice(), filled: [] }
  if (names.some(n => !byName.has(n))) throw new ValidationError('A requested field does not exist in this PDF.')
  // Validate everything before touching the document.
  for (const name of names) {
    const info = byName.get(name)!
    const v = values[name]!
    if (info.readOnly) throw new ValidationError('Read-only and password fields cannot be filled in here.')
    if (info.type === 'button') throw new ValidationError('A button cannot be filled in here.')
    if (info.type === 'signature') throw new ValidationError('A signature field cannot be filled in here.')
    if (info.type === 'unknown') throw new ValidationError('This field type is not supported.')
    if (info.type === 'text' && typeof v !== 'string') throw new ValidationError('This field expects text.')
    if (info.type === 'checkbox' && typeof v !== 'boolean') throw new ValidationError('Tick or untick the checkbox.')
    if (info.type === 'radio') {
      if (typeof v !== 'string' || !v) throw new ValidationError('Choose one of the options.')
      if (info.options && !info.options.includes(v)) throw new ValidationError('That is not one of the choices for this field.')
    }
    if (info.type === 'dropdown' || info.type === 'option-list') {
      if (typeof v === 'boolean') throw new ValidationError('Choose one of the options.')
      const list = Array.isArray(v) ? v : [v]
      if (!info.multiple && list.length > 1) throw new ValidationError('This field takes a single choice.')
      const editable = info.type === 'dropdown' && form.getDropdown(name).isEditable()
      if (!editable && list.some(x => !info.exportValues?.includes(x))) throw new ValidationError('That is not one of the choices for this field.')
    }
  }
  for (const name of names) {
    const field = form.getField(name)
    const v = values[name]!
    try {
      if (field instanceof PDFTextField) field.setText(v as string)
      else if (field instanceof PDFCheckBox) { if (v) field.check(); else field.uncheck() }
      else if (field instanceof PDFRadioGroup) field.select(v as string)
    } catch {
      throw new ValidationError('A form field could not be filled in. Check the length and format of the value.')
    }
    // A form-wide update can also regenerate untouched widgets with missing
    // appearances, including ones the default font cannot encode.
    try {
      if (field instanceof PDFDropdown || field instanceof PDFOptionList) writeChoice(field, Array.isArray(v) ? v : [v as string])
      else if (field.needsAppearancesUpdate()) field.defaultUpdateAppearances(form.getDefaultFont())
    } catch {
      throw new ValidationError('The form font could not display these values. Try basic Latin characters or a different form reader.')
    }
  }
  return { bytes: await doc.save({ useObjectStreams: true, updateFieldAppearances: false }), filled: names }
}

export interface FlattenFormsResult { bytes: Uint8Array; flattened: number; signed: boolean }

export async function flattenForms(input: Uint8Array): Promise<FlattenFormsResult> {
  const doc = await loadPdf(input)
  const safety = inspectDoc(doc)
  if (safety.hasXfa) throw new ValidationError('This is a dynamic (XFA) form. Its fields cannot be flattened here; open it in a form reader that supports XFA.')
  const form = doc.getForm()
  const fields = form.getFields()
  if (!fields.length) throw new ValidationError('This PDF has no form fields to flatten.')
  try {
    // pdf-lib paints every widget in /Kids, regardless of its annotation
    // flags. A field may have both visible and hidden copies on the same page.
    const hidden = AnnotationFlags.Hidden | AnnotationFlags.Invisible | AnnotationFlags.NoView
    const annotations = new Set<PDFObject>()
    const drawingTargets = new Set<PDFObject>()
    for (const field of fields) {
      const kids = field.acroField.Kids()
      const widgets = field.acroField.getWidgets()
      for (let i = widgets.length - 1; i >= 0; i--) {
        // A merged field/widget has no /Kids and is itself the annotation.
        const ref = kids?.get(i) ?? field.ref
        const widget = widgets[i]!
        annotations.add(ref)
        if (widget.hasFlag(AnnotationFlags.ToggleNoView) || widget.dict.has(N('OC'))) {
          throw new ValidationError('This form has fields whose visibility can change. Flattening cannot preserve that visibility.')
        }
        if (widget.hasFlag(hidden)) field.acroField.removeWidget(i)
        else drawingTargets.add(widget.P() ?? ref)
      }
      if ((field instanceof PDFDropdown || field instanceof PDFOptionList) && field.needsAppearancesUpdate()) {
        writeChoice(field, field.getSelected())
      }
    }
    // /P is optional; pdf-lib falls back to finding the widget in /Annots.
    for (const page of doc.getPages()) {
      if (drawingTargets.has(page.ref) || page.node.Annots()?.asArray().some(a => drawingTargets.has(a))) preparePageForDrawing(page)
    }
    form.flatten()
    // Keep /Annots available for pdf-lib's page lookup until after flattening.
    // Remove detached widgets and any dangling references to flattened ones.
    for (const page of doc.getPages()) {
      const annots = page.node.Annots()
      if (!annots) continue
      for (let i = annots.size() - 1; i >= 0; i--) if (annotations.has(annots.get(i))) annots.remove(i)
    }
  } catch (error) {
    if (error instanceof ValidationError) throw error
    throw new ValidationError('The form fields could not be flattened. This can happen with unusual field appearances.')
  }
  // pdf-lib leaves an empty AcroForm behind; drop it so readers see no form.
  try {
    const acro = doc.catalog.lookupMaybe(N('AcroForm'), PDFDict)
    const kids = acro?.lookupMaybe(N('Fields'), PDFArray)
    if (acro && (!kids || kids.size() === 0)) doc.catalog.delete(N('AcroForm'))
  } catch { /* cosmetic only */ }
  return { bytes: await saveCopy(doc), flattened: fields.length, signed: safety.signed }
}

// ---------------------------------------------------------------------------
// attachments
// ---------------------------------------------------------------------------

export interface AttachmentInfo {
  name: string
  description?: string
  size: number
  mimeType: string
  from: 'library' | 'page'
}

interface FoundAttachment extends Omit<AttachmentInfo, 'size'> { bytes: Uint8Array }

const MIME_BY_EXT: Record<string, string> = {
  txt: 'text/plain', md: 'text/markdown', log: 'text/plain', csv: 'text/csv', html: 'text/html', htm: 'text/html',
  json: 'application/json', xml: 'text/xml', pdf: 'application/pdf', png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg',
  gif: 'image/gif', webp: 'image/webp', svg: 'image/svg+xml', bmp: 'image/bmp', tif: 'image/tiff', tiff: 'image/tiff',
  zip: 'application/zip', doc: 'application/msword', docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  xls: 'application/vnd.ms-excel', xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  ppt: 'application/vnd.ms-powerpoint', pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  rtf: 'application/rtf', mp3: 'audio/mpeg', mp4: 'video/mp4', wav: 'audio/wav', ico: 'image/x-icon',
}

export function mimeForName(name: string): string {
  const ext = name.toLowerCase().split('.').pop() ?? ''
  return Object.hasOwn(MIME_BY_EXT, ext) ? MIME_BY_EXT[ext]! : 'application/octet-stream'
}

// A file name from the PDF becomes a download name only: path separators and
// control characters are replaced, dot-only names fall back.
export function sanitizeAttachmentName(name: string, fallback: string): string {
  const base = name.split(/[\\/]/).pop() ?? ''
  const cleaned = base.replace(/[\u0000-\u001f\u007f<>:"|?*]/g, '_').trim().replace(/^\.+/, '').trim()
  return (cleaned && cleaned !== '.' ? cleaned : fallback).slice(0, 180)
}

function fileSpecOf(doc: PDFDocument, specObj: PDFObject | undefined): FoundAttachment | null {
  const spec = dictOf(doc.context.lookup(specObj))
  if (!spec) return null
  // A filespec usually has no /Type; anything with a different /Type is not one.
  const specType = nameText(spec.lookup(N('Type')))
  if (specType && specType !== 'Filespec') return null
  const ef = spec.lookupMaybe(N('EF'), PDFDict)
  if (!ef) return null
  const streamObj = ef.get(N('UF')) ?? ef.get(N('F'))
  const stream = doc.context.lookup(streamObj)
  if (!(stream instanceof PDFStream)) return null
  let bytes: Uint8Array
  try { bytes = stream instanceof PDFRawStream ? decodedBytes(doc, stream) : stream.getContents() } catch { return null }
  const name = strOf(spec.lookup(N('UF'))) ?? strOf(spec.lookup(N('F'))) ?? 'attachment'
  return {
    name,
    description: strOf(spec.lookup(N('Desc'))),
    mimeType: mimeForName(name),
    from: 'library',
    bytes,
  }
}

function walkNameTree(root: PDFDict | undefined, visit: (value: PDFObject | undefined) => void): void {
  const stack = root ? [root] : []
  const seen = new Set<PDFDict>()
  while (stack.length && seen.size < 10000) {
    const node = stack.pop()!
    if (seen.has(node)) continue
    seen.add(node)
    const names = node.lookupMaybe(N('Names'), PDFArray)
    if (names) for (let i = 1; i < names.size(); i += 2) visit(names.lookup(i))
    const kids = node.lookupMaybe(N('Kids'), PDFArray)
    if (kids) for (let i = kids.size() - 1; i >= 0; i--) {
      const child = kids.lookupMaybe(i, PDFDict)
      if (child) stack.push(child)
    }
  }
}

function findAttachments(doc: PDFDocument): FoundAttachment[] {
  const out: FoundAttachment[] = []
  const seenStreams = new Set<string>()
  const add = (specObj: PDFObject | undefined, from: FoundAttachment['from']) => {
    const found = fileSpecOf(doc, specObj)
    if (!found) return
    // The same embedded file can be named both by the name tree and by a
    // file-attachment annotation on a page. Keep the first sighting.
    const spec = dictOf(doc.context.lookup(specObj))
    const ef = spec?.lookupMaybe(N('EF'), PDFDict)
    const key = ef?.get(N('UF')) ?? ef?.get(N('F'))
    const dedupKey = key instanceof PDFRef ? `ref:${key.toString()}` : `${found.name}:${found.bytes.length}`
    if (seenStreams.has(dedupKey)) return
    seenStreams.add(dedupKey)
    out.push({ ...found, from })
  }
  const names = doc.catalog.lookupMaybe(N('Names'), PDFDict)
  walkNameTree(names?.lookupMaybe(N('EmbeddedFiles'), PDFDict), v => add(v, 'library'))
  const af = doc.catalog.lookupMaybe(N('AF'), PDFArray)
  if (af) for (let i = 0; i < af.size(); i++) add(af.lookup(i), 'library')
  for (const page of doc.getPages()) {
    const pageAf = page.node.lookupMaybe(N('AF'), PDFArray)
    if (pageAf) for (let i = 0; i < pageAf.size(); i++) add(pageAf.lookup(i), 'page')
    const annots = page.node.lookupMaybe(N('Annots'), PDFArray)
    if (!annots) continue
    for (let i = 0; i < annots.size(); i++) {
      const a = annots.lookupMaybe(i, PDFDict)
      if (a && nameText(a.lookup(N('Subtype'))) === 'FileAttachment') add(a.lookup(N('FS')), 'page')
    }
  }
  return out
}

export interface ExtractedFile { name: string; type: string; bytes: Uint8Array }

export async function extractAttachments(input: Uint8Array): Promise<ExtractedFile[]> {
  const found = findAttachments(await loadPdf(input))
  if (!found.length) throw new ValidationError('This PDF has no attached files to save.')
  const names = uniqueNames(found.map((f, i) => sanitizeAttachmentName(f.name, `attachment-${i + 1}`)))
  return found.map((f, i) => {
    const name = names[i]!
    const mime = mimeForName(name)
    // A browser may open the Blob instead of honouring `download`. Serve
    // attached markup as a file, never as a document under the app's origin.
    const type = ['text/html', 'text/xml', 'image/svg+xml'].includes(mime) ? 'application/octet-stream' : mime
    return { name, type, bytes: f.bytes }
  })
}

// ---------------------------------------------------------------------------
// fonts, permissions, pages
// ---------------------------------------------------------------------------

export interface FontInfo {
  baseFont?: string /* subset prefix (ABCDEF+) removed */
  subtype?: string
  embedded: boolean
  pages: number[] /* 1-based */
}

export interface PageInfo {
  index: number /* 0-based */
  width: number /* CropBox, pt */
  height: number
  rotation: number
  mediaWidth: number
  mediaHeight: number
}

export interface PermissionsInfo {
  encrypted: boolean
  revision?: number
  print: boolean
  modify: boolean
  copy: boolean
  annotations: boolean
  fillForms: boolean
  extractForAccessibility: boolean
  assemble: boolean
  highQualityPrint: boolean
}

const PERM_BITS = [
  ['print', 0x4], ['modify', 0x8], ['copy', 0x10], ['annotations', 0x20],
  ['fillForms', 0x100], ['extractForAccessibility', 0x200], ['assemble', 0x400], ['highQualityPrint', 0x800],
] as const

function permissionsOf(doc: PDFDocument): PermissionsInfo {
  const enc = dictOf(doc.context.lookup(doc.context.trailerInfo.Encrypt))
  if (!enc) {
    return { encrypted: false, print: true, modify: true, copy: true, annotations: true, fillForms: true, extractForAccessibility: true, assemble: true, highQualityPrint: true }
  }
  const p = (Math.floor(numOf(enc, 'P') ?? 0) >>> 0)
  const out: PermissionsInfo = {
    encrypted: true,
    revision: numOf(enc, 'R'),
    print: true, modify: true, copy: true, annotations: true,
    fillForms: true, extractForAccessibility: true, assemble: true, highQualityPrint: true,
  }
  for (const [k, bit] of PERM_BITS) out[k] = (p & bit) !== 0
  return out
}

function resourcesChain(doc: PDFDocument, page: PDFPage): PDFDict[] {
  const out: PDFDict[] = []
  const seen = new Set<string>()
  let node: PDFDict | undefined = page.node
  for (let depth = 0; node && depth < 50; depth++) {
    const ref = doc.context.getObjectRef(node)
    const key = ref?.toString() ?? `d${depth}`
    if (seen.has(key)) break
    seen.add(key)
    const res = node.lookupMaybe(N('Resources'), PDFDict)
    if (res) out.push(res)
    node = dictOf(doc.context.lookup(node.get(N('Parent'))))
  }
  return out
}

function fontEmbedded(doc: PDFDocument, font: PDFDict, subtype: string | undefined): boolean {
  if (subtype === 'Type3') return true // glyphs are content streams in the file
  let descriptor = font
  if (subtype === 'Type0') {
    const descendants = font.lookupMaybe(N('DescendantFonts'), PDFArray)
    const first = descendants?.size() ? dictOf(doc.context.lookup(descendants.lookup(0))) : undefined
    if (!first) return false
    descriptor = first
  }
  const desc = descriptor.lookupMaybe(N('FontDescriptor'), PDFDict)
  return !!desc && (desc.has(N('FontFile')) || desc.has(N('FontFile2')) || desc.has(N('FontFile3')))
}

function collectFonts(doc: PDFDocument): FontInfo[] {
  const byKey = new Map<string, FontInfo>()
  const visitResources = (res: PDFDict, pageNo: number, formsSeen: Set<string>, depth: number) => {
    if (depth > 8) return
    const fonts = res.lookupMaybe(N('Font'), PDFDict)
    if (fonts) {
      for (const [, v] of fonts.entries()) {
        const fd = dictOf(doc.context.lookup(v))
        if (!fd) continue
        const subtype = nameText(fd.lookup(N('Subtype')))
        const rawBase = nameText(fd.lookup(N('BaseFont')))
        const baseFont = rawBase?.replace(/^[A-Z]{6}\+/, '')
        const embedded = fontEmbedded(doc, fd, subtype)
        const key = `${baseFont ?? ''}|${subtype ?? ''}|${embedded}`
        let info = byKey.get(key)
        if (!info) { info = { baseFont, subtype, embedded, pages: [] }; byKey.set(key, info) }
        if (info.pages[info.pages.length - 1] !== pageNo) info.pages.push(pageNo)
      }
    }
    const xobjects = res.lookupMaybe(N('XObject'), PDFDict)
    if (xobjects) {
      for (const [k, v] of xobjects.entries()) {
        const obj = doc.context.lookup(v)
        const d = dictOf(obj)
        if (!d || nameText(d.lookup(N('Subtype'))) !== 'Form') continue
        const refKey = v instanceof PDFRef ? v.toString() : k.decodeText()
        if (formsSeen.has(refKey)) continue
        formsSeen.add(refKey)
        const inner = d.lookupMaybe(N('Resources'), PDFDict)
        if (inner) visitResources(inner, pageNo, formsSeen, depth + 1)
      }
    }
  }
  doc.getPages().forEach((page, i) => {
    const formsSeen = new Set<string>()
    for (const res of resourcesChain(doc, page)) visitResources(res, i + 1, formsSeen, 0)
  })
  return [...byKey.values()]
}

function pdfVersionOf(doc: PDFDocument, input: Uint8Array): string | undefined {
  const catalogVersion = nameText(doc.catalog?.lookup(N('Version')))
  if (catalogVersion) return catalogVersion
  const head = new TextDecoder('latin1').decode(input.subarray(0, Math.min(input.length, 1024)))
  return /%PDF-(\d+\.\d+)/.exec(head)?.[1]
}

export type DocumentReport = {
  pdfVersion?: string
  pages: PageInfo[]
  fonts: FontInfo[]
  permissions: PermissionsInfo
  forms: FormFieldInfo[]
  attachments: AttachmentInfo[]
  metadata: MetadataInfo
} & (
  | { encrypted: true; pageCount: number | null; safety: null }
  | { encrypted: false; pageCount: number; safety: SafetyReport }
)

function pageInfo(doc: PDFDocument): PageInfo[] {
  return doc.getPages().map((p, index) => {
    const media = p.getMediaBox()
    const { width, height } = effectiveBox(p.getCropBox(), media)
    const unit = userUnit(p)
    const round = (n: number) => Math.round(n * unit * 100) / 100
    return { index, width: round(width), height: round(height), rotation: ((p.getRotation().angle % 360) + 360) % 360, mediaWidth: round(media.width), mediaHeight: round(media.height) }
  })
}

// Only the inspector reads a protected file structurally. Even the page tree
// may be inside encrypted object streams, while the permissions remain public.
export async function inspectDocument(input: Uint8Array): Promise<DocumentReport> {
  let doc: PDFDocument
  try {
    doc = await PDFDocument.load(input, { ignoreEncryption: true, updateMetadata: false })
  } catch { throw new CorruptPdfError('unreadable') }
  const common = { pdfVersion: pdfVersionOf(doc, input), permissions: permissionsOf(doc) }
  if (doc.isEncrypted) {
    let pages: PageInfo[] = [], fonts: FontInfo[] = []
    let pageCount: number | null = null
    try {
      const count = numOf(doc.catalog.Pages(), 'Count')
      if (count !== undefined && Number.isSafeInteger(count) && count >= 0) pageCount = count
      const available = pageInfo(doc)
      if (available.length && (pageCount === null || available.length === pageCount)) {
        pages = available
        pageCount = pages.length
        fonts = collectFonts(doc)
      }
    } catch { /* the page tree or its resources are locked */ }
    return {
      ...common, encrypted: true, pageCount, pages, fonts, safety: null,
      forms: [], attachments: [], metadata: { hasXmp: false, xmp: {} },
    }
  }
  const pages = pageInfo(doc)
  const found = findAttachments(doc)
  return {
    ...common, encrypted: false,
    pageCount: pages.length,
    pages,
    fonts: collectFonts(doc),
    forms: formFieldsOf(doc),
    attachments: found.map(f => ({ name: f.name, description: f.description, size: f.bytes.length, mimeType: f.mimeType, from: f.from })),
    metadata: readMetadataFrom(doc),
    safety: inspectDoc(doc),
  }
}

// ---------------------------------------------------------------------------
// embedded images (original bytes where the format allows, otherwise PNG)
// ---------------------------------------------------------------------------

type ColourSpace =
  | { kind: 'gray' | 'rgb' | 'cmyk'; comps: number }
  | { kind: 'indexed'; comps: number; baseComps: 1 | 3; lookup: Uint8Array; highVal: number }
  | null

function baseCompsOf(doc: PDFDocument, obj: PDFObject | undefined): 1 | 3 | null {
  const v = doc.context.lookup(obj)
  if (v === N('DeviceGray')) return 1
  if (v === N('DeviceRGB')) return 3
  if (v instanceof PDFArray && v.lookup(0) === N('ICCBased')) {
    const s = v.lookup(1)
    const n = s instanceof PDFRawStream ? numOf(s.dict, 'N') : undefined
    return n === 1 ? 1 : n === 3 ? 3 : null
  }
  if (v === N('CalGray')) return 1
  if (v === N('CalRGB')) return 3
  return null
}

function colourSpaceOf(doc: PDFDocument, d: PDFDict): ColourSpace {
  const cs = doc.context.lookup(d.get(N('ColorSpace')))
  if (cs === N('DeviceGray') || cs === N('CalGray')) return { kind: 'gray', comps: 1 }
  if (cs === N('DeviceRGB') || cs === N('CalRGB')) return { kind: 'rgb', comps: 3 }
  if (cs === N('DeviceCMYK')) return { kind: 'cmyk', comps: 4 }
  if (cs instanceof PDFArray) {
    const head = nameText(cs.lookup(0))
    if (head === 'ICCBased') {
      const s = cs.lookup(1)
      const n = s instanceof PDFRawStream ? numOf(s.dict, 'N') : undefined
      return n === 1 ? { kind: 'gray', comps: 1 } : n === 3 ? { kind: 'rgb', comps: 3 } : n === 4 ? { kind: 'cmyk', comps: 4 } : null
    }
    if (head === 'Indexed' || head === 'I') {
      const baseComps = baseCompsOf(doc, cs.lookup(1))
      const highVal = numOfArray(cs, 2)
      const lookupObj = cs.lookup(3)
      let lookup: Uint8Array | undefined
      if (lookupObj instanceof PDFString) lookup = lookupObj.asBytes()
      else if (lookupObj instanceof PDFHexString) lookup = lookupObj.asBytes()
      else {
        const looked = doc.context.lookup(lookupObj)
        if (looked instanceof PDFRawStream) { try { lookup = decodedBytes(doc, looked) } catch { lookup = undefined } }
      }
      if (baseComps && highVal !== undefined && lookup && lookup.length >= (highVal + 1) * baseComps) {
        return { kind: 'indexed', comps: 1, baseComps, lookup, highVal }
      }
      return null
    }
  }
  return null
}

function numOfArray(a: PDFArray, i: number): number | undefined {
  const v = a.lookup(i)
  return v instanceof PDFNumber ? v.asNumber() : undefined
}

function decodeArrayOf(doc: PDFDocument, d: PDFDict, comps: number): number[] | undefined {
  const arr = doc.context.lookup(d.get(N('Decode')))
  if (!(arr instanceof PDFArray) || arr.size() < comps * 2) return undefined
  const out: number[] = []
  for (let i = 0; i < comps * 2; i++) { const n = numOfArray(arr, i); if (n === undefined) return undefined; out.push(n) }
  return out
}

// Samples -> 8-bit bytes per component, with the /Decode mapping applied.
// For indexed images comps is 1 and the caller expands through the palette.
function samplesToBytes(data: Uint8Array, w: number, h: number, comps: number, bpc: number, decode: number[] | undefined, indexedHigh?: number): Uint8Array | null {
  if (![1, 2, 4, 8, 16].includes(bpc)) return null
  const rowBytes = Math.ceil((w * comps * bpc) / 8)
  if (data.length < rowBytes * h) return null
  const total = w * h * comps
  const out = new Uint8Array(total)
  const maxSym = (1 << bpc) - 1
  const read = (bit: number): number => {
    const byte = data[Math.floor(bit / 8)]!
    if (bpc === 8) return byte
    if (bpc === 16) return byte * 256 + data[Math.floor(bit / 8) + 1]!
    const shift = 8 - bpc - (bit % 8)
    return (byte >> shift) & maxSym
  }
  for (let i = 0; i < total; i++) {
    // Rows are byte-aligned, so sub-byte samples restart at each row.
    const pixel = Math.floor(i / comps)
    const bit = Math.floor(pixel / w) * rowBytes * 8 + (pixel % w) * comps * bpc + (i % comps) * bpc
    const sym = read(bit)
    const c = i % comps
    let lo = 0, hi = 1
    if (decode) { lo = decode[c * 2]!; hi = decode[c * 2 + 1]! }
    else if (indexedHigh !== undefined) { lo = 0; hi = indexedHigh }
    if (indexedHigh !== undefined) {
      // Without an explicit /Decode the sample itself is the palette index;
      // with one, it maps linearly onto the index range.
      out[i] = decode
        ? Math.max(0, Math.min(indexedHigh, Math.round(lo + (sym / maxSym) * (hi - lo))))
        : Math.max(0, Math.min(indexedHigh, sym))
    } else {
      const f = lo + (sym / maxSym) * (hi - lo)
      out[i] = Math.max(0, Math.min(255, Math.round(f * 255)))
    }
  }
  return out
}

// PNG colour types: 0 gray, 2 RGB, 6 RGBA; always 8-bit, filter None rows.
const CRC_TABLE = (() => {
  const t = new Uint32Array(256)
  for (let n = 0; n < 256; n++) {
    let c = n
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
    t[n] = c >>> 0
  }
  return t
})()

function crc32(bytes: Uint8Array): number {
  let c = 0xffffffff
  for (const b of bytes) c = CRC_TABLE[(c ^ b) & 0xff]! ^ (c >>> 8)
  return (c ^ 0xffffffff) >>> 0
}

function pngChunk(type: string, data: Uint8Array): Uint8Array {
  const out = new Uint8Array(data.length + 12)
  const view = new DataView(out.buffer)
  view.setUint32(0, data.length)
  out.set(new TextEncoder().encode(type), 4)
  out.set(data, 8)
  view.setUint32(8 + data.length, crc32(out.subarray(4, 8 + data.length)))
  return out
}

export function encodePng(pixels: Uint8Array, width: number, height: number, colorType: 0 | 2 | 6): Uint8Array {
  const channels = colorType === 6 ? 4 : colorType === 2 ? 3 : 1
  const rowBytes = width * channels
  const raw = new Uint8Array((rowBytes + 1) * height)
  for (let y = 0; y < height; y++) {
    raw[y * (rowBytes + 1)] = 0
    raw.set(pixels.subarray(y * rowBytes, (y + 1) * rowBytes), y * (rowBytes + 1) + 1)
  }
  const ihdr = new Uint8Array(13)
  const view = new DataView(ihdr.buffer)
  view.setUint32(0, width)
  view.setUint32(4, height)
  ihdr[8] = 8
  ihdr[9] = colorType
  const parts = [
    Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    pngChunk('IHDR', ihdr),
    pngChunk('IDAT', zlibSync(raw, { level: 6 })),
    pngChunk('IEND', new Uint8Array(0)),
  ]
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0))
  let at = 0
  for (const p of parts) { out.set(p, at); at += p.length }
  return out
}

interface FoundImage { stream: PDFRawStream }

function imagesInPageOrder(doc: PDFDocument): FoundImage[] {
  const out: FoundImage[] = []
  const seen = new Set<string>()
  const visitResources = (res: PDFDict, formsSeen: Set<string>, depth: number): void => {
    if (depth > 8) return
    const consider = (obj: PDFObject | undefined, refKey: string | undefined) => {
      const d = dictOf(doc.context.lookup(obj))
      if (!d || !(doc.context.lookup(obj) instanceof PDFRawStream)) return
      const subtype = nameText(d.lookup(N('Subtype')))
      if (subtype === 'Image') {
        const key = refKey ?? `anon:${out.length}`
        if (!seen.has(key)) { seen.add(key); out.push({ stream: doc.context.lookup(obj) as PDFRawStream }) }
      } else if (subtype === 'Form') {
        const key = refKey ?? 'anonform'
        if (formsSeen.has(key)) return
        formsSeen.add(key)
        const inner = d.lookupMaybe(N('Resources'), PDFDict)
        if (inner) visitResources(inner, formsSeen, depth + 1)
      }
    }
    const xobjects = res.lookupMaybe(N('XObject'), PDFDict)
    if (xobjects) for (const [k, v] of xobjects.entries()) consider(v, v instanceof PDFRef ? v.toString() : k.decodeText())
    const patterns = res.lookupMaybe(N('Pattern'), PDFDict)
    if (patterns) {
      for (const [, v] of patterns.entries()) {
        const d = dictOf(doc.context.lookup(v))
        const inner = d?.lookupMaybe(N('Resources'), PDFDict)
        if (inner) visitResources(inner, formsSeen, depth + 1)
      }
    }
  }
  for (const page of doc.getPages()) {
    const formsSeen = new Set<string>()
    for (const res of resourcesChain(doc, page)) visitResources(res, formsSeen, 0)
  }
  return out
}

const DECODABLE_FILTERS = new Set(['FlateDecode', 'Fl', 'LZWDecode', 'LZW', 'ASCII85Decode', 'A85', 'ASCIIHexDecode', 'AHx', 'RunLengthDecode', 'RL'])

function maskAlpha(doc: PDFDocument, stream: PDFRawStream, w: number, h: number): Uint8Array | null {
  const d = stream.dict
  const filters = filtersOf(doc, d)
  if (!filters?.every(f => DECODABLE_FILTERS.has(f))) return null
  const cs = colourSpaceOf(doc, d)
  if (cs?.kind !== 'gray') return null
  const bpc = numOf(d, 'BitsPerComponent') ?? 1
  let data: Uint8Array
  try { data = decodedBytes(doc, stream) } catch { return null }
  return samplesToBytes(data, w, h, 1, bpc, decodeArrayOf(doc, d, 1))
}

export interface ExtractImagesResult {
  files: ExtractedFile[]
  skipped: number /* formats this tool cannot save, e.g. CCITT or JBIG2 */
  masked: number /* saved, but a transparency mask was not applied */
  cmyk: number /* JPEGs saved with their original bytes; some viewers show CMYK JPEG colours swapped */
}

export async function extractImages(input: Uint8Array): Promise<ExtractImagesResult> {
  const doc = await loadPdf(input)
  const staged: { bytes: Uint8Array; ext: string; type: string }[] = []
  let skipped = 0, masked = 0, cmyk = 0
  for (const { stream } of imagesInPageOrder(doc)) {
    const d = stream.dict
    const filters = filtersOf(doc, d)
    if (!filters) { skipped++; continue }
    const hasMask = d.has(N('SMask')) || d.has(N('Mask')) || d.has(N('ColorKeyMask'))
    const cs = colourSpaceOf(doc, d)
    if (filters.length === 1 && filters[0] === 'DCTDecode') {
      staged.push({ bytes: stream.contents.slice(), ext: '.jpg', type: 'image/jpeg' })
      if (cs?.kind === 'cmyk') cmyk++
      if (hasMask) masked++
      continue
    }
    if (filters.length === 1 && filters[0] === 'JPXDecode') {
      staged.push({ bytes: stream.contents.slice(), ext: '.jp2', type: 'image/jp2' })
      if (hasMask) masked++
      continue
    }
    if (!filters.every(f => DECODABLE_FILTERS.has(f))) { skipped++; continue }
    const w = numOf(d, 'Width'), h = numOf(d, 'Height')
    const bpc = numOf(d, 'BitsPerComponent')
    if (!w || !h || !bpc || w * h > STATS_MAX_PIXELS) { skipped++; continue }
    let data: Uint8Array
    try { data = decodedBytes(doc, stream) } catch { skipped++; continue }
    const isMask = d.lookup(N('ImageMask')) === PDFBool.True
    if (isMask) {
      if (bpc !== 1) { skipped++; continue }
      const decode = decodeArrayOf(doc, d, 1)
      const flags = samplesToBytes(data, w, h, 1, bpc, decode)
      if (!flags) { skipped++; continue }
      // A painted sample gives decode value 1 (black on white paper), an
      // unpainted one 0, whatever the /Decode direction is.
      const gray = new Uint8Array(flags.length)
      for (let i = 0; i < flags.length; i++) gray[i] = 255 - flags[i]!
      staged.push({ bytes: encodePng(gray, w, h, 0), ext: '.png', type: 'image/png' })
      continue
    }
    if (!cs) { skipped++; continue }
    if (cs.kind === 'indexed') {
      const idx = samplesToBytes(data, w, h, 1, bpc, decodeArrayOf(doc, d, 1), cs.highVal)
      if (!idx) { skipped++; continue }
      const px = w * h
      const rgb = new Uint8Array(px * cs.baseComps)
      for (let i = 0; i < px; i++) {
        const base = idx[i]! * cs.baseComps
        for (let c = 0; c < cs.baseComps; c++) rgb[i * cs.baseComps + c] = cs.lookup[base + c] ?? 0
      }
      staged.push({ bytes: encodePng(rgb, w, h, cs.baseComps === 3 ? 2 : 0), ext: '.png', type: 'image/png' })
      if (hasMask) masked++
      continue
    }
    const bytes8 = samplesToBytes(data, w, h, cs.comps, bpc, decodeArrayOf(doc, d, cs.comps))
    if (!bytes8) { skipped++; continue }
    let pixels: Uint8Array
    let colorType: 0 | 2 | 6
    if (cs.kind === 'gray') { pixels = bytes8; colorType = 0 }
    else if (cs.kind === 'rgb') { pixels = bytes8; colorType = 2 }
    else {
      const px = w * h
      pixels = new Uint8Array(px * 3)
      for (let i = 0; i < px; i++) {
        const c = bytes8[i * 4]! / 255, m = bytes8[i * 4 + 1]! / 255, y = bytes8[i * 4 + 2]! / 255, k = bytes8[i * 4 + 3]! / 255
        pixels[i * 3] = Math.round((1 - c) * (1 - k) * 255)
        pixels[i * 3 + 1] = Math.round((1 - m) * (1 - k) * 255)
        pixels[i * 3 + 2] = Math.round((1 - y) * (1 - k) * 255)
      }
      colorType = 2
    }
    // A soft mask becomes the alpha channel when it can be decoded.
    let alpha: Uint8Array | null = null
    if (d.has(N('SMask'))) {
      const sm = doc.context.lookup(d.get(N('SMask')))
      if (sm instanceof PDFRawStream) alpha = maskAlpha(doc, sm, w, h)
    }
    const appliedAlpha = !!alpha
    if (alpha) {
      const ch = colorType === 2 ? 3 : 1
      const rgba = new Uint8Array(w * h * 4)
      for (let i = 0; i < w * h; i++) {
        for (let c = 0; c < ch; c++) rgba[i * 4 + c] = pixels[i * ch + c]!
        if (ch === 1) rgba[i * 4 + 1] = rgba[i * 4 + 2] = pixels[i]!
        rgba[i * 4 + 3] = alpha[i]!
      }
      pixels = rgba
      colorType = 6
    }
    if (hasMask && !appliedAlpha) masked++
    staged.push({ bytes: encodePng(pixels, w, h, colorType), ext: '.png', type: 'image/png' })
  }
  const pad = String(staged.length).length
  const width = Math.max(2, pad)
  return {
    files: staged.map((f, i) => ({ name: `image-${String(i + 1).padStart(width, '0')}${f.ext}`, type: f.type, bytes: f.bytes })),
    skipped, masked, cmyk,
  }
}
