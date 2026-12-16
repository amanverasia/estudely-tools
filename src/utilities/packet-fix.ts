import { h } from '../dom'
import { translate } from '../i18n/translate'
import { ValidationError } from '../lib/errors'
import { leafName, outName } from '../lib/names'
import { parsePageList } from '../lib/pages'
import { numberField, radioField, textField } from '../ui/fields'
import { read } from './files-data'
import { extension, labelMatches, mimeType, type Measurement, type PacketFormat, type PictureFormat, type Rule } from './packet-rules'
import { bitmap, contain, context, cover, draw, encode, hint, type Size, targetJpegBytes } from './pixels'
import { checkedLimits } from './portal-limits'
import type { Run } from './types'

// Content edits start from the original. A label-only correction always
// retains the exact bytes of the file being reviewed.
export type Fix =
  | { kind: 'label'; format: PacketFormat }
  | { kind: 'image'; format: PictureFormat; crop: boolean; page?: number; consent: boolean }
  | { kind: 'PDF'; pages?: number[]; consent: boolean }

// Keep the user's editing choices with the slot, not the short-lived results
// DOM. A signature confirmation is only for the particular change being made.
export interface FixChoices { pages?: string; page?: string; crop?: boolean }

export function fixActions(rule: Rule, source: Measurement, current: Measurement, choices: FixChoices, submit: (fix: Fix) => void) {
  const el = h('div', { class: 'packet-actions' })
  if (source.problem) {
    el.append(hint('Assign a readable replacement and run the checks again.'))
    return el
  }
  const same = rule.formats.find(f => f === current.format)
  if (same && !labelMatches(current)) {
    el.append(h('div', { class: 'packet-buttons' },
      h('button', { type: 'button', click: () => submit({ kind: 'label', format: same }) }, 'Correct file label and recheck')),
    hint('Changes only the name and declared type of a copy.'))
  }
  const consent = h('input', { type: 'checkbox', required: true })
  if (source.signed) el.append(h('label', { class: 'choice' }, consent, 'I understand that changing this signed PDF invalidates its signature.'))
  const images = rule.formats.filter(f => f !== 'PDF')
  if (images.length) {
    const page = source.pages && numberField('PDF page to use as an image', { value: 1, min: 1, max: source.pages.length,
      hint: `Choose one of ${source.pages.length} pages. The picture will not include the other pages or interactive features.` })
    if (page) {
      page.input.required = true
      page.input.value = choices.page ?? '1'
      page.input.addEventListener('input', () => { choices.page = page.input.value })
      el.append(page.el)
    }
    const fit = radioField('Image framing', [['fit', 'Fit on white'], ['crop', 'Centre crop']], choices.crop ? 'crop' : 'fit')
    fit.onChange(() => { choices.crop = fit.get() === 'crop' })
    const actions = images.map(format => h('button', { type: 'button', click: () => {
      if ((source.signed && !consent.reportValidity()) || (page && !page.input.reportValidity())) return
      submit({ kind: 'image', format, crop: fit.get() === 'crop', page: page?.get(), consent: consent.checked })
    } }, `Make ${format} and recheck`))
    el.append(fit.el, hint('Uses the original and the requested dimensions. Cropping trims edges. JPEG tries the byte limit. Other formats use fixed quality. No padding is added to increase file size.'),
      h('div', { class: 'packet-buttons' }, ...actions))
  }
  if (rule.formats.includes('PDF')) {
    const pages = source.pages && textField('Pages to keep', { value: choices.pages ?? 'all', hint: `Original: ${source.pages.length} pages. Enter all or a list like 1, 3-5. Other pages are omitted from the copy.` })
    if (pages) {
      pages.input.addEventListener('input', () => {
        choices.pages = pages.get()
        pages.input.setCustomValidity('')
      })
      el.append(pages.el)
    }
    el.append(hint('Fits pages to the requested paper size and tries to reduce oversized PDFs. If only one side is set, the first kept page determines the proportions. Review the copy: fields, links and bookmarks can be lost; compression can lower quality and miss the limit.'))
    const apply = h('button', { type: 'button' }, 'Make PDF and recheck')
    apply.addEventListener('click', () => {
      if (source.signed && !consent.reportValidity()) return
      let indices: number[] | undefined
      if (pages && pages.get().trim().toLowerCase() !== 'all') {
        try { indices = parsePageList(pages.get(), source.pages!.length) }
        catch {
          pages.input.setCustomValidity(translate('Choose pages in the original PDF, or enter all.'))
          pages.input.reportValidity()
          return
        }
      }
      submit({ kind: 'PDF', pages: indices, consent: consent.checked })
    })
    el.append(h('div', { class: 'packet-buttons' }, apply))
  }
  return el
}

