import { displayName } from '../lib/names'
import { identify, read } from './files-data'
import { bitmap, type Size } from './pixels'
import { byteLimits, bytes, expectedLimit, type SizeRule } from './portal-limits'
import type { Run } from './types'

export { bytes } from './portal-limits'
export const formats = ['JPEG', 'PNG', 'WebP', 'PDF'] as const
export type PacketFormat = typeof formats[number]
export type PictureFormat = Exclude<PacketFormat, 'PDF'>
export interface Rule extends SizeRule {
  role: string
  required: boolean
  formats: PacketFormat[]
  width?: number
  height?: number
  pageWidth?: number
  pageHeight?: number
  minPages?: number
  maxPages?: number
}

const labels: Record<string, { extensions: string[]; types: string[] }> = {
  JPEG: { extensions: ['jpg', 'jpeg', 'jpe', 'jfif'], types: ['image/jpeg', 'image/jpg', 'image/pjpeg'] },
  PNG: { extensions: ['png'], types: ['image/png', 'image/x-png'] },
  WebP: { extensions: ['webp'], types: ['image/webp'] },
  PDF: { extensions: ['pdf'], types: ['application/pdf', 'application/x-pdf'] },
  GIF: { extensions: ['gif'], types: ['image/gif'] },
  BMP: { extensions: ['bmp'], types: ['image/bmp', 'image/x-ms-bmp'] },
  AVIF: { extensions: ['avif'], types: ['image/avif'] },
  TIFF: { extensions: ['tif', 'tiff'], types: ['image/tiff'] },
  'HEIC / HEIF': { extensions: ['heic', 'heif'], types: ['image/heic', 'image/heif'] },
}
export const extension = (format: PacketFormat) => labels[format]!.extensions[0]!
export const mimeType = (format: string) => labels[format]!.types[0]!

export interface Measurement {
  name: string
  type: string
  size: number
  format: string
  pixels?: Size
  pages?: Size[] // displayed CropBox in mm, after UserUnit and rotation
  signed?: boolean
  problem?: string
}

const mmPerPoint = 25.4 / 72
export function pageMM({ width, height, rotation }: Size & { rotation: number }): Size {
  return rotation % 180 ? { width: height * mmPerPoint, height: width * mmPerPoint } :
    { width: width * mmPerPoint, height: height * mmPerPoint }
}

// A signature alone doesn't prove a file is usable. Decode one file at a time,
// and keep only the measurements. A bad file mustn't mask the rest of the list.
export async function measure(file: File, { signal, ops }: Pick<Run, 'signal' | 'ops'>): Promise<Measurement> {
  const result: Measurement = { name: displayName(file.name), type: file.type, size: file.size, format: 'Unknown' }
  try {
    const format = await identify(file, signal)
    result.format = format
    if (format === 'PDF') {
      const data = await read(file, signal)
      const report = await ops.run('inspectDocument', [new Uint8Array(data)], signal, { transfer: [data] })
      if (report.encrypted) result.problem = 'Password-protected PDF. Check an unlocked copy.'
      else if (!report.pages.length || report.pages.some(p => !Number.isFinite(p.width + p.height) || p.width <= 0 || p.height <= 0 || p.rotation % 90 !== 0))
        result.problem = 'No readable PDF pages.'
      else {
        result.pages = report.pages.map(pageMM)
        result.signed = report.safety.signed
      }
    } else if (labels[format]) {
      // The browser's declared type may contradict the bytes. Decode with the
      // detected type, using the same EXIF orientation as the image tools.
      const image = await bitmap(file.slice(0, file.size, mimeType(format)), signal)
      try { result.pixels = { width: image.width, height: image.height } }
      finally { image.close() }
    } else result.problem = 'Unsupported file or unknown signature.'
  } catch {
    signal.throwIfAborted()
    result.problem = 'Could not read this file. It may be damaged or unsupported here.'
  }
  signal.throwIfAborted()
  return result
}

export type Verdict = 'Pass' | 'Fail' | 'Missing' | 'Optional' | 'Extra'
export interface Check { label: string; verdict: Verdict; expected: string; actual: string }
export interface Assessment { role: string; verdict: Verdict; file?: Measurement; checks: Check[] }
const dims = (s: Size, unit: string) => `${+s.width.toFixed(2)} × ${+s.height.toFixed(2)} ${unit}`
const expectedDims = (w: number | undefined, h: number | undefined, unit: string) => `${w ?? 'any'} × ${h ?? 'any'} ${unit}`

