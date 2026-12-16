import { h } from '../../dom'
import { withBatchPdf } from '../../lib/batch-pdf'
import { buildTextDocument, readPageText } from '../../lib/page-text'
import { CancelledError } from '../../lib/errors'
import { outName } from '../../lib/names'
import { parsePageList } from '../../lib/pages'
import { warmRenderer } from '../../lib/render'
import { radioField } from '../../ui/fields'
import { pageSelect } from '../../ui/page-select'
import '../../ui/batch-thumbnails.css'
import type { ToolDef } from '../types'

// The text layer is read with pdf.js on the main thread (as PDF to images
// renders there); pdf-lib cannot extract text. Items are assembled into
// lines by the pure helper in page-text.ts.

export interface PdfToTextOptions { pages: string; markers: boolean }

const DETAIL_LIMIT = 200_000

const pageListText = (idx: number[]) => {
  const shown = idx.slice(0, 10).map(i => i + 1).join(', ')
  return idx.length > 10 ? `${shown} and ${idx.length - 10} more` : shown
}

const def: ToolDef<PdfToTextOptions> = {
  form({ files, signal }) {
    void warmRenderer().catch(() => {})
    const total = files[0]?.pageCount ?? 0
    const markers = radioField<'y' | 'n'>('Page headings', [['y', 'Add a heading before each page'], ['n', 'No headings']], 'y')
    const pages = pageSelect(files[0]!, { label: 'Pages', value: 'all', hint: 'Click pages above, or type all or a list like 1-3, 5.', signal, bounded: true })
    return {
      el: h('div', {},
        pages.el,
        markers.el,
        h('p', { class: 'hint' }, 'Only the PDF’s own text layer is saved. Scanned pages with no text layer come out empty — use Make searchable (OCR) on those first. Reading order follows the text positions, so multi-column pages may come out in an unexpected order.')),
      read: (pageCount?: number) => {
        parsePageList(pages.get(), pageCount ?? total) // throws ValidationError
        pages.hide?.()
        return { pages: pages.get(), markers: markers.get() === 'y' }
      },
    }
  },
  async run({ files, signal, progress, warn, detail }, opts) {
    const f = files[0]!
    const pages: { index: number; text: string }[] = []
    const empty: number[] = []
    await withBatchPdf(f.bytes, signal, async doc => {
      const chosen = parsePageList(opts.pages, doc.numPages)
      for (const [n, i] of chosen.entries()) {
        if (signal.aborted) throw new CancelledError('cancelled')
        const page = await doc.getPage(i + 1)
        let text: string
        try { text = await readPageText(page) } finally { page.cleanup() }
        if (signal.aborted) throw new CancelledError('cancelled')
        if (!text) empty.push(i)
        pages.push({ index: i, text })
        progress(n + 1, chosen.length, `Reading page ${i + 1}`)
      }
    })
    signal.throwIfAborted()
    const txt = buildTextDocument(pages, opts.markers)
    if (empty.length) warn(`No text was found on ${empty.length === 1 ? 'page' : 'pages'} ${pageListText(empty)}. Scanned pages need Make searchable (OCR) first.`)
    const chars = pages.reduce((n, p) => n + p.text.length, 0)
    if (detail && chars && chars <= DETAIL_LIMIT) {
      detail(h('details', { class: 'inspect-words' }, h('summary', {}, 'Show the text'),
        ...pages.map(p => h('div', {}, h('h3', {}, `Page ${p.index + 1}`), h('pre', {}, p.text || '(no text)')))))
    }
    return [{ name: outName(f.name, 'text', 'txt'), type: 'text/plain;charset=utf-8', bytes: new TextEncoder().encode(txt) }]
  },
}
export default def
