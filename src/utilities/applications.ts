import { h } from '../dom'
import { examPresets } from './application-presets'
import type { InputFile } from '../job/task'
import { ValidationError } from '../lib/errors'
import { isImage, isPdf, isSupported } from '../lib/file-kind'
import { displayName } from '../lib/names'
import type { OutSpec } from '../tools/types'
import { radioField } from '../ui/fields'
import { sizeControls } from '../ui/size-request'
import { cropFrame } from './crop'
import { checklist, type Entry } from './packet-checklist'
import { assess, extension, measure, mimeType, type PictureFormat, type Rule } from './packet-rules'
import { bitmap, contain, context, cover, draw, encode, hint, livePreview, num,
  pixels, row, targetJpegBytes } from './pixels'
import { sizeFields } from './portal-fields'
import { checkedLimits, effectiveLimits, portalHint, portalReport, sizeVerdict } from './portal-limits'
import { type KitFields, requirementsPreview } from './requirements-preview'
import { signatureCleanup } from './signature'
import { type Editor, type Operation, type Run, type Setup, textOutput } from './types'

function checkbox(label: string, checked = false) {
  const input = h('input', { type: 'checkbox', checked })
  return { input, el: h('label', { class: 'choice' }, input, label) }
}

function photoSettings(editor: Editor, signature: boolean) {
  const name = signature ? 'Signature' : 'Photo'
  const width = num(`${name} width (px)`, signature ? 300 : 413)
  const height = num(`${name} height (px)`, signature ? 100 : 531)
  const size = sizeFields({ minKB: signature ? 10 : 20, maxKB: signature ? 20 : 50 }, 'picture')
  const format = editor.id === 'exam-pack' ? radioField<PictureFormat>(`${name} format`, [
    ['JPEG', 'JPEG'], ['PNG', 'PNG'], ['WebP', 'WebP'],
  ], 'JPEG') : undefined
  const chosen = () => format?.get() ?? 'JPEG'
  const frame = signature ? undefined : cropFrame(editor.signal, () => ({ width: width.get(), height: height.get() }))
  const cleanup = signature ? signatureCleanup(editor.signal) : undefined
  const legend = h('legend', {}, `${name} · JPEG`)
  const group = h('fieldset', { class: 'field application-step' }, legend,
    format?.el, row(width, height), size.el, frame?.el ?? cleanup!.el)
  if (format) group.addEventListener('input', () => { legend.textContent = `${name} · ${chosen()}` })
  editor.options.append(group)
  const fields: KitFields = {
    group, minKB: size.minKB, maxKB: size.maxKB, getSizeMode: size.getSizeMode, setSizeMode: size.setSizeMode,
    picture: format && { format, width: width.input, height: height.input },
  }
  if (!format) size.el.after(sizeControls(fields.minKB, fields.maxKB, editor.sizeRequest, fields).el)
  function rule(): Rule {
    return { role: name, required: true, formats: [chosen()], width: width.get(), height: height.get(),
      ...size.read() }
  }
  async function prepare(src: ImageBitmap, signal: AbortSignal) {
    const settings = size.read()
    const { min, max } = checkedLimits(settings)
    const output = chosen()
    const c = frame ? frame.draw(src, true).canvas : cleanup!.draw(src, width.get(), height.get())
    try {
      const blob = output === 'JPEG' ? await targetJpegBytes(c, max!, signal, min) : await encode(c, output === 'PNG' ? 'png' : 'webp')
      signal.throwIfAborted()
      return { blob, output, caption: `${c.width} × ${c.height} px · ${portalReport(blob.size, settings)}` }
    } finally { c.width = 0 }
  }
  const show = livePreview({ ...editor, options: group }, prepare, frame)
  let previous: File | undefined
  return {
    fields, rule,
    preview(files: File[]) {
      if (previous === files[0]) return
      previous = files[0]
      cleanup?.preview(previous)
      show(files)
    },
    async run(file: File, ctx: Run): Promise<OutSpec> {
      const src = await bitmap(file, ctx.signal)
      try {
        const { blob, output, caption } = await prepare(src, ctx.signal)
        ctx.note(`${name}: ${caption}`)
        return { name: `${name.toLowerCase()}.${extension(output)}`, bytes: blob, type: mimeType(output) }
      } finally { src.close() }
    },
  }
}

