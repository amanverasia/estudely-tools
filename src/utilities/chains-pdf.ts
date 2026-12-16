import { h } from '../dom'
import type { InputFile } from '../job/task'
import { ValidationError } from '../lib/errors'
import { isPdf } from '../lib/file-kind'
import { maxText } from '../lib/file-limits'
import { WARN_IMAGES } from '../lib/image-names'
import { safetyNotices } from '../lib/safety-notices'
import { pagePlan } from '../lib/submission'
import type { OutSpec, ToolCtx } from '../tools/types'
import type { Step } from './chains-model'
import { review, reviewText } from './chains-review'
import { read } from './files-data'
import { type Run, textOutput } from './types'

export type ChainFile = OutSpec & { pageCount?: number }
type PdfStep = Extract<Step, { kind: 'deskew' | 'ocr' | 'compress' | 'tables' | 'pdf-to-text' }>

async function prepare(ctx: Run, input: ChainFile[]) {
  const files: InputFile[] = []
  for (const [i, file] of input.entries()) {
    ctx.signal.throwIfAborted()
    ctx.progress(`Preparing file ${i + 1} of ${input.length}…`, i, input.length)
    const bytes = file.bytes instanceof Blob ? new Uint8Array(await read(file.bytes, ctx.signal)) : file.bytes
    const f: InputFile = { name: file.name, type: file.type, id: `source-${i}`, size: bytes.length, bytes }
    if (isPdf(file)) {
      f.type = 'application/pdf'
      // Only a PDF produced by an earlier chain step has a trusted page count.
      if (file.pageCount) f.pageCount = file.pageCount
      else {
        const result = await ctx.ops.run('readPdf', [bytes], ctx.signal, { lend: true })
        f.bytes = result.bytes
        f.pageCount = result.pageCount
        f.safety = result.safety
      }
    }
    files.push(f)
  }
  return files
}

async function reviewChanges(ctx: Run, files: InputFile[], kind: 'deskew' | 'ocr' | 'compress', pages: number) {
  const signed = files.some(f => f.safety?.signed)
  const unusual = files.some(f => f.safety?.hasScripts || (kind === 'deskew' && f.safety?.hasForm))
  const manyImages = files.filter(f => f.type !== 'application/pdf').length > WARN_IMAGES
  const notices = safetyNotices(kind === 'deskew' ? 'workflows' : kind,
    files.map(({ type, safety }, i) => ({ name: `File ${i + 1}`, type, safety })))
  let manyPages = false
  if (kind === 'ocr') {
    const { WARN_OCR_PAGES } = await import('../tools/defs/ocr')
    manyPages = pages > WARN_OCR_PAGES
    if (manyPages) notices.push(`This PDF has ${pages} pages. Recognition can take several seconds or more per page.`)
  }
  if (signed || unusual || manyImages || manyPages) {
    await review(ctx.signal, 'Check before changing the PDF', h('div', {}, ...notices.map(n => h('p', {}, n))),
      () => undefined, signed ? 'Continue and invalidate signatures' : 'Continue')
  }
  for (const note of notices) ctx.note(note)
}

async function extractTable(ctx: ToolCtx) {
  const { default: tables } = await import('../tools/defs/tables')
  ctx.signal.throwIfAborted()
  const editor = new AbortController()
  try {
    const form = tables.form({ files: ctx.files, signal: editor.signal })
    const options = await review(ctx.signal, 'Select and review the table', form.el, () => form.read(), 'Use these cells')
    return await tables.run(ctx, options)
  } finally {
    // Frees the pdf.js document, page preview URL and any pending rendering.
    editor.abort()
  }
}

export async function pdfStep(ctx: Run, input: ChainFile[], step: PdfStep): Promise<ChainFile[]> {
  const files = await prepare(ctx, input)
  const { signal, ops, note, detail } = ctx
  const { pages } = pagePlan(files)
  const tool: ToolCtx = {
    files, ops, signal, warn: note, detail,
    progress: (n, total, label) => ctx.progress(label ?? 'Preparing PDF…', n, total),
  }
  signal.throwIfAborted()
  if (step.kind === 'tables') return extractTable(tool)
  if (step.kind === 'pdf-to-text') {
    const { default: extract } = await import('../tools/defs/pdf-to-text')
    signal.throwIfAborted()
    const output = await extract.run({ ...tool, detail: undefined }, { pages: 'all', markers: step.options.markers })
    if (!step.options.review) return output
    const bytes = output[0]!.bytes
    const blob = bytes instanceof Blob ? bytes : new Blob([bytes as BlobPart])
    if (blob.size > maxText) throw new ValidationError('Review at most 4 MiB of text. Use PDF to text to select fewer pages.')
    const text = await blob.text()
    if (!text.trim()) throw new ValidationError('No text was found. Add OCR before extracting text from scans.')
    return [textOutput(await reviewText(text, signal), 'extracted.txt')]
  }

  await reviewChanges(ctx, files, step.kind, pages)
  let output: OutSpec[]
  switch (step.kind) {
    case 'deskew': {
      const { runPipeline } = await import('../job/pipeline')
      const { edges, reach, look } = step.options
      signal.throwIfAborted()
      // The existing PDF pipeline handles mixed sources in order, including
      // image normalisation, page limits and optional paper-edge detection.
      output = await runPipeline({
        ...tool, progress: (n, total, label) => tool.progress(n, total, label?.replace(/^Step 1 of 1: /, '')),
      }, {
        sources: { flatten: false, scan: edges ? { perspective: 'auto', cleanup: 'none', pageSize: 'fit', look: 'colour' } : undefined },
        steps: [{ kind: 'deskew', options: { pages: 'all', reach, look } }],
      }, 'workflow')
      break
    }
    case 'ocr': {
      const { default: ocr, ALL_HAVE_TEXT } = await import('../tools/defs/ocr')
      const { review: pause, language, orient, existing } = step.options
      signal.throwIfAborted()
      output = await ocr.run({
        ...tool, warn: m => note(m === ALL_HAVE_TEXT ? 'Every page already had text. OCR was skipped.' : m),
      }, { pages: 'all', language, existing, orient, review: pause ? 'review' : 'save', downloadText: false })
      break
    }
    case 'compress': {
      const { default: compress, NOT_SMALLER } = await import('../tools/defs/compress')
      const { quality, dpi, grayscale } = step.options
      const size = files[0]!.size
      signal.throwIfAborted()
      output = await compress.run({
        ...tool, warn: m => note(m === NOT_SMALLER(size) ? 'Compression did not reduce the size. Kept the PDF from before this step.' : m),
      }, { quality: quality / 100, maxDpi: dpi, grayscale })
      note(`Before ${size} bytes, after ${output[0]!.bytes instanceof Blob ? output[0]!.bytes.size : output[0]!.bytes.length} bytes.`)
      break
    }
  }
  if (output.length !== 1 || output[0]?.type !== 'application/pdf') throw new ValidationError('This step needs to produce one PDF.')
  return [{ ...output[0], pageCount: pages }]
}
