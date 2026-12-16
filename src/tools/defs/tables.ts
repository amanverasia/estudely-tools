import { h } from '../../dom'
import { abortable } from '../../lib/abortable'
import { CancelledError, MissingResourceError, userMessage, ValidationError } from '../../lib/errors'
import { outName } from '../../lib/names'
import { resourceFailureCount } from '../../lib/pdfjs-data'
import { openPdf, renderPageImage, warmRenderer } from '../../lib/render'
import { extractTable, readTableText, tableCsv, type TableArea, type TableText } from '../../lib/table-extract'
import { numberField } from '../../ui/fields'
import { tablePreview } from '../../ui/table-preview'
import { tableRegion } from '../../ui/table-region'
import type { ToolDef } from '../types'
import './tables.css'

interface TableOptions { page: number; rows: string[][]; protect: boolean }
const SCANS = 'For a scan, use Make searchable (OCR) first, then open the searchable copy here and check the recognised text.'

const def: ToolDef<TableOptions> = {
  form({ files, signal }) {
    const file = files[0]!
    const total = file.pageCount!
    const previous = h('button', { type: 'button' }, 'Previous page')
    const next = h('button', { type: 'button' }, 'Next page')
    const jump = numberField('Page', { value: 1, min: 1, max: total })
    const pageError = h('span', { id: `${jump.input.id}-error`, hidden: true }, `Choose a whole page number from 1 to ${total}.`)
    jump.input.setAttribute('aria-errormessage', pageError.id)
    const retry = h('button', { type: 'button', hidden: true }, 'Retry page')
    const pageField = h('div', { class: 'table-jump' }, jump.el, h('span', {}, `of ${total}`))
    const nav = h('div', { class: 'table-nav' }, pageField, previous, next, retry, pageError)
    const status = h('p', { role: 'status', 'aria-live': 'polite' })
    const preview = tablePreview()
    const region = tableRegion(refresh, () => unavailable())
    const protect = h('input', { type: 'checkbox', checked: true })
    const el = h('div', { class: 'tables-tool' }, nav,
      h('p', { class: 'hint' }, 'Text comes from the PDF’s text layer, including hidden text. Rows are read top to bottom, cells left to right. Check merged cells, wrapped lines, rotated and right-to-left text.'),
      region.el, status, preview.el,
      h('label', { class: 'choice' }, protect, h('span', {}, 'Protect against spreadsheet formulas')),
      h('p', { class: 'hint' }, 'Adds an apostrophe before values starting with =, +, -, @, a tab or a line break, even after spaces. Negative numbers may appear as text. Without this, formulas can run when you open the CSV.'))

    let page = 1
    let source: TableText | undefined
    function refresh(area: TableArea, manual?: number[]): number[] {
      if (!source) return []
      try {
        const { rows, dividers } = extractTable(source, area, manual)
        if (!rows.length) {
          preview.clear()
          status.textContent = source.words.length
            ? `No text was found in this area. Try a larger area or Whole page. ${SCANS}`
            : `No text was found on this page. ${SCANS}`
        } else {
          preview.show(rows)
          const cols = dividers.length + 1
          status.textContent = `Page ${page} · ${rows.length} ${rows.length === 1 ? 'row' : 'rows'} × ${cols} ${cols === 1 ? 'column' : 'columns'}.`
        }
        return dividers
      } catch (err) {
        preview.clear()
        status.textContent = err instanceof ValidationError ? err.message : 'Could not build the preview. Try a smaller area.'
        return []
      }
    }

    let doc: Awaited<ReturnType<typeof openPdf>> | undefined
    let rendering = false
    let request: AbortController | undefined
    function clearPage() {
      request?.abort()
      source = undefined
      region.clear()
      preview.clear()
    }
    function dispose() {
      clearPage()
      void doc?.loadingTask.destroy().catch(() => {})
      doc = undefined
    }
    signal.addEventListener('abort', dispose, { once: true })
    function unavailable(err?: unknown) {
      if (signal.aborted) return
      clearPage()
      status.textContent = err instanceof ValidationError || err instanceof MissingResourceError
        ? userMessage(err) : 'Could not read this page. Try again or choose another page.'
      retry.hidden = false
    }

    // Keep a single document and never render two pages concurrently. On a
    // fast sequence of jumps the next iteration picks up only the latest one.
    async function render() {
      if (rendering || signal.aborted) return
      rendering = true
      try {
        doc ??= await openPdf(file.bytes, undefined, signal)
        if (signal.aborted) { dispose(); return }
        while (!signal.aborted) {
          request = new AbortController()
          const current = request.signal
          const target = page
          try {
            const pdfPage = await abortable(doc.getPage(target), current)
            if (current.aborted) continue
            try {
              const { width, height } = pdfPage.getViewport({ scale: 1 })
              const dpi = 72 * 1600 / Math.max(width, height)
              if (!(width > 0 && height > 0 && dpi > 0 && Number.isFinite(dpi))) { unavailable(); return }
              const image = await renderPageImage(doc, target - 1, { format: 'image/png', dpi }, current)
              if (current.aborted) continue
              const failures = resourceFailureCount()
              const text = await readTableText(pdfPage, current)
              if (current.aborted) continue
              if (resourceFailureCount() > failures) throw new MissingResourceError()
              source = text
              region.show(image, target)
              return
            } finally { pdfPage.cleanup() }
          } catch (err) {
            if (!current.aborted) { unavailable(err); return }
          }
        }
      } catch (err) { unavailable(err) } finally { request = undefined; rendering = false }
    }
    function show(n: number) {
      const valid = Number.isInteger(n) && n >= 1 && n <= total
      pageError.hidden = valid
      jump.input.setAttribute('aria-invalid', String(!valid))
      if (!valid) return
      jump.input.value = String(n)
      if (n === page && (source || rendering)) return
      page = n
      previous.disabled = n === 1
      next.disabled = n === total
      retry.hidden = true
      clearPage()
      status.textContent = `Preparing page ${n}…`
      void render()
    }
    previous.addEventListener('click', () => show(page - 1))
    next.addEventListener('click', () => show(page + 1))
    retry.addEventListener('click', () => show(page))
    jump.input.addEventListener('change', () => show(jump.get()))
    jump.input.addEventListener('keydown', e => {
      if (e.key === 'Enter') { e.preventDefault(); show(jump.get()) }
    })
    void warmRenderer().catch(() => {})
    show(1)

    return {
      el,
      read() {
        if (signal.aborted) throw new CancelledError()
        if (jump.get() !== page) throw new ValidationError(pageError.textContent!)
        if (region.dragging()) throw new ValidationError('Finish selecting the table area first.')
        if (preview.el.hidden) throw new ValidationError(status.textContent!)
        return { page, rows: preview.read(), protect: protect.checked }
      },
    }
  },
  async run({ files, signal, progress }, { page, rows, protect }) {
    if (signal.aborted) throw new CancelledError()
    progress(0, 1, 'Preparing CSV…')
    const bytes = new TextEncoder().encode(tableCsv(rows, protect))
    return [{ name: outName(files[0]!.name, `table-page-${page}`, 'csv'), type: 'text/csv;charset=utf-8', bytes }]
  },
}
export default def
