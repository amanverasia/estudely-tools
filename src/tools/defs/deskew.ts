import { h } from '../../dom'
import { abortable } from '../../lib/abortable'
import { withBatchPdf } from '../../lib/batch-pdf'
import { renderQueue } from '../../lib/batch-render'
import { CancelledError } from '../../lib/errors'
import { outName } from '../../lib/names'
import { parsePageList } from '../../lib/pages'
import type { PageReplacement } from '../../lib/pdf-replace-pages'
import { openPdf, renderPagePixels, warmRenderer } from '../../lib/render'
import { encodeImage } from '../../lib/scan-image'
import type { ScanLook, ScanOptions } from '../../lib/scan-pixels'
import type { ScanAdjustments } from '../../lib/scan-tones'
import { radioField } from '../../ui/fields'
import { pageSelect } from '../../ui/page-select'
import '../../ui/batch-thumbnails.css'
import { SCAN_PREVIEW_DIM, scanPreview } from '../../ui/scan-preview'
import type { WorkerFormTool } from '../types'

// Deskew scans. Each chosen page is rendered in this tab, its tilt is
// measured from the text lines (scan-pixels estimateTilt), and the page is
// straightened — optionally with the greyscale/black-and-white clean-up.
// Pages that need nothing are copied across untouched (rebuild in
// pdf-replace-pages.ts), so their text stays selectable. A page that is
// saved again as a picture no longer has selectable text: honest copy below.

export interface DeskewOptions extends ScanAdjustments { pages: string; reach: 'small' | 'skewed' | 'any'; look: 'asis' | 'grey' | 'bw' }

export const DESKEW_DPI = 300
export const HONEST = 'Straightening, cleaning or adjusting a page saves it as a picture. Its text can no longer be selected. Text stays selectable on untouched pages. The angle is estimated from lines of text or drawings. Check pages without clear horizontal lines.'
export const ALREADY_STRAIGHT = 'Every page checked already looked straight, so the PDF is offered unchanged.'

const REACH: Record<DeskewOptions['reach'], { maxTiltDeg: number; quarters: boolean }> = {
  small: { maxTiltDeg: 5, quarters: false },
  skewed: { maxTiltDeg: 20, quarters: false },
  any: { maxTiltDeg: 45, quarters: true },
}
const LOOK: Record<DeskewOptions['look'], { look: ScanLook; cleanup: boolean }> = {
  asis: { look: 'colour', cleanup: false },
  grey: { look: 'grey', cleanup: true },
  bw: { look: 'bw', cleanup: true },
}

const oneDecimal = (n: number) => {
  const v = Math.round(Math.abs(n) * 10) / 10
  return Number.isInteger(v) ? String(v) : v.toFixed(1)
}
export const STRAIGHTENED = (pages: number[]) => `Straightened ${pages.length === 1 ? 'page' : 'pages'} ${pages.slice(0, 10).join(', ')}${pages.length > 10 ? ` and ${pages.length - 10} more` : ''}.`

interface PageReport { page: number; tiltDeg: number; replaced: boolean }

function settings(opts: DeskewOptions): ScanOptions {
  return {
    kind: 'deskew', ...REACH[opts.reach], ...LOOK[opts.look],
    brightness: opts.brightness, contrast: opts.contrast, shadowRemoval: opts.shadowRemoval,
  }
}

// The selection grid can stay open while the scan preview changes pages.
// Drain the short-lived preview separately so it never waits on the grid.
const withScanRenderer = renderQueue()

async function previewPage(bytes: Uint8Array, index: number, signal: AbortSignal) {
  const doc = await openPdf(bytes, undefined, signal)
  try {
    const page = await abortable(doc.getPage(index + 1), signal)
    const { width, height } = page.getViewport({ scale: 1 })
    const dpi = Math.min(DESKEW_DPI, SCAN_PREVIEW_DIM * 72 / Math.max(width, height))
    return (await renderPagePixels(doc, index, dpi, signal)).pixels
  } finally {
    await doc.loadingTask.destroy()
  }
}