function singlePhoto(editor: Editor): Operation {
  const tool = photoSettings(editor, editor.id === 'signature')
  editor.options.append(hint(portalHint))
  return { selection: tool.preview, async run(ctx) {
    const rule = tool.rule()
    const output = await tool.run(ctx.files[0]!, ctx)
    const file = new File([output.bytes as BlobPart], output.name, { type: output.type })
    const entry: Entry = assess(rule, await measure(file, ctx))
    if (entry.verdict === 'Fail') {
      const below = entry.checks.some(c => c.label === 'Minimum size' && c.verdict === 'Fail')
      const field = below ? tool.fields.minKB : tool.fields.maxKB
      entry.actions = h('div', { class: 'packet-buttons' },
        h('button', { type: 'button', click: () => field.focus() }, 'Review size settings'),
        hint('Check the limits or select a different image. Run again to retry from the original.'))
    }
    checklist(ctx, [entry])
    return [{ ...output, bytes: file }]
  } }
}

async function certificates(ctx: Run, files: File[], target: number, straighten: boolean, acceptSigned: boolean) {
  const { runPipeline } = await import('../job/pipeline')
  const inputs: InputFile[] = []
  for (const [i, file] of files.entries()) {
    ctx.signal.throwIfAborted()
    ctx.progress(`Reading certificate ${i + 1} of ${files.length}…`)
    const bytes = new Uint8Array(await file.arrayBuffer())
    const f: InputFile = { id: `cert-${i}`, type: file.type, name: file.name, size: file.size, bytes }
    if (isPdf(file) || String.fromCharCode(...bytes.subarray(0, 5)) === '%PDF-') {
      const report = await ctx.ops.run('readPdf', [f.bytes], ctx.signal, { lend: true })
      f.type = 'application/pdf'; f.bytes = report.bytes; f.pageCount = report.pageCount; f.safety = report.safety
      if (f.safety.signed && !acceptSigned)
        throw new ValidationError('A certificate is signed. Remove it or confirm that changing it will invalidate the signature.')
      if (f.safety.signed) ctx.note('A certificate is signed. Changing its contents invalidates its signature. Keep the signed original.')
    }
    inputs.push(f)
  }
  const [out] = await runPipeline({
    files: inputs, signal: ctx.signal, ops: ctx.ops, warn: ctx.note,
    progress: (n, total, label) => ctx.progress(label ?? 'Preparing certificates…', n, total),
  }, {
    sources: { flatten: false, scan: straighten ? { look: 'colour', cleanup: 'auto', perspective: 'auto', pageSize: 'a4', shadowRemoval: 35 } : undefined },
    steps: [
      ...(straighten && inputs.some(f => f.type === 'application/pdf')
        ? [{ kind: 'deskew', options: { pages: 'all', reach: 'skewed', look: 'asis' } } as const] : []),
      { kind: 'compress', options: { quality: 0.7, maxDpi: 150, target } },
    ],
  }, 'submission')
  return { ...out!, name: 'certificates.pdf' }
}

