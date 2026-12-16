import { h } from '../../dom'
import type { ToolDef } from '../types'
import { textField } from '../../ui/fields'
import { pageGrid } from '../../ui/page-grid'
import { parsePageList } from '../../lib/pages'
import { ValidationError } from '../../lib/errors'
import { outName } from '../../lib/names'

const def: ToolDef<{ order: number[] }> = {
  form({ files, signal }) {
    const f = files[0]!
    const n = f.pageCount!
    const grid = pageGrid(f, { mode: 'order', signal })
    const many = n > 30 ? h('p', { class: 'hint' }, 'With this many pages it is quicker to type the new order below. In the grid, use the arrow keys to move between pages.') : null
    const typed = textField('Or type the new order', { placeholder: 'e.g. 3,1,2', hint: 'If this is filled in, it is used instead of the page order above.' })
    const note = h('p', { class: 'hint', 'aria-live': 'polite' })
    typed.input.addEventListener('input', () => { note.textContent = typed.get().trim() ? 'The typed order will be used, not the page order above. Clear this box to use the page order.' : '' })
    return {
      el: h('div', {}, many, grid.el, typed.el, note),
      read() {
        if (!typed.get().trim()) return { order: grid.order() }
        const repeated = new Set<number>()
        const order = parsePageList(typed.get(), n, p => repeated.add(p))
        if (repeated.size || order.length !== n) {
          const listed = new Set(order)
          const missing = Array.from({ length: n }, (_, i) => i).filter(i => !listed.has(i)).map(i => i + 1)
          const list = (pages: number[]) => pages.slice(0, 5).join(', ') + (pages.length > 5 ? ` and ${pages.length - 5} more` : '')
          const parts: string[] = []
          if (repeated.size) parts.push(`page ${list([...repeated])} listed more than once`)
          if (missing.length) parts.push(`page ${list(missing)} missing`)
          throw new ValidationError(`List every page exactly once (this PDF has ${n}). ${parts.join(', ')}.`)
        }
        return { order }
      },
    }
  },
  async run({ files, ops, signal }, { order }) {
    const f = files[0]!
    const bytes = await ops.run('selectPages', [f.bytes, order], signal)
    return [{ name: outName(f.name, 'reordered', 'pdf'), type: 'application/pdf', bytes }]
  },
}
export default def