function target(src: Size, width?: number, height?: number) {
  return {
    width: width ?? (height ? src.width * height / src.height : src.width),
    height: height ?? (width ? src.height * width / src.width : src.height),
  }
}

async function fixImage(ctx: Run, blob: Blob, rule: Rule, fix: Extract<Fix, { kind: 'image' }>) {
  if (fix.page !== undefined) {
    const { openPdf, renderPageToBlob } = await import('../lib/render')
    const doc = await openPdf(new Uint8Array(await read(blob, ctx.signal)), undefined, ctx.signal)
    try {
      blob = await renderPageToBlob(doc, fix.page - 1, { dpi: 150, format: 'image/png' }, ctx.signal)
      ctx.note(`Only PDF page ${fix.page} was converted to an image.`)
    } finally { await doc.loadingTask.destroy() }
  }
  const image = await bitmap(blob, ctx.signal)
  let canvas: HTMLCanvasElement | undefined
  try {
    const dest = target(image, rule.width, rule.height)
    const area = fix.crop ? cover(image, dest.width / dest.height) : undefined
    if (area) canvas = draw(image, area, dest, true).canvas
    else {
      const g = context(dest.width, dest.height, true)
      canvas = g.canvas
      const box = contain(image, canvas)
      g.drawImage(image, box.x, box.y, box.width, box.height)
    }
    if (fix.format === 'JPEG') {
      const { min, max } = checkedLimits(rule)
      if (max !== undefined) return await targetJpegBytes(canvas, max, ctx.signal, min)
      if (min) return await encode(canvas, 'jpeg', 1)
    }
    return await encode(canvas, fix.format === 'WebP' ? 'webp' : fix.format === 'PNG' ? 'png' : 'jpeg', 0.96)
  } finally {
    image.close()
    if (canvas) canvas.width = 0
  }
}

async function fixPdf(ctx: Run, blob: Blob, source: Measurement, rule: Rule, fix: Extract<Fix, { kind: 'PDF' }>) {
  const { ops, signal } = ctx
  let data: Uint8Array
  if (source.pages) {
    data = new Uint8Array(await read(blob, signal))
    if (fix.pages) data = await ops.run('selectPages', [data, fix.pages], signal)
  } else {
    const { normalizeImage } = await import('../lib/image')
    const image = await normalizeImage(blob, { onMirrorLost: () => ctx.note('This image may be mirrored. Review the PDF.') })
    data = await ops.run('imagesToPdf', [[image], { pageSize: 'fit', margin: 0 }], signal)
  }
  if (rule.pageWidth || rule.pageHeight) {
    const src = source.pages?.[fix.pages?.[0] ?? 0] ?? source.pixels!
    const { width, height } = target(src, rule.pageWidth, rule.pageHeight)
    data = await ops.run('resizePages', [data, { width: width * 72 / 25.4, height: height * 72 / 25.4, mode: 'fit' }], signal)
  }
  const { max } = checkedLimits(rule)
  if (max !== undefined && data.length > max) {
    const { default: compress } = await import('../tools/defs/compress')
    const [result] = await compress.run({
      ops, signal, files: [{ id: 'packet', name: 'document.pdf', type: 'application/pdf', size: data.length, bytes: data }],
      warn: ctx.note, progress: (n, total, msg) => ctx.progress(msg ?? 'Compressing PDF…', n, total),
    }, { quality: 0.7, maxDpi: 150, target: max })
    return result!.bytes
  }
  return data
}

export async function correct(ctx: Run, file: File, source: Measurement, rule: Rule, fix: Fix, slotId: number) {
  const format = fix.kind === 'PDF' ? 'PDF' : fix.format
  if (source.problem || !rule.formats.includes(format)) throw new ValidationError('Review the file and allowed formats.')
  if (source.signed && fix.kind !== 'label' && !fix.consent) throw new ValidationError('Confirm the signed PDF warning first.')
  const blob = file.slice(0, file.size, mimeType(source.format))
  const contents = fix.kind === 'label' ? blob : fix.kind === 'image' ? await fixImage(ctx, blob, rule, fix)
    : await fixPdf(ctx, blob, source, rule, fix)
  ctx.signal.throwIfAborted()
  const name = outName(leafName(file.name), `corrected-${slotId}`, extension(format))
  return new File([contents as BlobPart], name, { type: mimeType(format) })
}
