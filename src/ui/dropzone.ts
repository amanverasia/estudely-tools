import { h } from '../dom'
import { SELECT_LABEL } from '../copy'
import { isImage, isPdf, isSupported } from '../lib/file-kind'
import type { ToolMeta } from '../tools/types'
import { icon } from './icon'

// A <label> wrapping a visually hidden file input: the input is the focusable,
// keyboard-operable control, and :focus-within draws the ring on the label.
export function dropzone(o: { accept: ToolMeta['accept'] | 'any'; multiple: boolean; label?: string; hint?: string; onFiles(files: File[]): void; status: { error(msg: string): void }; onSkipped?(message: string): void }) {
  // 'any' (home page) takes everything: the caller classifies and reports skips.
  const ok = o.accept === 'pdf' ? isPdf : o.accept === 'image' ? isImage : o.accept === 'mixed' ? isSupported : () => true
  const input = h('input', { type: 'file', class: 'sr-only', accept: o.accept === 'any' ? undefined : o.accept === 'pdf' ? 'application/pdf,.pdf' : o.accept === 'image' ? 'image/*' : 'application/pdf,.pdf,image/*', multiple: o.multiple })
  const idleHint = o.hint ?? (o.accept === 'mixed' ? 'or drop PDFs and images here, in any order' : o.multiple ? 'or drop them here' : 'or drop it here')
  const hint = h('span', { class: 'drop-hint' }, idleHint)
  const label = h('span', {}, o.label ?? SELECT_LABEL)
  const el = h('label', { class: 'drop' },
    h('strong', {}, icon('files'), label),
    hint,
    input)
  const take = (list: FileList | File[] | null) => {
    if (input.disabled) return
    const files = Array.from(list ?? [])
    const good = files.filter(ok)
    const skipped = files.length - good.length
    // Count only: file names never go into messages.
    const expected = o.accept === 'mixed' ? 'a PDF or an image' : o.accept === 'pdf' ? 'a PDF' : 'an image'
    const message = skipped ? `${skipped} file${skipped === 1 ? '' : 's'} skipped (not ${expected}).` : ''
    if (o.onSkipped) o.onSkipped(message) // an empty message clears the note from the last drop
    else if (message) o.status.error(message)
    if (good.length) o.onFiles(good)
  }
  input.addEventListener('change', () => { take(input.files); input.value = '' })
  el.addEventListener('dragover', e => { e.preventDefault(); if (!input.disabled) el.dataset.over = 'true' })
  el.addEventListener('dragleave', () => { el.dataset.over = 'false' })
  el.addEventListener('dragend', () => { el.dataset.over = 'false' })
  el.addEventListener('drop', e => { e.preventDefault(); el.dataset.over = 'false'; take(e.dataTransfer?.files ?? null) })
  // Locked while a run is in progress so the input set cannot change under it.
  const setDisabled = (d: boolean, why = 'Unavailable while a task is running') => {
    input.disabled = d
    el.dataset.disabled = String(d)
    hint.textContent = d ? why : idleHint
  }
  return { el, input, label, setDisabled, take }
}