// One cache per kit part, owned by this editor only. Results are invalidated by
// an edit anywhere in that part (including crop gestures and cleanup controls),
// or a change of source identity/order. Never carry a signed approval to a new PDF.
function kitPart(editor: Editor, fields: KitFields, rule: () => Rule, preview: (files: File[]) => void,
  make: (ctx: Run, files: File[]) => Promise<OutSpec>) {
  const label = rule().role.toLowerCase()
  let sources: File[] = []
  let replacement: File[] | undefined
  let saved: { file: File; notes: string[] } | undefined
  const picker = h('input', { type: 'file', accept: fields.picture ? 'image/*' : 'image/*,.pdf,application/pdf', multiple: !fields.picture })
  const restore = h('button', { type: 'button', hidden: true }, 'Use original selection')
  const status = h('p', { 'aria-live': 'polite' })
  const recheck = h('div', { class: 'packet-actions', hidden: true },
    hint('Adjust this part or choose a new source for it below. The original selection stays in the file list. Rechecking reuses unchanged outputs.'),
    h('label', { class: 'field' }, `Replacement ${label}`, picker), status,
    h('div', { class: 'packet-buttons' }, restore, h('button', { type: 'submit' }, 'Recheck kit')))
  fields.group.append(recheck)
  fields.group.addEventListener('input', () => { saved = undefined })
  function replace(files?: File[]) {
    replacement = files
    saved = undefined
    restore.hidden = !files
    status.replaceChildren()
    if (files) status.append('Using instead: ', h('bdi', {}, files.map(f => displayName(f.name)).join(', ')))
    preview(files ?? sources)
  }
  // The file input's change handler supplies the replacement to livePreview.
  // Don't paint another preview of the old source while choosing it.
  picker.addEventListener('input', event => event.stopPropagation())
  picker.addEventListener('change', () => {
    const files = Array.from(picker.files ?? [])
    picker.value = ''
    if (!files.length) return
    if (!files.every(fields.picture ? isImage : isSupported)) {
      status.textContent = fields.picture ? 'Select an image. The previous source is still in use.' :
        'Select images or PDFs. The previous sources are still in use.'
      return
    }
    replace(files)
    editor.changed()
  })
  restore.addEventListener('click', () => { replace(); editor.changed(); picker.focus() })
  editor.signal.addEventListener('abort', () => { saved = replacement = undefined; sources = [] }, { once: true })
  return {
    selection(files: File[]) {
      if (files.length === sources.length && files.every((file, i) => file === sources[i])) return
      sources = files
      recheck.hidden = true
      replace()
    },
    async prepare(ctx: Run) {
      ctx.signal.throwIfAborted()
      const settings = rule()
      const current = replacement ?? sources
      const reused = !!saved
      if (current.length && !saved) {
        const notes: string[] = []
        const out = await make({ ...ctx, note: msg => notes.push(msg) }, current)
        ctx.signal.throwIfAborted()
        saved = { file: new File([out.bytes as BlobPart], out.name, { type: out.type }), notes }
      }
      for (const note of saved?.notes ?? []) ctx.note(note)
      const file = saved?.file
      // Inspect the exact download, including reused outputs. Encoder estimates
      // and the preview's rounded KB are never used for the checklist.
      if (file) ctx.progress(`Rechecking ${settings.role.toLowerCase()}…`)
      const entry: Entry = assess(settings, file && await measure(file, ctx))
      entry.reviewFile = file
      if (current.length === 1) entry.original = current[0]
      ctx.signal.throwIfAborted()
      if (reused) entry.note = 'Reused the previous output and rechecked its bytes.'
      recheck.hidden = !replacement
      if (entry.verdict === 'Fail' || entry.verdict === 'Missing') {
        const fix = h('button', { type: 'button' }, `Fix ${settings.role.toLowerCase()}`)
        fix.addEventListener('click', () => {
          recheck.hidden = false
          const below = entry.checks.some(c => c.label === 'Minimum size' && c.verdict === 'Fail')
          const target = !file ? picker : below ? fields.minKB : fields.maxKB
          target.focus()
          target.scrollIntoView({ block: 'center' })
        })
        entry.actions = h('div', { class: 'packet-buttons' }, fix,
          hint(file ? 'Check the settings against your form. A different source may be needed to meet a size limit.' :
            'Select a certificate above, then recheck the kit.'))
      }
      return { file, entry }
    },
  }
}

