import type { PacketFormat } from './packet-rules'
import type { SizeRule } from './portal-limits'
import { proposeSize } from './requirements-size'

export const partNames = { photo: 'Photograph', signature: 'Signature', certificates: 'Certificates' } as const
export type Part = keyof typeof partNames
export interface Proposal extends SizeRule {
  part: Part
  format?: PacketFormat
  width?: number
  height?: number
  required?: boolean
  warnings: string[]
}
export interface Draft { items: Proposal[]; warnings: string[] }

const pixels = /(?<![\d.])(\d{1,6})\s*(px|pixels?)?\s*(?:x|×|\*|by)\s*(\d{1,6})\s*(px|pixels?|mm|cm|inches|inch|in|dpi)?(?!\d)/gi
const fileTypes: Record<string, PacketFormat> = { jpg: 'JPEG', jpeg: 'JPEG', png: 'PNG', webp: 'WebP', pdf: 'PDF' }
const unique = <T>(values: T[]) => [...new Set(values)]
const obligation = String.raw`(?:(not|never|isn['’]t|aren['’]t)\s+)?(required|mandatory|compulsory|optional)`
const headingsPattern = new RegExp(String.raw`\b(?:(?<prefix>${obligation})(?:\s+|\s*[:-]\s*))?(?<role>photographs?|photos?|signatures?|certificates?|certs?)\b`, 'gi')

// Consume only recognised tokens in one role's text. Do not pick the first
// (or last) candidate when there are conflicting values. The preview explains
// missing values, and uses blank fields to leave existing settings alone.
function propose(part: Part, sections: string[]): Proposal {
  const warnings: string[] = []
  const item: Proposal = { part, warnings }
  const pdf = part === 'certificates'
  if (sections.length > 1) warnings.push('This role occurs more than once. Check the combined instructions.')
  let text = sections.join(' ; ').toLowerCase().replace(/\s+/g, ' ')
  const conditional = /\b(?:if|unless|when|may|might|conditional(?:ly)?|depending on|not (?:always|necessarily))\b/.test(text)
  const requirements = new Set<boolean>()
  text = text.replace(new RegExp(String.raw`\b${obligation}\b`, 'gi'), (_, negative, word) => {
    requirements.add((word !== 'optional') !== !!negative)
    return ' '
  })
  if (requirements.size > 1 || (conditional && requirements.size))
    warnings.push('Unclear whether this document is required. Check the role.')
  else if (pdf && requirements.size) item.required = requirements.has(true)
  else if (!pdf && requirements.has(false)) warnings.push('Both pictures are required in this kit.')

  const types = unique(Array.from(text.matchAll(/\b(jpe?g|png|webp|pdf|gif|bmp|heic|avif|tiff?)\b/g), m => fileTypes[m[1]!] ?? m[1]!.toUpperCase()))
  if (types.length > 1) warnings.push('Ambiguous formats. Choose a single output format.')
  else if (!types.length) warnings.push('Format not specified. Confirm the current format.')
  else if (pdf ? types[0] === 'PDF' : types[0] === 'JPEG' || types[0] === 'PNG' || types[0] === 'WebP')
    item.format = types[0] as PacketFormat
  else warnings.push(pdf ? 'The kit only makes PDF certificates.' : 'The requested image format is unavailable in this kit.')

  const sizes = new Set<string>()
  text = text.replace(pixels, (_, w, first, h, second) => {
    if (pdf || (second && !/^p/.test(second))) warnings.push('These dimensions are not image pixels. Check them separately.')
    else if (!+w || !+h || +w > 16384 || +h > 16384 || +w * +h > 16_777_216) warnings.push('Dimensions are outside the image editor’s limits.')
    else {
      if (!first && !second) warnings.push('No dimension unit. Check that the proposed dimensions are pixels.')
      sizes.add(`${+w}x${+h}`)
    }
    return ' '
  })
  if (sizes.size === 1) {
    const [w, h] = [...sizes][0]!.split('x')
    item.width = Number(w)
    item.height = Number(h)
  } else if (sizes.size > 1) warnings.push('Conflicting dimensions. Enter one width and height.')
  else if (!pdf) warnings.push('Incomplete dimensions. Check the width and height in pixels.')

  const size = proposeSize(text, warnings, pdf)
  Object.assign(item, size.rule)
  text = size.text
  if (/\d/.test(text)) warnings.push('Unclear number, unit or size. Use a range, minimum, maximum or “under”.')
  if (conditional || /\b(?:or|except|not|excluding|without|less than|greater than|under|over|exclusive|strict)\b/.test(text))
    warnings.push('Alternatives or exceptions may change the meaning. Compare with the original.')
  item.warnings = unique(warnings)
  return item
}

export function parseRequirements(input: string): Draft {
  if (input.length > 20000) return { items: [], warnings: ['Paste just the requirements (20,000 characters or fewer).'] }
  const text = input.normalize('NFKC').replace(/[‐‑‒–—−]/g, '-')
  const headings = Array.from(text.matchAll(headingsPattern))
  if (!headings.length) return { items: [], warnings: ['No roles recognised. Label each section Photograph, Signature or Certificates.'] }
  const warnings: string[] = []
  if (/\d/.test(text.slice(0, headings[0]!.index))) warnings.push('Numbers before the first role were not assigned.')
  const sections = new Map<Part, string[]>()
  for (const [i, match] of headings.entries()) {
    const name = match.groups!.role!.toLowerCase()
    const key = name.startsWith('p') ? 'photo' : name.startsWith('s') ? 'signature' : 'certificates'
    // A qualifier before a heading belongs to that role, not the preceding one.
    const section = `${match.groups!.prefix ?? ''} ${text.slice(match.index! + match[0].length, headings[i + 1]?.index)}`
    if (!sections.has(key)) sections.set(key, [])
    sections.get(key)!.push(section)
  }
  for (const key of ['photo', 'signature'] as const) if (!sections.has(key))
    warnings.push(`${partNames[key]} instructions missing. The current settings will be kept.`)
  return { items: Array.from(sections, ([key, chunks]) => propose(key, chunks)), warnings }
}
