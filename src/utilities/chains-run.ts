import { h } from '../dom'
import { userMessage, ValidationError } from '../lib/errors'
import { isImage } from '../lib/file-kind'
import { maxText } from '../lib/file-limits'
import { outName } from '../lib/names'
import type { OutSpec } from '../tools/types'
import { checkedSteps, specs, type Step } from './chains-model'
import type { ChainFile } from './chains-pdf'
import { reviewColumns } from './chains-review'
import { cleanRows, readRows, writeCsv } from './data-csv'
import { read, rename } from './files-data'
import { createZip } from './files-zip'
import { bitmap, contain, encode, ext, type Format, full, withoutCanvasExif } from './pixels'
import { uniqueLines, unwrap } from './text-tools'
import { type Run, textOutput } from './types'

const size = (f: OutSpec) => f.bytes instanceof Blob ? f.bytes.size : f.bytes.byteLength
const asFile = (f: OutSpec) => f.bytes instanceof File && f.bytes.name === f.name
  ? f.bytes : new File([f.bytes as BlobPart], f.name, { type: f.type })

async function readText(file: OutSpec, signal: AbortSignal) {
  if (size(file) > maxText) throw new ValidationError('Use 4 MiB of UTF-8 text or less. For a PDF, extract fewer pages first.')
  const bytes = file.bytes instanceof Blob ? await read(file.bytes, signal) : file.bytes
  signal.throwIfAborted()
  let text: string
  try { text = new TextDecoder('utf-8', { fatal: true }).decode(bytes) }
  catch { throw new ValidationError('Choose a UTF-8 file. Use Text encoding to convert other encodings first.') }
  if (text.includes('\0')) throw new ValidationError('Choose a UTF-8 file without null characters.')
  if (!text.trim()) throw new ValidationError('There is no text to process. Add OCR first for a scanned PDF.')
  return text
}

type ImageStep = Extract<Step, { kind: 'resize-image' | 'strip-exif' | 'convert-image' }>
async function images(ctx: Run, input: ChainFile[], step: ImageStep) {
  const output: OutSpec[] = []
  let format: Format = step.kind === 'convert-image' ? step.options.format : 'png'
  const quality = step.kind === 'convert-image' ? step.options.quality / 100 : undefined
  if (format === 'webp') {
    const test = document.createElement('canvas')
    test.width = test.height = 1
    if (!test.toDataURL('image/webp').startsWith('data:image/webp')) {
      format = 'jpeg'
      ctx.note('This browser cannot export WebP. Used JPEG with a white background instead.')
    }
  }
  for (const [i, file] of input.entries()) {
    ctx.progress(`Image ${i + 1} of ${input.length}…`, i, input.length)
    // A PNG just rebuilt from pixels by a previous step only needs the
    // browser's own EXIF chunk removed. External images always go through a
    // full decode and redraw; the header helper is for our encodings only.
    if (step.kind === 'strip-exif' && file.type === 'image/png' && file.bytes instanceof Blob && !(file.bytes instanceof File)) {
      ctx.signal.throwIfAborted()
      output.push({ ...file, bytes: await withoutCanvasExif(file.bytes) })
      continue
    }
    const src = await bitmap(asFile(file), ctx.signal)
    try {
      const side = step.kind === 'resize-image' ? step.options.side : undefined
      const box = side ? contain(src, { width: side, height: side }, false) : src
      const { canvas } = full(src, { width: Math.max(1, box.width), height: Math.max(1, box.height) }, format === 'jpeg')
      try {
        const encoded = await encode(canvas, format, quality)
        const blob = step.kind === 'resize-image' ? encoded : await withoutCanvasExif(encoded)
        ctx.signal.throwIfAborted()
        output.push({ name: outName(file.name, '', ext(format)), type: blob.type, bytes: blob })
      } finally { canvas.width = 0 }
    } finally { src.close() }
  }
  return output
}

