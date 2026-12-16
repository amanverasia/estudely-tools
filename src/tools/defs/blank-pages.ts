import { h } from '../../dom'
import type { WorkerFormTool } from '../types'
import { ValidationError } from '../../lib/errors'
import { pageSelect } from '../../ui/page-select'
import { formatList, parsePageList } from '../../lib/pages'
import { outName } from '../../lib/names'

const def: WorkerFormTool<{ indices: number[] }> = {
  form({ files, signal, ops }) {
    const f = files[0]!
    const n = f.pageCount!
    const pages = pageSelect(f, {
      label: 'Blank pages to remove',
      hint: 'Review the selection before pressing Run. Deselect any pages you want to keep, or type a shorter list. Pages with text, pictures, drawings or notes are kept, including white scans.',
      signal,
    })
    const note = h('p', { role: 'status' }, 'Checking pages for content…')
    pages.el.hidden = true
    let candidates: Set<number> | undefined
    void ops.run('findBlankPages', [f.bytes], signal).then(indices => {
      if (signal.aborted) return
      candidates = new Set(indices)
      note.textContent = indices.length
        ? `Likely blank ${indices.length === 1 ? 'page' : 'pages'}: ${formatList(indices)}.`
        : 'No blank pages found. The original PDF is unchanged.'
      if (!indices.length) return
      pages.input.value = formatList(indices)
      pages.input.dispatchEvent(new Event('input'))
      pages.el.hidden = false
    }).catch(() => {
      if (!signal.aborted) note.textContent = 'The pages could not be checked. Try selecting the PDF again.'
    })
    return {
      el: h('div', {}, note, pages.el),
      read() {
        if (!candidates?.size) throw new ValidationError(note.textContent!)
        const indices = parsePageList(pages.get(), n)
        if (indices.some(i => !candidates!.has(i))) throw new ValidationError('Choose only pages marked as likely blank.')
        return { indices }
      },
    }
  },
  async run({ files, ops, signal, progress, warn }, { indices }) {
    const f = files[0]!
    progress(0, 1, 'Checking pages for content…')
    const { bytes, removed } = await ops.run('removeBlankPages', [f.bytes, { indices }], signal)
    if (removed.length) warn(`Removed ${removed.length} blank ${removed.length === 1 ? 'page' : 'pages'}: page ${formatList(removed.map(p => p - 1))}.`)
    else warn('No blank pages found among the pages checked, so the PDF is unchanged.')
    return [{ name: outName(f.name, 'edited', 'pdf'), type: 'application/pdf', bytes }]
  },
}
export default def
