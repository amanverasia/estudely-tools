import { h } from '../../dom'
import type { ToolDef } from '../types'
import { radioField } from '../../ui/fields'
import { outName, uniqueNames } from '../../lib/names'
import type { SplitBookmarksOptions } from '../../lib/page-workspace'

function titleSuffix(title: string, from: number, to: number): string {
  const cleaned = title.replace(/[\u0000-\u001f\u007f<>:"|?*\\/]+/g, ' ').trim().replace(/\s+/g, '-').slice(0, 40).replace(/-+$/, '')
  return cleaned || `pages-${from + 1}-${to + 1}`
}

const def: ToolDef<SplitBookmarksOptions> = {
  form({ files }) {
    const f = files[0]!
    const level = radioField<'top' | 'all'>('Split at', [['top', 'Top-level bookmarks'], ['all', 'Every bookmark, including nested ones']], 'top',
      'Each part runs from its bookmark to the page before the next bookmark. Pages before the first bookmark go into the first part.')
    const note = h('p', { class: 'hint' }, `This PDF has ${f.pageCount} pages. The parts are named after their bookmarks. This needs at least two bookmarks on different pages, which Run checks.`)
    return {
      el: h('div', {}, level.el, note),
      read: () => ({ level: level.get() }),
    }
  },
  async run({ files, ops, signal, progress }, opts) {
    const f = files[0]!
    progress(0, 1, 'Reading bookmarks…')
    const parts = await ops.run('splitByBookmarks', [f.bytes, opts], signal)
    progress(parts.length, parts.length, `Wrote ${parts.length} files…`)
    const names = uniqueNames(parts.map(p => outName(f.name, titleSuffix(p.title, p.from, p.to), 'pdf')))
    return parts.map((p, i) => ({
      name: names[i]!,
      type: 'application/pdf',
      bytes: p.bytes,
    }))
  },
}
export default def
