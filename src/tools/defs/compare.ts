import type { PDFDocumentProxy, PDFPageProxy } from 'pdfjs-dist'
import { h } from '../../dom'
import { abortable } from '../../lib/abortable'
import { comparePixels, diffLines, normalizeLines } from '../../lib/comparison'
import { MissingResourceError, ValidationError } from '../../lib/errors'
import { outName } from '../../lib/names'
import { alignPages, checkCancelled, matchCheckpoint, MAX_MATCH_PAGES, type PageKey, type PagePair, type Raster, textKey, visualKey } from '../../lib/page-match'
import { pageSize, renderRaster, withPage } from '../../lib/page-match-render'
import { readPageText } from '../../lib/page-text'
import { resourceFailureCount } from '../../lib/pdfjs-data'
import { openPdf, warmRenderer } from '../../lib/render'
import { radioField } from '../../ui/fields'
import type { OutSpec, ToolCtx, ToolDef } from '../types'

export interface CompareOptions { mode: 'both' | 'text' | 'visual'; threshold: number; alignment?: 'smart' | 'number' }

const MAX_VISUAL_PAGES = 200
const MATCH_SIDE = 384
const MAX_SIDE = 2048
const MAX_OVERLAYS = 50
const MAX_OVERLAY_BYTES = 64 * 1024 * 1024
const MAX_REPORT_CHARS = 4_000_000
const SENSITIVITY = { coarse: 48, standard: 24, fine: 8 }
const TWO_FILES = 'Select two PDFs to compare: the original first, the revised second.'

interface Change extends PagePair { description: string; text?: string; picture?: Blob }

function pageLabel({ original, revised }: PagePair) {
  if (!original) return `Revised page ${revised}`
  if (!revised) return `Original page ${original}`
  return `Original page ${original} → Revised page ${revised}`
}

function* numberedPairs(original: number, revised: number, checking: number, summariseTail: boolean): Generator<PagePair> {
  for (let n = 1; n <= checking; n++) yield { original: n, revised: n }
  if (summariseTail) return
  for (let n = Math.min(original, revised) + 1; n <= Math.max(original, revised); n++) {
    yield original > revised ? { original: n } : { revised: n }
  }
}

async function smartPairs(a: PDFDocumentProxy, b: PDFDocumentProxy, mode: CompareOptions['mode'],
  signal: AbortSignal, progress: ToolCtx['progress']) {
  let done = 0
  const total = a.numPages + b.numPages
  const checkpoint = matchCheckpoint(signal)
  async function keys(doc: PDFDocumentProxy, label: string) {
    const pages: PageKey[] = []
    for (let n = 1; n <= doc.numPages; n++) {
      await checkpoint()
      progress(done++, total, `Matching ${label} page ${n} of ${doc.numPages}…`)
      pages.push(await withPage(doc, n, signal, async page => {
        const key: PageKey = {}
        if (mode !== 'visual') key.text = textKey(await abortable(readPageText(page), signal))
        if (mode !== 'text') key.visual = visualKey(await renderRaster(page, MATCH_SIDE, signal), pageSize(page))
        return key
      }))
    }
    return pages
  }
  const original = await keys(a, 'original')
  const revised = await keys(b, 'revised')
  progress(total, total, 'Aligning pages…')
  return alignPages(original, revised, signal)
}

function pageList(pages: number[]) {
  const ranges: string[] = []
  for (let i = 0; i < pages.length; i++) {
    const first = pages[i]!
    while (pages[i + 1] === pages[i]! + 1) i++
    ranges.push(pages[i] === first ? String(first) : `${first}–${pages[i]}`)
  }
  return `${pages.length === 1 ? 'Page' : 'Pages'} ${ranges.join(', ')}`
}

async function overlayBlob({ width, height, data }: Raster, signal: AbortSignal): Promise<Blob | undefined> {
  const canvas = h('canvas', { width, height })
  try {
    const ctx = canvas.getContext('2d')
    if (!ctx) return
    ctx.putImageData(new ImageData(data as Uint8ClampedArray<ArrayBuffer>, width, height), 0, 0)
    const blob = await abortable(new Promise<Blob | null>(resolve => canvas.toBlob(resolve, 'image/png')), signal)
    return blob ?? undefined
  } catch {
    checkCancelled(signal)
    // PNGs are optional. A failed encode must not erase the measured differences.
    return
  } finally {
    canvas.width = canvas.height = 0
  }
}

