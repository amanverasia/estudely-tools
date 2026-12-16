import { h } from '../../dom'
import type { ToolDef } from '../types'
import { numberField, radioField, textField } from '../../ui/fields'
import { chunks, formatRange, splitAfter } from '../../lib/pages'
import { ValidationError } from '../../lib/errors'
import { outName } from '../../lib/names'

const MAX_FILES = 500

type Mode = 'every' | 'chunk' | 'after'

function parseCuts(spec: string): number[] {
  const parts = spec.split(',').map(s => s.trim()).filter(Boolean)
  if (!parts.length) throw new ValidationError('Enter the pages to split after, for example 3, 7.')
  return parts.map(p => {
    if (!/^\d+$/.test(p)) throw new ValidationError(`"${p}" isn't a page number. Use numbers like 3, 7.`)
    return Number(p)
  })
}

const def: ToolDef<{ groups: number[][] }> = {
  form({ files }) {
    const f = files[0]!
    const n = f.pageCount!
    const mode = radioField<Mode>('Split', [['every', 'Every page'], ['chunk', 'Every N pages'], ['after', 'After specific pages']], 'every')
    const size = numberField('Pages per file', { value: 2, min: 1 })
    const cuts = textField('Split after pages', { placeholder: 'e.g. 3, 7', hint: `This PDF has ${n} pages.` })
    // Shown as soon as the choice is known, not only when Run is pressed.
    const warn = h('p', { class: 'notice', hidden: true, 'aria-live': 'polite' })
    const plan = () => {
      const m = mode.get()
      const groups = m === 'every' ? chunks(1, n) : m === 'chunk' ? chunks(size.get(), n) : splitAfter(parseCuts(cuts.get()), n)
      if (groups.length > MAX_FILES) throw new ValidationError(`That would make more than ${MAX_FILES} files. This file has ${n} pages; choose more pages per file.`)
      if (groups.length === 1) {
        throw new ValidationError(n === 1 ? 'This file has 1 page, so there is nothing to split.'
          : m === 'after' ? `That leaves the PDF in one piece. This file has ${n} pages; split after a page from 1 to ${n - 1}.`
          : `That leaves the PDF in one piece. This file has ${n} pages; choose fewer than ${n} pages per file.`)
      }
      return groups
    }
    const sync = () => {
      size.el.hidden = mode.get() !== 'chunk'; cuts.el.hidden = mode.get() !== 'after'
      let msg = ''
      // Only the limits are previewed; a half-typed list is reported by Run.
      if (mode.get() !== 'after' || cuts.get().trim()) try { plan() } catch (err) { if (err instanceof ValidationError && /500 files|nothing to split|one piece/.test(err.message)) msg = err.message }
      warn.textContent = msg; warn.hidden = !msg
    }
    mode.onChange(sync)
    size.input.addEventListener('input', sync)
    cuts.input.addEventListener('input', sync)
    sync()
    return { el: h('div', {}, mode.el, size.el, cuts.el, warn), read: () => ({ groups: plan() }) }
  },
  async run({ files, ops, signal, progress }, { groups }) {
    const f = files[0]!
    progress(0, groups.length, `Splitting into ${groups.length} files…`)
    const parts = await ops.run('splitPdf', [f.bytes, groups], signal, { onProgress: (done, total) => progress(done, total, `Wrote ${done} of ${total} files…`) })
    return parts.map((bytes, i) => ({ name: outName(f.name, `pages-${formatRange(groups[i]!)}`, 'pdf'), type: 'application/pdf', bytes }))
  },
}
export default def