async function apply(ctx: Run, input: ChainFile[], step: Step): Promise<ChainFile[]> {
  const { signal } = ctx
  switch (step.kind) {
    case 'resize-image': case 'strip-exif': case 'convert-image': return images(ctx, input, step)
    case 'deskew': case 'ocr': case 'compress': case 'tables': case 'pdf-to-text': {
      const { pdfStep } = await import('./chains-pdf')
      signal.throwIfAborted()
      return pdfStep(ctx, input, step)
    }
    case 'rename': {
      const files = input.map(asFile)
      return rename(files, files.every(isImage) ? 'photo-' : 'file-', '', step.options.start, step.options.digits)
    }
    case 'zip': return [await createZip(input.map(asFile), signal)]
    case 'unwrap': {
      const text = await readText(input[0]!, signal)
      return [textOutput(unwrap(text, step.options.paragraphs, step.options.hyphens), 'unwrapped.txt')]
    }
    case 'unique-lines': {
      const text = await readText(input[0]!, signal)
      return [textOutput(uniqueLines(text, step.options.ignoreCase, step.options.trim), 'unique.txt')]
    }
    case 'clean-csv': {
      const rows = readRows(await readText(input[0]!, signal))
      const clean = cleanRows(rows, { ...step.options, filter: '', filterColumn: '', sortColumn: '' })
      ctx.note(`${rows.length - clean.length} duplicate rows removed. Possible spreadsheet formulas are prefixed with an apostrophe.`)
      return [textOutput(writeCsv(clean), 'cleaned.csv', 'text/csv')]
    }
    case 'chart': {
      const rows = readRows(await readText(input[0]!, signal))
      const data = await reviewColumns(rows, step.options, signal)
      const { drawChart } = await import('./data-chart')
      signal.throwIfAborted()
      const bytes = await drawChart(data.points, data.title, step.options.style, signal)
      ctx.note(`${data.points.length} values plotted. Skipped ${data.skipped} blank or non-numeric values. Labels: column ${data.label}. Values: ${data.value ? `column ${data.value}` : 'automatic'}.`)
      ctx.detail(h('details', {}, h('summary', {}, 'Chart data'),
        h('pre', {}, data.points.map(p => `${p.label}\t${p.value}`).join('\n'))))
      return [{ name: 'chart.png', type: 'image/png', bytes }]
    }
  }
}

function checkOutput(step: Step, count: number, files: ChainFile[]) {
  const { input, output } = specs[step.kind]
  const expected = input === 'images' || output === 'same' ? count : 1
  const types = { images: 'image/', pdf: 'application/pdf', text: 'text/plain', csv: 'text/csv', zip: 'application/zip' }
  if (files.length !== expected || (output !== 'same' && files.some(f => !f.type.startsWith(types[output]))))
    throw new ValidationError('This step did not produce the expected files. Try it on its own.')
}

export async function runChain(ctx: Run, steps: readonly Step[], indicate?: (index: number, result?: string) => void) {
  const { signal } = ctx
  signal.throwIfAborted()
  const plan = checkedSteps(steps, ctx.files)
  let files: ChainFile[] = ctx.files.map(file => ({ name: file.name, type: file.type, bytes: file }))
  for (const [i, step] of plan.entries()) {
    const name = specs[step.kind].title
    const label = `Step ${i + 1} of ${plan.length}: ${name}`
    let fraction = 0
    const progress: Run['progress'] = (message, done, total) => {
      if (signal.aborted) return
      if (total && done) fraction = Math.max(fraction, Math.min(0.95, done / total))
      ctx.progress(message ? `${label} · ${message}` : label, i + fraction, plan.length)
    }
    signal.throwIfAborted()
    indicate?.(i)
    progress('')
    try {
      // Let the browser process Cancel between even short, CPU-bound steps.
      if (i) await new Promise(resolve => setTimeout(resolve, 0))
      signal.throwIfAborted()
      const next = await apply({ ...ctx, progress, note: message => ctx.note(`${name}: ${message}`) }, files, step)
      signal.throwIfAborted()
      checkOutput(step, files.length, next)
      files = next
      indicate?.(i, `${files.length} ${files.length === 1 ? 'file' : 'files'} · ${files.reduce((sum, f) => sum + size(f), 0)} bytes`)
    } catch (err) {
      signal.throwIfAborted()
      if ((err as Error)?.name === 'CancelledError') throw err
      throw new ValidationError(`${label}. ${userMessage(err)}`)
    }
  }
  ctx.progress('Finished all steps.', plan.length, plan.length)
  return files
}
