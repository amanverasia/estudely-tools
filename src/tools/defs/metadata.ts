import { h } from '../../dom'
import type { MetadataEdit, MetadataInfo } from '../../lib/document-tools'
import { ValidationError } from '../../lib/errors'
import { outName } from '../../lib/names'
import { textField } from '../../ui/fields'
import type { WorkerFormTool } from '../types'

// Edits the classic Info dictionary entries. The current values are read
// in the worker to pre-fill the boxes; the write
// itself runs in the ops worker. XMP document information, which many
// viewers read first, is not changed here and the run says so when present.

export interface MetadataOptions { fields: MetadataEdit; hasXmp: boolean }

const KEYS = [
  ['title', 'Title'],
  ['author', 'Author'],
  ['subject', 'Subject'],
  ['keywords', 'Keywords'],
  ['creator', 'Creator'],
  ['producer', 'Producer'],
] as const satisfies readonly (readonly [keyof MetadataEdit, string])[]

const def: WorkerFormTool<MetadataOptions> = {
  form({ files, signal, ops }) {
    const inputs = KEYS.map(([k, label]) => ({ k, f: textField(label) }))
    for (const { f } of inputs) f.input.disabled = true
    let current: MetadataInfo | undefined
    const note = h('p', { class: 'hint', 'aria-live': 'polite' }, files[0] ? 'Reading the current information…' : '')
    if (files[0]) {
      void ops.run('readMetadata', [files[0].bytes], signal)
        .then(m => {
          if (signal.aborted) return
          current = m
          for (const { k, f } of inputs) {
            f.input.value = m[k] ?? ''
            f.input.disabled = false
          }
          note.textContent = m.hasXmp
            ? 'This PDF also carries XMP document information, which this tool does not change; some viewers read XMP first and may still show the old values.'
            : ''
        })
        .catch(() => {
          if (!signal.aborted) note.textContent = 'The current information could not be read. Try selecting the PDF again.'
        })
    }
    return {
      el: h('div', {}, ...inputs.map(i => i.f.el), note,
        h('p', { class: 'hint' }, 'Leave a box empty to remove that entry. The modification date is set to now; the creation date is kept.')),
      read() {
        if (!current) throw new ValidationError(note.textContent!)
        const fields: MetadataEdit = {}
        for (const { k, f } of inputs) {
          if (f.get() !== (current[k] ?? '')) fields[k] = f.get().trim()
        }
        return { fields, hasXmp: current.hasXmp }
      },
    }
  },
  async run({ files, ops, signal, progress, warn }, opts) {
    const f = files[0]!
    if (!Object.keys(opts.fields).length) {
      warn('Nothing changed, so the original PDF is offered unchanged.')
      return [{ name: outName(f.name, '', 'pdf'), type: 'application/pdf', bytes: f.bytes.slice() }]
    }
    progress(0, 0, 'Saving the new information…')
    const bytes = await ops.run('editMetadata', [f.bytes, opts.fields], signal)
    if (opts.hasXmp) warn('This PDF also carries XMP document information, which was not changed. Some viewers read XMP first and may still show the old values.')
    return [{ name: outName(f.name, 'metadata', 'pdf'), type: 'application/pdf', bytes }]
  },
}
export default def
