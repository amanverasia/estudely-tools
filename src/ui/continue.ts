import { h } from '../dom'
import type { InputFile, OutputFile } from '../job/task'
import { carryRules, type HandoffRules, handoffRules, setHandoffRules, setPending } from '../lib/handoff'
import { isImage, isPdf, isSupported } from '../lib/file-kind'
import { accepts, isText, type Item, utilities } from '../tools/catalog'
import { nextTools } from '../tools/registry'
import { isCsvReady } from '../utilities/json-workbench-handoff'

type Id = Item['id']

// Run once for the whole result, before the visitor can rename or uncheck
// files. Code payloads can survive even a change of format (e.g. PNG → PDF).
export function recordHandoffs(source: Id, inputs: (File | InputFile)[], outputs: OutputFile[]) {
  const incoming = inputs.map(handoffRules)
  const privateCode = source === 'wifi-qr' || source === 'read-qr' || incoming.some(r => r?.privateCode)
  const preservesBytes = ['split-file', 'join-files', 'file-lock', 'zip', 'unzip'].includes(source) ||
    (source === 'chains' && outputs[0]?.type === 'application/zip')
  const binaryText = preservesBytes && incoming.some(r => r?.binaryText)
  const json = preservesBytes && incoming.some(r => r?.jsonRecords !== undefined)
  const group = Symbol()
  for (const [index, file] of outputs.entries()) {
    const rules: HandoffRules = { ...handoffRules(file.blob) }
    if (privateCode) rules.privateCode = true
    if (binaryText || (source === 'encoding' && file.type === 'application/octet-stream')) rules.binaryText = true
    if (source === 'json-workbench') rules.jsonRecords = isCsvReady(file.blob)
    // Only an exact one-to-one rename retains the positive shape check.
    else if (json) rules.jsonRecords = false
    if (source === 'split-file') rules.part = { group, index, total: outputs.length }
    if (Object.keys(rules).length) setHandoffRules(file.blob, rules)
  }
}

// These are preferences, never a way around a destination's input rules.
const followUps: Partial<Record<Id, Id[]>> = {
  'fill-forms': ['flatten', 'compress', 'protect'],
  'photo-scan': ['ocr', 'deskew', 'compress'],
  deskew: ['ocr'],
  ocr: ['search', 'pdf-to-text', 'compress'],
  'pdf-to-text': ['unwrap', 'whitespace', 'word-count'],
  'image-to-text': ['whitespace', 'unwrap', 'word-count'],
  'split-file': ['join-files'],
  'pdf-to-images': ['resize-image', 'compress-image', 'zip'],
  'extract-images': ['images-to-pdf', 'bulk-images'],
  'form-photo': ['check-photo', 'passport', 'photo-sheets'],
  'exam-pack': ['packet', 'submission', 'zip'],
  'csv-editor': ['chart', 'stats', 'clean-csv'],
  'json-workbench': ['csv-json'],
  'clean-csv': ['chart', 'stats', 'csv-editor'],
  'crop-image': ['resize-image', 'target-size'],
  'make-qr': ['read-qr', 'images-to-pdf'],
  'bulk-qr': ['images-to-pdf', 'zip'],
}

function preferred(files: OutputFile[]): Id[] {
  if (files.every(isPdf)) return files.length > 1
    ? ['merge', 'rotate', 'compress', 'protect']
    : ['compress', 'page-numbers', 'protect', 'organise']
  if (files.every(isImage)) return ['compress-image', 'resize-image', 'images-to-pdf', 'convert-image']
  if (files.every(f => f.type.startsWith('text/csv') || /\.csv$/i.test(f.name))) return ['clean-csv', 'chart', 'stats', 'csv-json']
  if (files.every(f => f.type === 'application/json')) return ['json-workbench', 'word-count', 'zip']
  if (files.every(isText)) return ['word-count', 'whitespace', 'text-pdf', 'make-qr']
  if (files.every(isSupported)) return ['submission', 'workflows', 'zip']
  return ['browse-zip', 'unzip', 'zip', 'rename', 'checksum']
}

export function continueWith(source: Id, outputs: OutputFile[], partial = false) {
  const files = source === 'ocr' ? outputs.filter(o => o.type === 'application/pdf') : outputs
  if (!files.length) return null
  const locked = source === 'protect' || files.some(f => f.protected)
  const targets = nextTools(source, files)
  // The text editor reads UTF-8. Text encoding also writes UTF-16 and
  // Windows-1252 as binary downloads, even though they use a .txt suffix.
  const restrictions = files.map(f => handoffRules(f.blob))
  const binaryText = restrictions.some(r => r?.binaryText) || (source === 'encoding' && files.some(f => f.type === 'application/octet-stream'))
  const json = source === 'json-workbench' || restrictions.some(r => r?.jsonRecords !== undefined)
  const part = restrictions.find(r => r?.part)?.part
  const incomplete = part && (part.total !== files.length || restrictions.some((r, i) => r?.part?.group !== part.group || r.part.index !== i))
  const extra = locked ? [] : utilities.filter(t => {
    if (t.id === source) return false
    if (t.id === 'join-files' && (incomplete || (source === 'split-file' && partial))) return false
    if (binaryText && (t.input === 'text' || t.id === 'chains')) return false
    // The converter expects an array of flat records. The workbench checks
    // structure and number precision while parsing, before names can change.
    if (json && t.id !== 'json-workbench' && (t.category === 'data' || t.id === 'bulk-qr'))
      return t.id === 'csv-json' && files.every(f => handoffRules(f.blob)?.jsonRecords ?? isCsvReady(f.blob)) && accepts(t, files)
    return accepts(t, files)
  })
  const available = new Map([...targets, ...extra].map(t => [t.id, t]))
  if (!available.size) return null

  const top: Item[] = []
  for (const id of [...(followUps[source] ?? []), ...preferred(files), ...available.keys()]) {
    const tool = available.get(id)
    if (!tool) continue
    top.push(tool)
    available.delete(id)
    if (top.length === 3) break
  }

  function pick(e: MouseEvent) {
    if (!e.defaultPrevented && e.button === 0 && !e.ctrlKey && !e.metaKey && !e.shiftKey && !e.altKey)
      setPending(files.map(o => carryRules(o.blob, new File([o.blob], o.name, { type: o.type }))))
  }
  const links = (items: Item[], suggested = false) => h('ul', { class: 'suggest-list' },
    ...items.map(t => h('li', {}, h('a', { class: suggested ? 'chip chip-go' : 'chip', href: `#/${t.id}`,
      'data-handoff': 'true', click: e => pick(e as MouseEvent) }, t.title))))
  return h('div', { class: 'use-in' }, h('h3', {}, 'Use in another tool'),
    files.length !== outputs.length
      ? h('p', { class: 'hint' }, 'Only the selected searchable PDFs go to the next tool. Save any text files you want first.')
      : partial ? h('p', { class: 'hint' }, 'Only selected files go to the next tool. Save any others you need first.') : null,
    links(top, true),
    available.size ? h('details', {}, h('summary', {}, `More compatible tools (${available.size})`), links([...available.values()])) : null)
}