async function visualDiff(first: PDFPageProxy, second: PDFPageProxy, threshold: number, signal: AbortSignal, savePicture: boolean) {
  const original = pageSize(first), revised = pageSize(second)
  const sides = [original.width, original.height, revised.width, revised.height]
  // A common scale keeps the pages aligned and bounds the *combined* overlay
  // even for a very wide page compared with a very tall one. Render in turn.
  const scale = Math.min(1, MAX_SIDE / Math.max(...sides))
  const a = await renderRaster(first, MAX_SIDE, signal, scale)
  const b = await renderRaster(second, MAX_SIDE, signal, scale)
  const { differentPixels: different, fraction, width, height, data } = comparePixels(
    a.data, a.width, a.height, b.data, b.width, b.height, threshold, savePicture)
  const description: string[] = []
  if (original.width !== revised.width || original.height !== revised.height) {
    description.push(`page size changed from ${original.width} × ${original.height} to ${revised.width} × ${revised.height} pt`)
  }
  let picture: Blob | undefined
  if (different) {
    const percent = fraction * 100
    description.push(`${percent < 0.01 ? 'less than 0.01' : percent.toFixed(2)}% of pixels differ`)
    if (data) picture = await overlayBlob({ width, height, data }, signal)
  }
  return { description, reduced: scale < 1, different, picture }
}

// Decode just the selected PNG. No document URLs or retained per-page canvases.
async function preview(host: HTMLElement, picture: Blob, label: string) {
  const canvas = h('canvas', { role: 'img', 'aria-label': label })
  const caption = h('figcaption', {}, 'Red marks differences. Grey shows the unchanged parts of the original.')
  host.append(h('figure', { class: 'preview' }, canvas, caption))
  try {
    const bitmap = await createImageBitmap(picture)
    try {
      if (!host.contains(canvas)) return
      canvas.width = bitmap.width; canvas.height = bitmap.height
      const ctx = canvas.getContext('2d')
      if (!ctx) throw new Error('canvas')
      ctx.drawImage(bitmap, 0, 0)
    } finally { bitmap.close() }
  } catch {
    canvas.remove()
    caption.textContent = 'Open the PNG for this page to see the differences.'
  }
}

function comparisonView(summary: string, changes: Change[], mapping: string) {
  const root = h('div', { class: 'compare-summary' }, h('h3', {}, 'Comparison'), h('p', {}, summary))
  if (mapping) root.append(h('details', {}, h('summary', {}, 'Page alignment'), h('pre', {}, mapping)))
  if (!changes.length) return root
  const previous = h('button', { type: 'button' }, 'Previous change')
  const next = h('button', { type: 'button' }, 'Next change')
  const heading = h('h4', { 'aria-live': 'polite', 'aria-atomic': 'true' })
  const body = h('div')
  let current = 0
  const show = (index: number) => {
    current = index
    previous.disabled = index === 0
    next.disabled = index === changes.length - 1
    const change = changes[index]!
    const { description, text, picture } = change
    heading.textContent = `Change ${index + 1} of ${changes.length} · ${pageLabel(change)}: ${description}`
    const old = body.querySelector('canvas')
    if (old) old.width = old.height = 0
    body.replaceChildren()
    if (text) {
      const limit = 100_000
      // Symbols alone are not always spoken by screen readers.
      const excerpt = text.slice(0, limit).replace(/^([-+]) /gm, (_, sign: string) => sign === '-' ? 'Removed: ' : 'Added: ')
      body.append(h('pre', { dir: 'auto' }, excerpt))
      if (text.length > limit) body.append(h('p', {}, 'See the text report for the remaining lines.'))
    }
    if (picture) void preview(body, picture, `Difference map · ${pageLabel(change)}: ${description}`)
  }
  if (changes.length > 1) {
    previous.addEventListener('click', () => show(current - 1))
    next.addEventListener('click', () => show(current + 1))
    root.append(h('div', { class: 'run-row' }, previous, next))
  }
  root.append(heading, body)
  show(0)
  return root
}