const def: WorkerFormTool<DeskewOptions> = {
  form({ files, signal, ops }) {
    void warmRenderer().catch(() => {})
    const total = files[0]?.pageCount ?? 0
    const pages = pageSelect(files[0]!, { label: 'Pages to straighten', value: 'all', hint: 'Click pages above, or type all or a list like 1-3, 5.', signal, bounded: true })
    const reach = radioField<DeskewOptions['reach']>('How crooked might they be?', [['small', 'Nearly straight (up to 5°)'], ['skewed', 'Crooked scans (up to 20°)'], ['any', 'In any direction']], 'skewed',
      '“In any direction” also tries pages turned on their side. Upside-down pages are left for Rotate pages.')
    const look = radioField<DeskewOptions['look']>('Finish', [['asis', 'Straighten only'], ['grey', 'Straighten, then greyscale clean-up'], ['bw', 'Straighten, then black and white']], 'asis',
      'Greyscale and black-and-white finishes whiten the paper and remove specks. “Straighten only” keeps colour. Adjustments below apply to any finish.')
    let selected: number[] = [], current = 0
    function read(): DeskewOptions {
      return { pages: pages.get(), reach: reach.get(), look: look.get(), ...preview.adjustments() }
    }
    const preview = scanPreview({ ops, signal }, { item: 'page', move: by => show(current + by), options: () => settings(read()) })
    function show(i: number) {
      const index = selected[i]
      if (index === undefined) { preview.clear('Select pages to preview.'); return }
      current = i
      void preview.show(`Page ${index + 1} of ${total}`, i > 0, i + 1 < selected.length,
        stop => withScanRenderer(stop, () => previewPage(files[0]!.bytes, index, stop)))
    }
    function updateSelection() {
      try { selected = parsePageList(pages.get(), total) } catch { selected = [] }
      show(0)
    }
    pages.input.addEventListener('input', updateSelection, { signal })
    reach.onChange(preview.refresh)
    look.onChange(preview.refresh)
    updateSelection()
    return {
      el: h('div', {}, pages.el, reach.el, look.el, preview.el, h('p', { class: 'hint' }, HONEST)),
      read: () => { parsePageList(pages.get(), total); pages.hide?.(); return read() },
    }
  },

  async run({ files, ops, signal, progress, warn, detail }, opts) {
    const f = files[0]!
    const scan = settings(opts)
    if (signal.aborted) throw new CancelledError()
    const replacements: PageReplacement[] = []
    const reports: PageReport[] = []
    await withScanRenderer(signal, () => withBatchPdf(f.bytes, signal, async doc => {
      const chosen = parsePageList(opts.pages ?? 'all', doc.numPages)
      for (const [n, i] of chosen.entries()) {
        if (signal.aborted) throw new CancelledError('cancelled')
        progress(n, chosen.length, `Checking page ${i + 1}${chosen.length > 1 ? ` (${n + 1} of ${chosen.length})` : ''}…`)
        const { pixels, actualDpi } = await renderPagePixels(doc, i, DESKEW_DPI, signal)
        const finished = await ops.run('processScan', [pixels, scan], signal, { transfer: [pixels.data.buffer] })
        if (!finished) {
          reports.push({ page: i + 1, tiltDeg: 0, replaced: false })
          continue
        }
        if (signal.aborted) throw new CancelledError('cancelled')
        progress(n, chosen.length, `Straightening page ${i + 1}…`)
        const type = opts.look === 'bw' ? 'image/png' : 'image/jpeg'
        const blob = await encodeImage(finished, type, type === 'image/jpeg' ? 0.92 : undefined)
        if (signal.aborted) throw new CancelledError()
        replacements.push({
          index: i,
          bytes: new Uint8Array(await blob.arrayBuffer()),
          type,
          widthPx: finished.width,
          heightPx: finished.height,
          dpi: actualDpi * finished.scale,
        })
        reports.push({ page: i + 1, tiltDeg: finished.tiltDeg, replaced: true })
      }
    }))
    if (signal.aborted) throw new CancelledError('cancelled')
    if (!replacements.length) {
      warn(ALREADY_STRAIGHT)
      return [{ name: outName(f.name, '', 'pdf'), type: 'application/pdf', bytes: f.bytes.slice() }]
    }
    progress(reports.length, reports.length, 'Building PDF…')
    const bytes = await ops.run('rebuildWithPageImages', [f.bytes, replacements], signal, { transfer: replacements.map(r => r.bytes.buffer) })
    const turned = reports.filter(r => r.tiltDeg !== 0)
    if (turned.length) warn(STRAIGHTENED(turned.map(r => r.page)))
    if (detail) {
      detail(h('details', { class: 'scan-report' }, h('summary', {}, 'Show what was done, page by page'),
        h('ul', {}, ...reports.map(r => h('li', {},
          r.tiltDeg !== 0
            ? `Page ${r.page}: straightened by ${oneDecimal(r.tiltDeg)}°.`
            : r.replaced ? `Page ${r.page}: already straight; finish applied.` : `Page ${r.page}: already straight; kept as it was.`)))))
    }
    return [{ name: outName(f.name, 'deskewed', 'pdf'), type: 'application/pdf', bytes }]
  },
}
export default def
