import { formatBytes } from '../lib/bytes'
import type { BookmarkSpec } from '../lib/bookmark-editor'
import { CancelledError, userMessage, ValidationError } from '../lib/errors'
import { MAX_IMAGES } from '../lib/image-names'
import { outName } from '../lib/names'
import type { ResizeOptions } from '../lib/page-workspace'
import { pagePlan, paperCheck, sizeCheck } from '../lib/submission'
import compress, { NOT_SMALLER } from '../tools/defs/compress'
import type { DeskewOptions } from '../tools/defs/deskew'
import imagesToPdf from '../tools/defs/images-to-pdf'
import type { OcrOptions } from '../tools/defs/ocr'
import pageNumbers from '../tools/defs/page-numbers'
import type { PhotoScanOptions } from '../tools/defs/photo-scan'
import protect from '../tools/defs/protect'
import watermark from '../tools/defs/watermark'
import type { OutSpec, ToolCtx } from '../tools/types'
import type { InputFile } from './task'

export interface SourceOptions { scan?: PhotoScanOptions; flatten: boolean }

interface Settings {
  rotate: { indices: number[]; angle: 90 | 180 | 270 }
  deskew: DeskewOptions
  ocr: OcrOptions
  resize: ResizeOptions
  bookmarks: BookmarkSpec[]
  numbers: Parameters<typeof pageNumbers.run>[1]
  watermark: Parameters<typeof watermark.run>[1]
  compress: Parameters<typeof compress.run>[1]
  protect: Parameters<typeof protect.run>[1]
}
export type StepId = keyof Settings
export type Step = { [K in StepId]: { kind: K; options: Settings[K] } }[StepId]
export interface Pipeline { sources: SourceOptions; steps: Step[] }

export const titles: Record<StepId, string> = {
  rotate: 'Rotate pages', deskew: 'Deskew scans', ocr: 'Make searchable (OCR)', resize: 'Resize pages',
  bookmarks: 'Add bookmarks', numbers: 'Page numbers', watermark: 'Watermark', compress: 'Compress', protect: 'Add password',
}

// A rebuilt document cannot keep an outline. Rasterising after OCR would
// discard the new text, and recognising stamped pages can duplicate stamps.
export function orderProblem(order: StepId[]): string | undefined {
  if (new Set(order).size !== order.length) return 'Use each step only once.'
  const before = (a: StepId, b: StepId) => order.includes(a) && order.indexOf(a) < order.indexOf(b)
  if (order.includes('protect') && order.at(-1) !== 'protect') return 'Add password must be the last step.'
  if (before('bookmarks', 'resize') || before('bookmarks', 'deskew')) return 'Add bookmarks after resizing and deskewing.'
  if (before('ocr', 'deskew')) return 'Deskew scans before making them searchable.'
  if (before('numbers', 'deskew') || before('watermark', 'deskew') || before('numbers', 'ocr') || before('watermark', 'ocr'))
    return 'Run deskew and OCR before adding numbers or a watermark.'
}

function checkCancelled(signal: AbortSignal) {
  if (signal.aborted) throw new CancelledError()
}

async function pdfBytes(result: Promise<OutSpec[]>) {
  const outputs = await result
  const file = outputs[0]
  if (outputs.length !== 1 || file?.type !== 'application/pdf') throw new ValidationError('This step did not produce a single PDF.')
  return file.bytes instanceof Blob ? new Uint8Array(await file.bytes.arrayBuffer()) : file.bytes
}

// Convert neighbouring images together, without moving any past a PDF.
// The page list in the generic frame is the sole source of input order.
async function combine(ctx: ToolCtx, sources: SourceOptions, resizing: boolean) {
  const { files, signal, ops, progress } = ctx
  const parts: Uint8Array[] = []
  for (let i = 0; i < files.length;) {
    checkCancelled(signal)
    const f = files[i]!
    if (f.type === 'application/pdf') {
      if (sources.flatten && f.safety?.hasForm) {
        progress(i, files.length, `Flattening fields in file ${i + 1}…`)
        const flat = await ops.run('flattenForms', [f.bytes], signal)
        parts.push(flat.bytes)
      } else parts.push(f.bytes)
      i++
      continue
    }
    const start = i
    while (i < files.length && files[i]!.type !== 'application/pdf') i++
    const group: ToolCtx = {
      ...ctx, files: files.slice(start, i),
      progress: (done, _total, label) => progress(start + done, files.length, label),
    }
    if (sources.scan) {
      const { default: scan } = await import('../tools/defs/photo-scan')
      checkCancelled(signal)
      // The standalone tool also offers manual corner adjustments.
      group.warn = m => ctx.warn(`${m} Manual adjustments are in Photo to scan.`)
      parts.push(await pdfBytes(scan.run(group, sources.scan)))
    } else {
      // The standalone tool suggests picking paper in its own form. Here
      // Resize sets the final print size, so only flag a lasting fallback.
      group.warn = message => {
        if (!message.startsWith('Some images do not store a print size')) ctx.warn(message)
        else if (!resizing) ctx.warn('Some images have no print size. Their pages were sized at 96 pixels per inch.')
      }
      parts.push(await pdfBytes(imagesToPdf.run(group, { pageSize: 'fit', margin: 0 })))
    }
  }
  checkCancelled(signal)
  if (parts.length === 1) return parts[0]!
  progress(0, parts.length, 'Merging in file order…')
  return ops.run('merge', [parts], signal, {
    onProgress: (done, total) => progress(done, total, `Merged ${done} of ${total} parts…`),
  })
}