const def: ToolDef<CompareOptions> = {
  form({ files }) {
    void warmRenderer().catch(() => {})
    const order = h('p', { class: 'hint' },
      'The first PDF is the original; the second is the revision. Reorder the list to swap them.')
    const alignment = radioField<'smart' | 'number'>('Page alignment', [
      ['smart', 'Smart matching'], ['number', 'By page number'],
    ], 'smart', `Smart matching uses the chosen checks to line up pages around additions and removals. It keeps page order and can mispair similar pages. PDFs over ${MAX_MATCH_PAGES} pages are paired by number.`)
    const mode = radioField<CompareOptions['mode']>('Compare', [
      ['both', 'Visual and text'], ['text', 'Text only'], ['visual', 'Visual only'],
    ], 'both', `Text checks use the existing text layer. Visual checks cover the first ${MAX_VISUAL_PAGES} page pairs at 72 dpi or less and can miss fine details.`)
    const sensitivity = radioField<keyof typeof SENSITIVITY>('Visual sensitivity', [
      ['coarse', 'Coarse (ignores small changes)'], ['standard', 'Standard'], ['fine', 'Fine (counts faint changes)'],
    ], 'standard', 'A pixel counts if any colour channel changes by more than the threshold. Coarse can help ignore small differences from re-saving images.')
    mode.onChange(() => { sensitivity.el.disabled = mode.get() === 'text' })
    return {
      el: h('div', {}, order, mode.el, alignment.el, sensitivity.el),
      read() {
        if (files.length !== 2) throw new ValidationError(TWO_FILES)
        const opts: CompareOptions = { mode: mode.get(), threshold: SENSITIVITY[sensitivity.get()] }
        if (alignment.get() === 'number') opts.alignment = 'number'
        return opts
      },
    }
  },

  async run({ files, signal, progress, warn, detail }, opts) {
    if (files.length !== 2) throw new ValidationError(TWO_FILES)
    const docs: PDFDocumentProxy[] = []
    const failedBefore = resourceFailureCount()
    try {
      for (const file of files) {
        checkCancelled(signal)
        docs.push(await openPdf(file.bytes, undefined, signal))
      }
      const a = docs[0]!, b = docs[1]!
      if (!a.numPages || !b.numPages) throw new ValidationError('Both PDFs need at least one page to compare.')
      const longest = Math.max(a.numPages, b.numPages)
      const smart = opts.alignment !== 'number' && longest <= MAX_MATCH_PAGES
      const alignment = smart && longest > 1 ? await smartPairs(a, b, opts.mode, signal, progress) : undefined
      checkCancelled(signal)
      if (resourceFailureCount() > failedBefore) throw new MissingResourceError('resource')
      const paired = alignment ? alignment.filter(p => p.original && p.revised).length : Math.min(a.numPages, b.numPages)
      const wantText = opts.mode !== 'visual'
      const visualPages = opts.mode === 'text' ? 0 : Math.min(paired, MAX_VISUAL_PAGES)
      const pages = wantText ? paired : visualPages
      // One range is enough for a long unpaired tail in a by-number report.
      const summariseTail = !alignment && longest - paired > MAX_MATCH_PAGES
      const checkpoint = matchCheckpoint(signal)
      const changes: Change[] = [], skipped: number[] = [], visualOnly: number[] = [], reduced: number[] = []
      const pictures: OutSpec[] = []
      let pictureBytes = 0, missingPictures = 0, reportChars = 0, abbreviated = false, n = 0
      for (const row of alignment ?? numberedPairs(a.numPages, b.numPages, pages, summariseTail)) {
        await checkpoint()
        const { original, revised } = row
        if (!original || !revised) {
          changes.push({ ...row, description: original ? 'removed' : 'added' })
          continue
        }
        n++
        progress(n - 1, pages, `Comparing original page ${original} with revised page ${revised} (${n} of ${pages})`)
        checkCancelled(signal)
        const first = await abortable(a.getPage(original), signal)
        let second: PDFPageProxy | undefined
        try {
          checkCancelled(signal)
          second = await abortable(b.getPage(revised), signal)
          checkCancelled(signal)
          const descriptions: string[] = []
          let text: string | undefined, picture: Blob | undefined
          if (wantText) {
            const before = normalizeLines(await abortable(readPageText(first), signal))
            checkCancelled(signal)
            const after = normalizeLines(await abortable(readPageText(second), signal))
            checkCancelled(signal)
            if (!before.length && !after.length) (n <= visualPages ? visualOnly : skipped).push(original)
            else {
              const diff = diffLines(before, after).filter(line => line.type !== 'equal')
              if (diff.length) {
                const added = diff.filter(line => line.type === 'added').length
                descriptions.push(`text changed (${added} ${added === 1 ? 'line' : 'lines'} added, ${diff.length - added} removed)`)
                const lines: string[] = []
                for (const line of diff) {
                  reportChars += line.text.length + 3
                  if (reportChars > MAX_REPORT_CHARS) {
                    abbreviated = true
                    descriptions.push('some text omitted')
                    break
                  }
                  lines.push(`${line.type === 'added' ? '+' : '-'} ${line.text}`)
                }
                text = lines.join('\n')
              }
            }
          }
          if (n <= visualPages) {
            const v = await visualDiff(first, second, opts.threshold, signal, pictures.length < MAX_OVERLAYS && pictureBytes < MAX_OVERLAY_BYTES)
            checkCancelled(signal)
            descriptions.push(...v.description)
            if (v.reduced) reduced.push(original)
            if (v.picture && pictureBytes + v.picture.size <= MAX_OVERLAY_BYTES) {
              picture = v.picture
              pictureBytes += picture.size
              const suffix = original === revised ? `${original}` : `${original}-to-${revised}`
              pictures.push({ name: outName(files[0]!.name, `diff-page-${suffix}`, 'png'), type: 'image/png', bytes: picture })
            } else if (v.different) {
              missingPictures++
              descriptions.push('no PNG available')
            }
          }
          if (descriptions.length) changes.push({ ...row, description: descriptions.join('; '), text, picture })
          if (resourceFailureCount() > failedBefore) throw new MissingResourceError('resource')
        } finally {
          first.cleanup()
          second?.cleanup()
        }
      }
      progress(pages, pages, 'Preparing the comparison report…')
      checkCancelled(signal)
      const notes: string[] = []
      if (!smart && opts.alignment !== 'number') {
        notes.push(`Smart matching is limited to ${MAX_MATCH_PAGES} pages per PDF. Pages were paired by number instead.`)
      }
      if (visualPages && visualPages < paired) {
        const range = paired === visualPages + 1 ? `Page ${paired}` : `Pages ${visualPages + 1}–${paired}`
        notes.push(`Visual comparison covers the first ${visualPages} pairs. ${range}: ${wantText ? 'text only, where available' : 'not compared'}.`)
      }
      const checked = pages - skipped.length
      if (skipped.length) notes.push(`Original ${pageList(skipped)}: not compared. No extractable text in either PDF. Try a visual comparison of those pages.`)
      if (visualOnly.length) notes.push(`Original ${pageList(visualOnly)}: visual only. No extractable text in either PDF.`)
      if (reduced.length) notes.push(`Original ${pageList(reduced)}: compared at a lower resolution. Fine differences may be missed.`)
      if (summariseTail) {
        const removed = a.numPages > b.numPages
        notes.push(`${removed ? 'Original' : 'Revised'} pages ${paired + 1}–${longest} were ${removed ? 'removed' : 'added'}.`)
      } else if (a.numPages !== b.numPages) {
        notes.push(`The PDFs have different page counts (${a.numPages} and ${b.numPages}); extra pages are listed as added or removed.`)
      }
      if (abbreviated) notes.push('Text excerpts are limited to 4 million characters in total. The change counts include omitted lines.')
      if (missingPictures) notes.push(`Missing difference pictures: ${missingPictures}. Pictures are limited to ${MAX_OVERLAYS} files and 64 MiB in total.`)
      for (const note of notes) warn(note)
      const changeCount = changes.length + (summariseTail ? longest - paired : 0)
      const verdict = changeCount ? `${changeCount} ${changeCount === 1 ? 'page differs' : 'pages differ'}.`
        : !checked ? 'No page pairs could be compared.'
        : checked < paired ? 'Partial comparison. The checked pages matched.'
        : notes.length ? 'The completed checks found no differences.' : 'No differences found.'
      const scope = `Pages compared: ${checked} of ${paired} pairs. ${smart ? 'Smart matching' : 'By page number'}. Added: ${b.numPages - paired}. Removed: ${a.numPages - paired}.`
      const mode = opts.mode === 'both' ? 'visual and text' : `${opts.mode} only`
      const header = ['PDF comparison report', `Original pages: ${a.numPages}. Revised pages: ${b.numPages}.`, `Mode: ${mode}`, scope]
      if (visualPages) header.push(`Visual sensitivity threshold: ${opts.threshold} of 255 per channel at 72 dpi or less.`)
      header.push(verdict, ...notes)
      const mapping = alignment?.map(row => pageLabel(row) + (!row.original ? ': added' : !row.revised ? ': removed' : '')).join('\n') ?? ''
      if (mapping) header.push('', 'Page alignment:', mapping)
      if (changes.length) header.push('', 'Differences by page:')
      const report = new Blob([
        `${header.join('\n')}\n`,
        ...changes.map(c => `- Page ${c.original ?? c.revised}: ${c.description} (${pageLabel(c)})\n`),
        ...changes.filter(c => c.text).map(c => `\nText changes · ${pageLabel(c)} (- removed, + added):\n${c.text}\n`),
      ], { type: 'text/plain' })
      detail?.(comparisonView([verdict, `Mode: ${mode}.`, scope, ...notes].join(' '), changes, mapping))
      return [{ name: outName(files[0]!.name, 'compare-report', 'txt'), type: 'text/plain', bytes: report }, ...pictures]
    } catch (err) {
      checkCancelled(signal)
      if (resourceFailureCount() > failedBefore) throw new MissingResourceError('resource')
      throw err
    } finally {
      const cleanup = Promise.allSettled(docs.map(async doc => doc.loadingTask.destroy()))
      if (!signal.aborted) await abortable(cleanup, signal)
    }
  },
}
export default def