const exam: Setup = editor => {
  const { options } = editor
  const assignment = h('p', { 'aria-live': 'polite' })
  options.append(hint('First image: photograph. Second image: signature. All remaining images and PDFs: certificates, in order. Use Move to change the order. The defaults are examples; enter your form’s requirements.'), assignment)
  const photo = photoSettings(editor, false)
  const signature = photoSettings(editor, true)
  const size = sizeFields({ minKB: 0, maxKB: 500 }, 'certificate')
  const required = checkbox('Require a certificate PDF')
  const straighten = checkbox('Find paper edges in photos and straighten certificate scans')
  const signed = checkbox('If a certificate is signed, continue even though its signature will no longer be valid.')
  const extras = h('fieldset', { class: 'field application-step' }, h('legend', {}, 'Certificates · PDF'),
    required.el, size.el, straighten.el, signed.el,
    hint('Check scan edges. Straightened pages become pictures and may lose selectable text. Merging can lose bookmarks, links and form fields. Compression may miss the target.'))
  const fields: KitFields = { group: extras, minKB: size.minKB, maxKB: size.maxKB, required: required.input,
    getSizeMode: size.getSizeMode, setSizeMode: size.setSizeMode }
  const draft = requirementsPreview(editor, { photo: photo.fields, signature: signature.fields, certificates: fields })
  options.prepend(examPresets(editor, {
    photo: photo.fields, signature: signature.fields, certificates: fields,
    straighten: straighten.input, signed: signed.input,
  }, draft.reset), draft.el)
  options.append(extras, hint(portalHint), hint('PNG and WebP are measured at the chosen dimensions without a quality search. WebP writing depends on the browser.'))
  const image = kitPart(editor, photo.fields, photo.rule, photo.preview, (ctx, files) => photo.run(files[0]!, ctx))
  const mark = kitPart(editor, signature.fields, signature.rule, signature.preview, (ctx, files) => signature.run(files[0]!, ctx))
  function certificateSelection(files: File[]) {
    signed.input.checked = false
    straighten.el.hidden = signed.el.hidden = !files.length
  }
  certificateSelection([])
  const documents = kitPart(editor, fields, () => ({ role: 'Certificates', formats: ['PDF'], required: required.input.checked,
    ...size.read() }), certificateSelection,
  (ctx, files) => certificates(ctx, files, checkedLimits(size.read()).max!, straighten.input.checked, signed.input.checked))
  function roles(files: File[]) {
    const [a, b] = files.filter(isImage)
    return { a, b, rest: files.filter(f => f !== a && f !== b) }
  }
  return {
    selection(files) {
      const { a, b, rest } = roles(files)
      assignment.textContent = `Originals · Photo: ${a?.name ?? 'choose an image'} · Signature: ${b?.name ?? 'choose an image'} · Certificates: ${rest.length}`
      image.selection(a ? [a] : []); mark.selection(b ? [b] : []); documents.selection(rest)
    },
    async run(ctx) {
      draft.check()
      const { a, b } = roles(ctx.files)
      if (!a || !b) throw new ValidationError('Select both a photograph and a signature image first.')
      const entries: Entry[] = [], outputs: OutSpec[] = []
      for (const part of [image, mark, documents]) {
        const { file, entry } = await part.prepare(ctx)
        entries.push(entry)
        if (file) outputs.push({ name: file.name, type: file.type, bytes: file })
      }
      checklist(ctx, entries, 'Exam kit checklist')
      return outputs
    },
  }
}

