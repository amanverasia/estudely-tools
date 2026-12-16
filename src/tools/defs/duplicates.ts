import type { PDFDocumentProxy } from 'pdfjs-dist'
import { h } from '../../dom'
import { MissingResourceError, userMessage, ValidationError } from '../../lib/errors'
import { outName } from '../../lib/names'
import { checkCancelled, duplicateCandidate, matchCheckpoint, MAX_MATCH_PAGES, samePixels, type VisualKey, visualKey } from '../../lib/page-match'
import { pageSize, renderRaster, withPage } from '../../lib/page-match-render'
import { complement, formatList } from '../../lib/pages'
import { resourceFailureCount } from '../../lib/pdfjs-data'
import { openPdf, warmRenderer } from '../../lib/render'
import { type DuplicateMatch, duplicateReview } from '../../ui/duplicate-review'
import type { ToolDef } from '../types'

const MAX_SIDE = 1024
const NEED_SELECTION = 'Select at least one duplicate page to remove.'
const NEED_FILE = 'Select one PDF with at least two pages.'
const TOO_MANY = `Duplicate checks are limited to ${MAX_MATCH_PAGES} pages. Use Split PDF to check smaller sections.`

async function findMatches(doc: PDFDocumentProxy, signal: AbortSignal, progress: (page: number) => void) {
  const keys: VisualKey[] = []
  const matches: DuplicateMatch[] = []
  const checkpoint = matchCheckpoint(signal)
  for (let n = 1; n <= doc.numPages; n++) {
    await checkpoint()
    progress(n)
    const { raster, key } = await withPage(doc, n, signal, async page => {
      const raster = await renderRaster(page, MAX_SIDE, signal)
      return { raster, key: visualKey(raster, pageSize(page)) }
    })
    checkCancelled(signal)
    const candidate = duplicateCandidate(keys, key)
    keys.push(key)
    if (!candidate) continue
    const earlier = candidate.index + 1
    // Re-render only the suspected exact match. A hash collision can never
    // mark a page as exact, and at most two rasters are needed at a time.
    if (candidate.verify) {
      const other = await withPage(doc, earlier, signal, page => renderRaster(page, MAX_SIDE, signal))
      if (!samePixels(raster, other)) continue
    }
    matches.push({ earlier, later: n, exact: candidate.verify })
  }
  return matches.sort((a, b) => Number(b.exact) - Number(a.exact))
}

const def: ToolDef<{ indices: number[] }> = {
  form({ files, signal }) {
    const total = files[0]?.pageCount ?? 0
    const note = h('p', { role: 'status', 'aria-live': 'polite' })
    const bar = h('progress', { max: total, 'aria-label': 'Checking pages for duplicates', hidden: true })
    const action = h('button', { type: 'button', hidden: true })
    const el = h('div', {},
      h('p', { class: 'hint' }, `An exact match has the same page size and pixels at 72 dpi or less (${MAX_SIDE} pixels on the longest side at most). Fine details and hidden text can differ. Near duplicates are suggestions and can be wrong.`),
      note, bar, action)
    let checking = false
    let active: AbortController | undefined
    let review: ReturnType<typeof duplicateReview> | undefined
    signal.addEventListener('abort', () => { active?.abort(); review = undefined }, { once: true })

    async function scan() {
      if (signal.aborted || checking) return
      const ac = active = new AbortController()
      const failedBefore = resourceFailureCount()
      let doc: PDFDocumentProxy | undefined
      checking = true
      action.hidden = bar.hidden = false
      action.textContent = 'Stop checking'
      note.textContent = 'Checking for duplicate pages…'
      bar.value = 0
      try {
        doc = await openPdf(files[0]!.bytes, undefined, ac.signal)
        checkCancelled(ac.signal)
        if (doc.numPages !== total) throw new ValidationError('The page counts disagree. Please check the PDF before removing pages.')
        const matches = await findMatches(doc, ac.signal, n => {
          note.textContent = `Checking page ${n} of ${total}…`
          bar.value = n - 1
        })
        checkCancelled(ac.signal)
        if (resourceFailureCount() > failedBefore) throw new MissingResourceError()
        action.hidden = true
        if (!matches.length) {
          note.textContent = 'No duplicate pages found. There is nothing to remove.'
          return
        }
        const exact = matches.filter(m => m.exact).length
        note.textContent = `Exact rendered matches: ${exact}. Possible near duplicates: ${matches.length - exact}.`
        review = duplicateReview(doc, matches, MAX_SIDE, ac.signal)
        el.append(review.el)
        // The review borrows the open document for just-in-time previews.
        ac.signal.addEventListener('abort', () => { void doc!.loadingTask.destroy().catch(() => {}) }, { once: true })
      } catch (err) {
        if (signal.aborted) return
        note.textContent = ac.signal.aborted ? 'Duplicate check stopped.'
          : userMessage(resourceFailureCount() > failedBefore ? new MissingResourceError() : err)
        action.textContent = 'Check again'
        action.hidden = false
      } finally {
        if (doc && !review) void doc.loadingTask.destroy().catch(() => {})
        checking = false
        bar.hidden = true
      }
    }
    action.addEventListener('click', () => {
      if (checking) active?.abort()
      else void scan()
    })
    if (files.length !== 1 || total < 2) note.textContent = NEED_FILE
    else if (total > MAX_MATCH_PAGES) note.textContent = TOO_MANY
    else {
      void warmRenderer().catch(() => {})
      void scan()
    }
    return {
      el,
      read() {
        checkCancelled(signal)
        if (checking) throw new ValidationError('Wait for the duplicate check to finish.')
        if (!review) throw new ValidationError(note.textContent!)
        const indices = review.removed()
        if (!indices.length) throw new ValidationError(NEED_SELECTION)
        if (indices.length >= total) throw new ValidationError('Keep at least one page.')
        return { indices }
      },
    }
  },
  async run({ files, ops, signal, progress, warn }, { indices }) {
    checkCancelled(signal)
    const file = files[0]
    const total = file?.pageCount ?? 0
    if (!file || files.length !== 1 || total < 2) throw new ValidationError(NEED_FILE)
    if (!indices.length) throw new ValidationError(NEED_SELECTION)
    if (total > MAX_MATCH_PAGES) throw new ValidationError(TOO_MANY)
    if (indices.some(i => !Number.isInteger(i) || i < 0 || i >= total)) throw new ValidationError('Choose pages in this PDF.')
    const keep = complement(indices, total)
    if (!keep.length) throw new ValidationError('Keep at least one page.')
    progress(0, 1, 'Removing the selected pages…')
    const bytes = await ops.run('selectPages', [file.bytes, keep], signal)
    checkCancelled(signal)
    warn(`Removed ${indices.length === 1 ? 'page' : 'pages'} ${formatList(indices)}. Pages kept: ${keep.length}.`)
    return [{ name: outName(file.name, 'deduplicated', 'pdf'), type: 'application/pdf', bytes }]
  },
}
export default def