async function applyStep(ctx: ToolCtx, step: Step) {
  const { ops, files, signal, warn } = ctx
  const input = files[0]!.bytes
  switch (step.kind) {
    case 'rotate': return ops.run('rotatePages', [input, step.options.indices, step.options.angle], signal)
    case 'resize': return ops.run('resizePages', [input, step.options], signal)
    case 'bookmarks': return ops.run('writeBookmarks', [input, step.options], signal)
    case 'numbers': return pdfBytes(pageNumbers.run(ctx, step.options))
    case 'watermark': return pdfBytes(watermark.run(ctx, step.options))
    case 'protect': return pdfBytes(protect.run(ctx, step.options))
    case 'compress':
      return pdfBytes(compress.run({
        ...ctx, warn: m => warn(m === NOT_SMALLER(input.length) ? `Kept the ${formatBytes(input.length)} PDF from the previous step; compression did not make it smaller.` : m),
      }, step.options))
    case 'deskew': {
      const { default: deskew, ALREADY_STRAIGHT } = await import('../tools/defs/deskew')
      checkCancelled(signal)
      return pdfBytes(deskew.run({ ...ctx, warn: m => warn(m === ALREADY_STRAIGHT ? 'The selected pages already looked straight.' : m) }, step.options))
    }
    case 'ocr': {
      const { default: ocr, ALL_HAVE_TEXT } = await import('../tools/defs/ocr')
      checkCancelled(signal)
      return pdfBytes(ocr.run({ ...ctx, warn: m => warn(m === ALL_HAVE_TEXT ? 'Every selected page already had text.' : m) }, step.options))
    }
  }
}

export async function runPipeline(ctx: ToolCtx, plan: Pipeline, output: 'submission' | 'workflow'): Promise<OutSpec[]> {
  const { files, signal } = ctx
  const { steps, sources } = plan
  checkCancelled(signal)
  const { pages, images } = pagePlan(files)
  if (!pages) throw new ValidationError('Select files first.')
  if (images > MAX_IMAGES) throw new ValidationError(`There is a limit of ${MAX_IMAGES} images per run. Remove some, or make the PDF in groups.`)
  if (files.length === 1 && !images && !sources.flatten && !steps.length)
    throw new ValidationError('Add a step to change this PDF, or select more files to merge.')
  const problem = orderProblem(steps.map(s => s.kind))
  if (problem) throw new ValidationError(problem)

  const notes = new Set<string>()
  const resizing = steps.some(s => s.kind === 'resize')
  const checkA4 = output === 'submission' && resizing
  const total = 1 + steps.length + Number(checkA4)
  let index = 0
  async function stage(name: string, inputs: InputFile[], work: (part: ToolCtx) => Promise<Uint8Array>) {
    checkCancelled(signal)
    const label = output === 'submission' ? `Step ${index + 1} of ${total}: ${name}`
      : index ? `Step ${index} of ${steps.length}: ${name}` : name
    let fraction = 0
    const progress: ToolCtx['progress'] = (done, count, message) => {
      if (signal.aborted) return
      if (count) fraction = Math.max(fraction, Math.min(done / count, 0.95))
      ctx.progress(index + fraction, total, message ? `${label} · ${message}` : `${label}…`)
    }
    progress(0, 0)
    try {
      const bytes = await work({
        files: inputs, signal, ops: ctx.ops, progress,
        warn: m => notes.add(`${name}: ${m}`),
      })
      checkCancelled(signal)
      index++
      return bytes
    } catch (err) {
      checkCancelled(signal)
      if ((err as Error)?.name === 'CancelledError') throw err
      throw new ValidationError(`${label}. ${userMessage(err)}`)
    }
  }

  const start = images ? 'Convert images and merge' : files.length > 1 ? 'Merge PDFs' : 'Prepare PDF'
  let bytes = await stage(start, files, c => combine(c, sources, resizing))
  let target: number | undefined
  for (const step of steps) {
    const input: InputFile = { id: 'current', name: 'document.pdf', type: 'application/pdf', bytes, size: bytes.length, pageCount: pages }
    if (step.kind === 'compress') target = step.options.target
    bytes = await stage(titles[step.kind], [input], async c => {
      if (output === 'submission' && step.kind === 'compress' && target && input.size <= target) {
        c.warn(`Already within the limit (${formatBytes(input.size)}), so compression was skipped to preserve image quality.`)
        return input.bytes
      }
      return applyStep(c, step)
    })
  }

  // Check the actual download, not a rounded preview or the size at the
  // compression step. In particular, encryption can add overhead.
  checkCancelled(signal)
  if (target) ctx.warn(sizeCheck(bytes.length, target))
  if (checkA4) {
    ctx.progress(index, total, `Step ${total} of ${total}: Checking final page sizes…`)
    try {
      const report = await ctx.ops.run('inspectDocument', [bytes], signal)
      checkCancelled(signal)
      ctx.warn(paperCheck(report.pages))
    } catch (err) {
      checkCancelled(signal)
      if ((err as Error)?.name === 'CancelledError') throw err
      ctx.warn('Could not check the final page sizes. Check them before submitting.')
    }
  }
  for (const message of notes) ctx.warn(message)
  ctx.progress(total, total, 'Finished preparing the PDF.')
  return [{
    name: outName(files[0]!.name, output, 'pdf'), type: 'application/pdf', bytes,
    ...(steps.at(-1)?.kind === 'protect' ? { protected: true } : {}),
  }]
}