const checkPhoto: Setup = ({ options }) => {
  const width = num('Required width (px)', 413), height = num('Required height (px)', 531)
  const format = radioField('Required format', [['JPEG', 'JPEG'], ['PNG', 'PNG'], ['WebP', 'WebP']], 'JPEG')
  const range = sizeFields({ minKB: 20, maxKB: 50 }, 'picture')
  options.append(format.el, row(width, height), range.el, hint('Checks oriented pixel dimensions and actual bytes, not the filename.'))
  return { async run(ctx) {
    const file = ctx.files[0]!
    const head = new Uint8Array(await file.slice(0, 12).arrayBuffer())
    const sig = String.fromCharCode(...head)
    const actual = sig.startsWith('\xff\xd8\xff') ? 'JPEG' : sig.startsWith('\x89PNG\r\n\x1a\n') ? 'PNG'
      : sig.startsWith('RIFF') && sig.slice(8) === 'WEBP' ? 'WebP' : 'Other'
    const settings = range.read()
    const verdict = sizeVerdict(file.size, settings)
    const src = await bitmap(file, ctx.signal)
    try {
      const match = actual === format.get() && src.width === width.get() && src.height === height.get() && verdict === 'Within range'
      const lines = [match ? 'Meets the specified requirements.' : 'Does not meet all requirements.',
        `Format: ${actual} · expected ${format.get()}`,
        `Dimensions: ${src.width} × ${src.height} px · expected ${width.get()} × ${height.get()} px`,
        `${verdict}: ${file.size} bytes · expected ${effectiveLimits(settings)}.`]
      return [textOutput(lines.join('\n'), 'requirements.txt')]
    } finally { src.close() }
  } }
}

async function printA4(g: CanvasRenderingContext2D, ctx: Run): Promise<OutSpec> {
  const blob = await encode(g.canvas, 'jpeg', 0.96)
  g.canvas.width = 0
  const bytes = new Uint8Array(await blob.arrayBuffer())
  const pdf = await ctx.ops.run('imagesToPdf', [[{ type: 'image/jpeg', bytes }], { pageSize: 'a4', margin: 0 }], ctx.signal)
  ctx.note('Print on A4 at actual size (100%). Disable “Fit to page” to preserve dimensions.')
  return { name: 'sheet-a4.pdf', type: 'application/pdf', bytes: pdf }
}
const sheet = () => context(pixels(210), pixels(297), true)
const passport: Setup = editor => {
  const width = num('Photo width (mm)', 35, 5, 190, 0.1), height = num('Photo height (mm)', 45, 5, 277, 0.1)
  const count = num('Copies', 8, 1, 100)
  const frame = cropFrame(editor.signal, () => ({ width: pixels(width.get()), height: pixels(height.get()) }))
  editor.options.append(row(width, height, count), frame.el, hint('Example dimensions only. Check the required photo size and background. The A4 sheet is rendered at 300 pixels per inch.'))
  const prepare = (src: ImageBitmap) => frame.draw(src, true).canvas
  const jpeg = (c: HTMLCanvasElement) => encode(c, 'jpeg', 0.96)
  return {
    selection: livePreview(editor, async src => {
      const c = prepare(src)
      try { return { blob: await jpeg(c), caption: `${c.width} × ${c.height} px` } }
      finally { c.width = 0 }
    }, frame),
    async run(ctx) {
      const src = await bitmap(ctx.files[0]!, ctx.signal)
      let c: HTMLCanvasElement | undefined
      try {
        c = prepare(src)
        const gap = pixels(3), margin = pixels(10)
        const g = sheet()
        const capacity = (n: number, side: number) => Math.floor((n - 2 * margin + gap) / (side + gap))
        const cols = capacity(g.canvas.width, c.width), rows = capacity(g.canvas.height, c.height)
        if (count.get() > rows * cols) throw new ValidationError(`Choose fewer copies. This size fits ${rows * cols} on one sheet.`)
        for (let i = 0; i < count.get(); i++) {
          const x = margin + (i % cols) * (c.width + gap), y = margin + Math.floor(i / cols) * (c.height + gap)
          g.drawImage(c, x, y); g.strokeStyle = '#888'; g.strokeRect(x - 1, y - 1, c.width + 2, c.height + 2)
        }
        return [{ name: 'photo.jpg', type: 'image/jpeg', bytes: await jpeg(c) }, await printA4(g, ctx)]
      } finally { if (c) c.width = 0; src.close() }
    },
  }
}

