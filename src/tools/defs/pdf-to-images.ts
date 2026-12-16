import { h } from '../../dom'
import { withBatchRenderer } from '../../lib/batch-render'
import { CancelledError, ValidationError } from '../../lib/errors'
import { MAX_IMAGE_PAGES, WARN_IMAGE_PAGES, planPageImages } from '../../lib/image-names'
import { parsePageList } from '../../lib/pages'
import { reducedDpi, reducedMessage } from '../../lib/fit-scale'
import { openPdf, renderPageToBlob, warmRenderer } from '../../lib/render'
import { radioField } from '../../ui/fields'
import { pageSelect } from '../../ui/page-select'
import '../../ui/batch-thumbnails.css'
import type { ToolCtx, ToolDef } from '../types'

interface Opts { format: 'image/png' | 'image/jpeg'; dpi: number; pages: string; fitOversized: boolean }

const def: ToolDef<Opts> = {
  canFinishEarly: true,
  form({ files, signal }) {
    // Start pdf.js's worker as soon as a file is chosen, not at Run time.
    void warmRenderer().catch(() => {})
    const format = radioField<Opts['format']>('Format', [['image/png', 'PNG (sharp, larger)'], ['image/jpeg', 'JPEG (smaller)']], 'image/png')
    const res = radioField('Resolution', [['72', 'Screen (72 dpi)'], ['150', 'Standard (150 dpi)'], ['300', 'Print (300 dpi)']], '150')
    const fit = h('input', { type: 'checkbox', checked: true })
    const fitLabel = h('label', { class: 'choice' }, fit,
      h('span', {}, 'If a page exceeds 16.7 megapixels, reduce its resolution. Uncheck to stop instead.'))
    const pages = pageSelect(files[0]!, { label: 'Pages', value: 'all', hint: 'Click pages above, or type all or a list like 1-3, 5.', signal, bounded: true })
    const groups = h('p', { class: 'hint' },
      'For a large batch, enter a small range such as 1-8 in Pages. Save the results before running the next range.')
    // Non-blocking warning for big selections; read() enforces the hard cap.
    const warn = h('p', { class: 'notice', hidden: true, 'aria-live': 'polite' })
    const total = files[0]?.pageCount ?? 0
    const update = () => {
      let n = 0
      try { n = parsePageList(pages.get(), total).length } catch { /* shown by read() */ }
      groups.hidden = n <= 8
      warn.hidden = n <= WARN_IMAGE_PAGES
      warn.textContent = n > MAX_IMAGE_PAGES ? `${n} pages is more than the limit of ${MAX_IMAGE_PAGES} per run, so Run will be refused. Use the Pages field to pick a range, for example 1-${MAX_IMAGE_PAGES}.`
        : n > WARN_IMAGE_PAGES ? `${n} pages will be rendered as images. This can take a while and use a lot of memory; use the Pages field to render fewer.` : ''
    }
    pages.input.addEventListener('input', update)
    update()
    return {
      el: h('div', {}, format.el, res.el, fitLabel, pages.el, groups, warn),
      read: () => {
        const o = { format: format.get(), dpi: Number(res.get()), pages: pages.get(), fitOversized: fit.checked }
        planPageImages(o.pages, total, files[0]?.name ?? 'x.pdf', o.format) // throws ValidationError past the cap
        pages.hide?.() // drop preview URLs and drain the grid's pdf.js document before opening the export copy
        return o
      },
    }
  },
  // Main thread, through pdf.js's own worker; the OpsClient isn't used.
  run(ctx, opts) {
    return withBatchRenderer(ctx.signal, () => exportPages(ctx, opts))
  },
}

async function exportPages({ files, signal, finish, progress, warn }: ToolCtx, opts: Opts) {
  const f = files[0]!
  const plan = planPageImages(opts.pages, f.pageCount ?? 0, f.name, opts.format)
  const doc = await openPdf(f.bytes, undefined, signal)
  try {
    const out = []
    const reduced: string[] = []
    for (const [i, p] of plan.entries()) {
      if (signal.aborted) throw new CancelledError('cancelled')
      if (i && finish?.aborted) {
        warn('Stopped early. Only the completed pages are included in these downloads.')
        break
      }
      progress(i, plan.length, `Reading page ${p.index + 1} (${i + 1} of ${plan.length})…`)
      const size = (await doc.getPage(p.index + 1)).getViewport({ scale: 1 })
      const actual = reducedDpi(size.width, size.height, opts.dpi)
      if (actual !== null) {
        if (!opts.fitOversized) throw new ValidationError('A page exceeds 16.7 megapixels. Choose a lower resolution, allow reduction or select a smaller page.')
        reduced.push(`page ${p.index + 1} (${actual} dpi)`)
      }
      const blob = await renderPageToBlob(doc, p.index, { dpi: opts.dpi, format: opts.format, quality: opts.format === 'image/jpeg' ? 0.9 : undefined }, signal)
      if (signal.aborted) throw new CancelledError('cancelled')
      out.push({ name: p.name, type: opts.format, bytes: blob })
    }
    if (reduced.length) warn(reducedMessage(reduced, opts.dpi))
    return out
  } finally {
    await doc.loadingTask.destroy() // PDFDocumentProxy has no destroy()
  }
}
export default def