// Group consecutive pages so a long, uniform certificate takes one line.
function paper(pages: Size[], width?: number, height?: number) {
  // inspectDocument rounds to 0.01 pt. Allow that half-step of uncertainty
  // (under 0.0018 mm) at the inclusive boundary, not a rounded display value.
  const tolerance = 0.5 + 0.005 * mmPerPoint + 1e-9
  const runs: string[] = []
  let all = true
  for (let start = 0; start < pages.length;) {
    const p = pages[start]!
    const matches = (width === undefined || Math.abs(p.width - width) <= tolerance) &&
      (height === undefined || Math.abs(p.height - height) <= tolerance)
    if (!matches) all = false
    let end = start + 1
    while (end < pages.length && pages[end]!.width === p.width && pages[end]!.height === p.height) end++
    const range = end === start + 1 ? `Page ${end}` : `Pages ${start + 1}–${end}`
    runs.push(`${range}: ${dims(p, 'mm')}${matches ? '' : ' (outside tolerance)'}`)
    start = end
  }
  return { all, description: runs.join('; ') }
}

export function labelMatches(file: Measurement) {
  const known = labels[file.format]
  const ext = /\.([^.]+)$/.exec(file.name)?.[1]?.toLowerCase()
  const type = file.type.toLowerCase().split(';')[0]!
  return !!known && !!ext && known.extensions.includes(ext) &&
    (!type || type === 'application/octet-stream' || known.types.includes(type))
}

export function assess(rule: Rule | undefined, file?: Measurement): Assessment {
  const checks: Check[] = []
  const role = rule?.role ?? 'Unassigned file'
  const add = (label: string, expected: string, actual: string | undefined, pass: boolean) => {
    checks.push({ label, expected, actual: actual ?? 'Unavailable', verdict: !file ? 'Missing' : pass ? 'Pass' : 'Fail' })
  }
  if (!rule) checks.push({ label: 'Assignment', expected: 'One role per file', actual: 'No role assigned', verdict: 'Extra' })
  else if (!file && !rule.required) {
    checks.push({ label: 'File', expected: 'Optional', actual: 'Not supplied', verdict: 'Optional' })
    return { role, verdict: 'Optional', checks }
  }
  add('File', rule?.required ? 'Required and readable' : 'Readable if supplied',
    file ? file.problem ? `Unreadable. ${file.problem}` : 'Readable' : 'Not supplied', !file?.problem)
  add('Format', rule?.formats.join(' or ') ?? 'Image or PDF', file?.format,
    !!file && (rule ? rule.formats.some(f => f === file.format) : !!labels[file.format]))
  if (file && labels[file.format]) {
    const ok = labelMatches(file)
    add('File label', `Extension and type matching ${file.format}`,
      `${ok ? '' : 'Mislabeled: '}${file.name} · ${file.type || 'no browser type'}`, ok)
  } else if (file && (/\.(?:pdf|jpe?g|png|webp)$/i.test(file.name) || formats.some(f => mimeType(f) === file.type))) {
    add('File label', 'Extension and type matching the bytes', 'Mislabeled or unverifiable file type', false)
  }
  const imageRule = rule?.formats.some(f => f !== 'PDF')
  const pdfRule = rule?.formats.includes('PDF')
  if (file?.pixels || (imageRule && !(pdfRule && file?.format === 'PDF'))) {
    const w = imageRule ? rule?.width : undefined, h = imageRule ? rule?.height : undefined
    const px = file?.pixels
    add('Oriented dimensions', expectedDims(w, h, 'px'), px && dims(px, 'px'),
      !!px && (!w || px.width === w) && (!h || px.height === h))
  }
  if (file?.pages || (pdfRule && !(imageRule && file?.pixels))) {
    const lo = rule?.minPages, hi = rule?.maxPages
    const count = file?.pages?.length
    const range = lo && hi ? lo === hi ? `${lo}` : `${lo}–${hi}` : hi ? `At most ${hi}` : `At least ${lo ?? 1}`
    add('Page count', range, count?.toString(), !!count && (!lo || count >= lo) && (!hi || count <= hi))
    const w = rule?.pageWidth, h = rule?.pageHeight
    const measured = file?.pages && paper(file.pages, w, h)
    add('Page dimensions', `${expectedDims(w, h, 'mm')}${w || h ? ' (±0.5 mm)' : ''}`, measured?.description, !!measured?.all)
  }
  const actual = file && bytes(file.size)
  const { min, max, problem } = byteLimits(rule ?? {})
  if (problem) add('Size', problem, actual, false)
  else if (!rule || (min === undefined && max === undefined)) add('Size', 'Any size', actual, true)
  else for (const [limit, lower] of [[min, true], [max, false]] as const) {
    if (limit === undefined) continue
    const diff = file ? (file.size - limit) * (lower ? -1 : 1) : 0
    const miss = diff > 0 ? ` · ${lower ? 'Below minimum' : 'Above maximum'} by ${bytes(diff)}` : ''
    add(lower ? 'Minimum size' : 'Maximum size', expectedLimit(rule, lower, limit), actual && actual + miss, diff <= 0)
  }
  const verdict = !rule ? 'Extra' : !file ? 'Missing' : checks.some(c => c.verdict === 'Fail') ? 'Fail' : 'Pass'
  return { role, file, verdict, checks }
}
