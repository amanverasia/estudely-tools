import { formatBytes } from './bytes'
import type { DocumentReport, PageInfo } from './document-tools'

export const LOCKED_REPORT = 'This PDF is password-protected. Only readable structure is shown. Text, metadata, form values and attachments are unavailable.'

const COMMON_SIZES: [string, number, number][] = [
  ['A6', 297.64, 419.53], ['A5', 419.53, 595.28], ['A4', 595.28, 841.89], ['A3', 841.89, 1190.55],
  ['Letter', 612, 792], ['Legal', 612, 1008], ['Tabloid', 792, 1224],
]

export function commonSizeName(width: number, height: number): string | undefined {
  const [w, h] = width <= height ? [width, height] : [height, width]
  return COMMON_SIZES.find(([, cw, ch]) => Math.abs(w - cw) <= 2 && Math.abs(h - ch) <= 2)?.[0]
}

export interface PageSizeSummary { width: number; height: number; count: number; name?: string; pages: number[] }

// Sizes as displayed (effective CropBox with rotation applied), grouped.
export function summarizePageSizes(pages: PageInfo[]): PageSizeSummary[] {
  const byKey = new Map<string, PageSizeSummary>()
  for (const p of pages) {
    const sideways = p.rotation % 180 !== 0
    const width = sideways ? p.height : p.width, height = sideways ? p.width : p.height
    const key = `${width}x${height}`
    let s = byKey.get(key)
    if (!s) { s = { width, height, count: 0, name: commonSizeName(width, height), pages: [] }; byKey.set(key, s) }
    s.count++
    s.pages.push(p.index + 1)
  }
  return [...byKey.values()].sort((a, b) => b.count - a.count || a.width - b.width)
}

export function formatPageNumbers(pages: number[]): string {
  const out: string[] = []
  for (let i = 0; i < pages.length; i++) {
    const first = pages[i]!
    while (pages[i + 1] === pages[i]! + 1) i++
    out.push(pages[i] === first ? String(first) : `${first}–${pages[i]}`)
  }
  return out.join(', ')
}

const trunc = (s: string) => s.length > 120 ? `${s.slice(0, 120)}…` : s
const plural = (n: number, one: string) => `${n} ${one}${n === 1 ? '' : 's'}`
const properties = (entries: Record<string, string | undefined>) =>
  Object.entries(entries).flatMap(([key, value]) => value ? [`${key}: ${value}`] : [])

// The HTML inspector and downloadable text use the same sections. In
// particular, unavailable encrypted values are never reported as absent.
export function reportSections(report: DocumentReport) {
  const sections: { title: string; lines: string[] }[] = []
  const section = (title: string, lines: string[], empty = 'None.') =>
    sections.push({ title, lines: lines.length ? lines : [empty] })
  const overview = [`Pages: ${report.pageCount ?? 'unavailable'}`]
  if (report.pdfVersion) overview.push(`PDF version: ${report.pdfVersion}`)
  if (report.encrypted) overview.push('Password-protected (encrypted)')
  section('Overview', overview)

  const sizes = summarizePageSizes(report.pages).map(s =>
    `${s.name ? `${s.name} — ` : ''}${s.width} × ${s.height} pt — ${plural(s.count, 'page')} (${formatPageNumbers(s.pages)})`)
  const rotated = new Map<number, number[]>()
  for (const p of report.pages) if (p.rotation) {
    const numbers = rotated.get(p.rotation) ?? []
    numbers.push(p.index + 1)
    rotated.set(p.rotation, numbers)
  }
  for (const [angle, nums] of rotated) sizes.push(`Rotated ${angle}°: pages ${formatPageNumbers(nums)}`)
  section('Page sizes', sizes, report.encrypted ? 'Page sizes unavailable.' : 'No pages.')
  section('Fonts', report.fonts.map(f =>
    `${f.baseFont ?? '(unnamed font)'}${f.subtype ? ` (${f.subtype})` : ''} — ${f.embedded ? 'embedded' : 'not embedded'} — ${formatPageNumbers(f.pages)}`),
  report.encrypted ? 'No readable font information.' : 'No fonts found.')

  const perm = report.permissions
  const say = (label: string, ok: boolean) => `${label}: ${ok ? 'allowed' : 'not allowed'}`
  section('Permissions', perm.encrypted ? [
    `Encrypted (revision ${perm.revision ?? '?'})`,
    say('Printing', perm.print), say('High-quality printing', perm.print && perm.highQualityPrint),
    say('Editing', perm.modify), say('Copying text and images', perm.copy), say('Annotations', perm.annotations),
    say('Filling forms', perm.fillForms), say('Extracting text for accessibility', perm.extractForAccessibility),
    say('Assembling pages', perm.assemble),
    'These permissions are requests to viewers. They do not prevent changes by someone with the file and its password.',
  ] : ['No encryption found, so no permission restrictions are set by encryption.'])
  if (report.encrypted) return sections

  const counts = new Map<string, number>()
  for (const f of report.forms) counts.set(f.type, (counts.get(f.type) ?? 0) + 1)
  const fields = report.forms.map(f => {
    const value = Array.isArray(f.value) ? f.value.join(', ') : String(f.value ?? '')
    return `${f.name} (${f.type})${value ? `: ${trunc(value)}` : ''}`
  })
  if (counts.size) fields.unshift([...counts].map(([t, n]) => plural(n, t)).join(', '))
  section(`Form fields: ${report.forms.length}`, fields)
  section(`Attachments: ${report.attachments.length}`, report.attachments.map(a =>
    `${a.name} — ${formatBytes(a.size)} (${a.mimeType})${a.description ? ` — ${trunc(a.description)}` : ''}`))
  const m = report.metadata
  section('Document information (Info dictionary)', properties({
    Title: m.title, Author: m.author, Subject: m.subject, Keywords: m.keywords, Creator: m.creator,
    Producer: m.producer, Created: m.creationDate, Modified: m.modificationDate,
  }))
  const x = m.xmp
  if (m.hasXmp) section('XMP document information', properties({
    Title: x.title, Author: x.author, Subject: x.subject, Keywords: x.keywords, 'Creator tool': x.creatorTool,
    Producer: x.producer, Created: x.createDate, Modified: x.modifyDate, 'PDF version (XMP)': x.pdfVersion,
  }), 'Present, but no readable fields.')
  const s = report.safety
  const flags: string[] = []
  if (s.signed) flags.push('A signature is present. Changing the file will invalidate it.')
  if (s.hasScripts) flags.push('JavaScript or Launch actions are present')
  if (s.hasForm) flags.push('Interactive form fields')
  if (s.hasOutline) flags.push('A document outline (bookmarks)')
  if (s.internalLinks) flags.push(plural(s.internalLinks, 'internal link'))
  if (s.hasTags) flags.push('Accessibility tagging')
  if (s.hasLayers) flags.push('Optional content (layers)')
  if (s.hasXfa) flags.push('XFA form packets (dynamic forms)')
  if (s.hasPageLabels) flags.push('Custom page labels')
  section('Contents noted', flags, 'Nothing unusual found.')
  return sections
}

export function formatDocumentReport(report: DocumentReport, fileName?: string, sections = reportSections(report)): string {
  const text = [fileName ? `Report for ${fileName}` : 'PDF report']
  if (report.encrypted) text.push(LOCKED_REPORT)
  for (const { title, lines } of sections) text.push(`${title}\n${lines.map(line => `- ${line}`).join('\n')}`)
  return `${text.join('\n\n')}\n`
}
