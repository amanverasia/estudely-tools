import { h } from '../dom'
import { abortable } from '../lib/abortable'
import type { Finding, FindingKind } from '../lib/inspection'
import { displayName } from '../lib/names'
import { accepts, type Item, itemById } from '../tools/catalog'
import { nextTools } from '../tools/registry'
import { statusRegion } from './status'
import './inspection.css'

type Handoff = (e: MouseEvent, files: File[]) => void
interface Advice { title: string; confidence: 'High' | 'Medium'; reason: string; tools: Item['id'][] }

const advice: Record<FindingKind, Advice> = {
  scan: {
    title: 'Likely scan-only PDF', confidence: 'Medium', tools: ['ocr'],
    reason: 'Each sampled page shows a large picture and no PDF text. Photos can look like scans, too. OCR can make mistakes.',
  },
  protected: {
    title: 'Protected PDF', confidence: 'High', tools: ['unlock'],
    reason: 'The PDF is encrypted. Page checks were skipped. Use the password you know to make an unlocked copy.',
  },
  gps: {
    title: 'GPS metadata', confidence: 'High', tools: ['strip-exif', 'image-info'],
    reason: 'EXIF latitude and longitude tags could reveal a location. Check the tags or save a copy without them.',
  },
  dimensions: {
    title: 'Large image dimensions', confidence: 'High', tools: ['resize-image'],
    reason: 'The header reports more than 4,096 pixels on one side or over 12 megapixels. A smaller copy may be easier to share.',
  },
  large: {
    title: 'Large image file', confidence: 'High', tools: ['compress-image'],
    reason: 'The image is over 5 MiB. Try compression and compare sizes; savings depend on the picture.',
  },
  duplicates: {
    title: 'Duplicate files', confidence: 'High', tools: ['duplicate-files'],
    reason: 'Files in each group have the same size and SHA-256 checksum of the entire file. Review the groups before removing any copies.',
  },
  mismatch: {
    title: 'Possible file type mismatch', confidence: 'Medium', tools: ['file-type'],
    reason: 'The file header or browser type disagrees with the extension. Check the format before opening it. A header alone cannot verify the contents.',
  },
}

function findingRow(finding: Finding, files: File[], largeImages: Set<number>, handOff: Handoff, signal: AbortSignal) {
  const { kind, matches } = finding
  const { title, confidence, reason, tools } = advice[kind]
  const subset = matches.map(m => files[m.index]!)
  const id = `inspection-${kind}`
  const actions = h('div', { class: 'inspection-actions' })
  for (const target of tools) {
    // Remove metadata uses an original-size canvas. The batch tool can strip
    // tags while reducing large pictures to a smaller output in the same pass.
    const resize = target === 'strip-exif' && matches.some(m => largeImages.has(m.index))
    const tool = itemById(resize ? 'bulk-images' : target)
    if (!tool) continue
    const compatible = 'input' in tool ? accepts(tool, subset)
      : nextTools(kind === 'protected' ? 'protect' : '', subset).some(t => t.id === tool.id)
    if (!compatible) continue
    const link = h('a', { class: 'chip chip-go', href: `#/${tool.id}`, 'aria-describedby': `${id}-files`,
      title: 'Open with just the listed originals in this tab.' }, tool.title)
    link.addEventListener('click', e => handOff(e, subset), { signal })
    actions.append(link)
  }
  return h('div', { class: 'inspection-finding' },
    h('div', { class: 'inspection-title' }, h('h2', {}, title), h('span', {}, `${confidence} confidence`)),
    h('p', {}, reason),
    h('ul', { id: `${id}-files` }, ...matches.map(({ index, detail }) =>
      h('li', {}, `#${index + 1} `, h('bdi', {}, displayName(files[index]!.name)), detail ? ` · ${detail}` : null))),
    actions)
}

export function inspectionPanel(handOff: Handoff) {
  const el = h('div')
  const status = statusRegion()
  status.text.id = 'inspection-message'
  const start = 'Inspect my files'
  const button = h('button', { type: 'button', 'aria-describedby': status.text.id }, start)
  const report = h('div', { class: 'inspection-report' })
  const panel = h('section', { class: 'inspection', 'aria-label': 'File inspection' },
    h('div', { class: 'inspection-bar' }, button, status.el), report)
  let files: File[] = []
  let run: AbortController | undefined

  function discard() {
    run?.abort()
    run = undefined
    report.replaceChildren()
    button.textContent = start
  }

  function select(selection: File[]) {
    discard()
    files = selection
    status.idle('Optional: read files in this tab to check for scans, GPS tags, large pictures, duplicates and file type mismatches.')
    el.replaceChildren(...(files.length ? [panel] : []))
  }

  // Reuse the same button for Cancel so keyboard focus survives every state.
  button.addEventListener('click', async () => {
    if (!files.length) return
    if (status.state() === 'busy' || status.state() === 'loading') {
      discard()
      status.idle('Inspection cancelled. Your files are still selected.')
      return
    }
    discard()
    run = new AbortController()
    const { signal } = run
    button.textContent = 'Cancel inspection'
    status.loading('Loading local checks…')
    try {
      const { inspectFiles } = await abortable(import('../lib/inspection'), signal)
      signal.throwIfAborted()
      const { findings, notes } = await inspectFiles(files, signal, (current, total) => {
        if (!signal.aborted) status.busy(`Inspecting file ${current} of ${total}…`, current - 1, total)
      })
      if (signal.aborted) return
      const dimensions = findings.find(f => f.kind === 'dimensions')
      const largeImages = new Set(dimensions?.matches.map(m => m.index))
      const count = findings.length
      status.done(`Inspection complete. ${count ? `${count} ${count === 1 ? 'suggestion' : 'suggestions'}.` : 'No suggestions from the checks that ran.'}`)
      report.append(
        ...findings.map(f => findingRow(f, files, largeImages, handOff, signal)),
        ...notes.map(note => h('p', {}, note)),
        h('p', { class: 'inspection-limits' }, 'Quick check only: up to three pages per PDF and the first 256 KiB of image headers. GPS checks cover JPEG, PNG and TIFF. Other pages or tags may differ.'))
    } catch {
      if (!signal.aborted) status.error('Could not finish the local checks. Try again or choose a tool below.')
    } finally {
      if (!signal.aborted) button.textContent = start
    }
  })
  return { el, select }
}
