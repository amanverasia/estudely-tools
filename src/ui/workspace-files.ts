import type { InputFile, OutputFile } from '../job/task'
import { MiB } from '../lib/file-limits'
import { carryRules, handoffRules, setHandoffRules } from '../lib/handoff'
import { leafName } from '../lib/names'
import type { Item } from '../tools/catalog'
import { continueWith } from './continue'

export const maxFiles = 24
export const maxMiB = 64
type Source = Item['id']
type Original = File | InputFile

export interface KeptFile extends Omit<OutputFile, 'url'> {
  id: number
  source: Source
  original: boolean
  run: number
  index: number
  total: number
}

// Identity, not the name or a digest: a second run can legitimately have the
// same names. Weak keys never keep an input, result object or batch alive.
export class WorkspaceFiles {
  items: KeptFile[] = []
  selected = new Set<number>()
  private ids = new WeakMap<object, number>()
  private sequence = 0

  private id(key: object) {
    if (!this.ids.has(key)) this.ids.set(key, ++this.sequence)
    return this.ids.get(key)!
  }

  get bytes() { return this.items.reduce((sum, f) => sum + f.size, 0) }
  get selection() { return this.items.filter(f => this.selected.has(f.id)) }

  keep(source: Source, inputs: Original[], outputs: OutputFile[], chosen: OutputFile[], lockedInput: boolean) {
    if (!chosen.length || inputs.length + chosen.length > maxFiles) return false
    const files = new Set([...inputs, ...chosen])
    if ([...files].some(f => handoffRules('blob' in f ? f.blob : f)?.privateCode)) return false
    const kept = new Set(this.items.map(f => f.id))
    const added = [...files].filter(f => !kept.has(this.id(f)))
    // Check the entire addition before copying even one PDF input. Never
    // evict an earlier version or keep just part of an oversized selection.
    const bytes = added.reduce((sum, f) => sum + ('blob' in f ? f.blob.size : f instanceof File ? f.size : f.bytes.byteLength), this.bytes)
    if (this.items.length + added.length > maxFiles || bytes > maxMiB * MiB) return false

    const run = this.id(outputs)
    const additions = added.map(file => {
      const original = !('blob' in file)
      const blob = !original ? file.blob : file instanceof File ? file.slice(0, file.size, file.type)
        : new Blob([file.bytes as BlobPart], { type: file.type })
      if (original) {
        carryRules(file, blob)
        if (source === 'encoding') setHandoffRules(blob, { ...handoffRules(file), binaryText: true })
      }
      return {
        id: this.id(file), name: leafName(file.name), type: file.type, blob, size: blob.size,
        protected: original ? lockedInput : source === 'protect' || file.protected,
        source, original, run, index: original ? -1 : outputs.indexOf(file), total: outputs.length,
      }
    })
    this.items.push(...additions)
    // Keep parts in their original order even when saved across several clicks.
    this.items.sort((a, b) => a.run - b.run || a.index - b.index)
    this.selected.clear()
    for (const file of chosen) {
      const id = this.id(file)
      this.items.find(f => f.id === id)!.name = leafName(file.name)
      this.selected.add(id)
    }
    return true
  }

  remove(id: number) {
    this.selected.delete(id)
    this.items = this.items.filter(f => f.id !== id)
  }

  clear() {
    this.items = []
    this.selected.clear()
    this.ids = new WeakMap()
    this.sequence = 0
  }
}

export function workspaceChoices(selected: KeptFile[]) {
  // An OCR sidecar is for preview/download, not an input to the next step.
  const files = selected.filter(f => f.original || f.source !== 'ocr' || f.type === 'application/pdf')
  const first = files[0]
  if (!first || (files.some(f => f.protected) && !files.every(f => f.protected))) return null
  const part = files.find(f => !f.original && f.source === 'split-file')
  const partial = !!part && (part.total !== files.length || files.some(f => f.original || f.run !== part.run))
  // Originals and mixed runs have no single producing tool to exclude.
  // Lorem takes no input, so it is neutral in continueWith's target filter.
  const source = part ? 'split-file' : files.some(f => f.source === 'encoding') ? 'encoding'
    : files.every(f => !f.original && f.source === first.source) ? first.source : 'lorem'
  const choices = continueWith(source, files.map(f => ({
    ...f, url: '',
    // The original of an encoding conversion may itself be non-UTF-8.
    type: f.original && f.source === 'encoding' ? 'application/octet-stream' : f.type,
  })), partial)
  if (partial) choices?.querySelector('.hint')?.replaceChildren('Select all parts from one split to rejoin them.')
  return choices
}