const pair: Setup = ({ id, options, signal }) => {
  const card = id === 'id-card'
  const signature = card ? undefined : signatureCleanup(signal)
  const width = num('Width (mm)', card ? 85.6 : 35, 5, 190, 0.1), height = num('Height (mm)', card ? 54 : 45, 5, 120, 0.1)
  options.append(hint(card ? 'Choose the front, then the back. Both fit inside the same box without cropping.' :
    'Choose the photo first and signature second. The photo is centre-cropped; the signature fits inside 50 × 18 mm.'), row(width, height))
  return { async run(ctx) {
    const sheetCtx = sheet()
    for (const [i, file] of ctx.files.entries()) {
      const src = await bitmap(file, ctx.signal)
      try {
        const w = pixels(!card && i ? 50 : width.get()), ht = pixels(!card && i ? 18 : height.get())
        const x = (sheetCtx.canvas.width - w) / 2, y = pixels(16 + i * (height.get() + 12))
        if (card) {
          const box = contain(src, { width: w, height: ht })
          sheetCtx.drawImage(src, x + box.x, y + box.y, box.width, box.height)
        } else if (i) {
          const image = signature!.draw(src, w, ht)
          try { sheetCtx.drawImage(image, x, y) } finally { image.width = 0 }
        }
        else sheetCtx.drawImage(draw(src, cover(src, w / ht), { width: w, height: ht }, true).canvas, x, y)
      } finally { src.close() }
    }
    return [await printA4(sheetCtx, ctx)]
  } }
}

export function completedYears(birth: string, cutoff: string) {
  if (!birth || !cutoff || birth > cutoff) throw new ValidationError('Choose a date of birth on or before the cutoff date.')
  return Number(cutoff.slice(0, 4)) - Number(birth.slice(0, 4)) - Number(cutoff.slice(5) < birth.slice(5))
}
const age: Setup = ({ options }) => {
  const date = () => h('input', { type: 'date', required: true, min: '0001-01-01', max: '9999-12-31' })
  const birth = date(), cutoff = date()
  const min = num('Minimum years', 18, 0, 200), max = num('Maximum years', 30, 0, 200)
  options.append(h('div', { class: 'field-row' }, h('label', { class: 'field' }, 'Date of birth', birth),
    h('label', { class: 'field' }, 'Cutoff date', cutoff)), row(min, max),
    hint('Both endpoints are inclusive. A 29 February birthday advances on 1 March in non-leap years. Check any category-specific relaxations separately.'))
  return { async run() {
    if (min.get() > max.get()) throw new ValidationError('Check the minimum and maximum ages.')
    const years = completedYears(birth.value, cutoff.value)
    const verdict = years >= min.get() && years <= max.get() ? 'Within' : 'Outside'
    return [textOutput(`${years} completed years on ${cutoff.value}.\n${verdict} the requested age range (${min.get()}–${max.get()}).`, 'age.txt')]
  } }
}
const marks: Setup = ({ options }) => {
  const total = num('Total questions', 100), correct = num('Correct', 0, 0), wrong = num('Incorrect', 0, 0)
  const gain = num('Marks per correct answer', 2, 0.01, 1000, 0.01), loss = num('Deduction per wrong answer', 0.5, 0, 1000, 0.01)
  options.append(row(total, correct, wrong), row(gain, loss))
  return { async run() {
    const skipped = total.get() - correct.get() - wrong.get()
    if (skipped < 0) throw new ValidationError('Correct and incorrect answers exceed the number of questions.')
    const earned = correct.get() * gain.get() - wrong.get() * loss.get()
    const possible = total.get() * gain.get()
    return [textOutput(`${earned.toFixed(2)} / ${possible.toFixed(2)} marks (${(earned / possible * 100).toFixed(2)}%)\n${skipped} unanswered.`, 'marks.txt')]
  } }
}

const setup: Setup = editor => {
  switch (editor.id) {
    case 'exam-pack': return exam(editor)
    case 'check-photo': return checkPhoto(editor)
    case 'passport': return passport(editor)
    case 'photo-signature': case 'id-card': return pair(editor)
    case 'age-cutoff': return age(editor)
    case 'marks': return marks(editor)
    default: return singlePhoto(editor)
  }
}
export default setup
