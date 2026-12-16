import { ValidationError } from './errors'

function digitValue(d: string): number {
  const cp = d.codePointAt(0)!
  // Nd sets run from 0 to 9, but several sets can be adjacent (e.g. mathematical digits).
  let start = cp
  while (/^\p{Nd}$/u.test(String.fromCodePoint(start - 1))) start--
  return (cp - start) % 10
}

// parsePageList turns "1-3, 5, 8-" into 0-based page indices in the order
// written. Duplicates are dropped (first wins). Messages are user-facing.
export function parsePageList(spec: string, pageCount: number, onDuplicate?: (page: number) => void): number[] {
  // Any script's decimal digits (Devanagari, Arabic-Indic, Thai...) count as 0-9.
  const text = spec.trim().replace(/[–—]/g, '-').replace(/\p{Nd}/gu, d => String(digitValue(d)))
  if (!text) throw new ValidationError('Enter the pages to use, for example 1-3, 5.')
  if (text.toLowerCase() === 'all') return Array.from({ length: pageCount }, (_, i) => i)
  const out: number[] = []
  const seen = new Set<number>()
  const push = (p: number) => {
    if (p < 1) throw new ValidationError(`There is no page ${p}. Pages start at 1.`)
    if (p > pageCount) throw new ValidationError(`Page ${p} doesn't exist: this PDF only has ${pageCount} ${pageCount === 1 ? 'page' : 'pages'}.`)
    if (!seen.has(p)) { seen.add(p); out.push(p - 1) } else onDuplicate?.(p)
  }
  for (const raw of text.split(',')) {
    const part = raw.trim()
    const m = /^(\d+)\s*(?:-\s*(\d*))?$/.exec(part)
    if (!m) throw new ValidationError(`"${part || ','}" isn't a page or range. Use numbers like 2 or 4-7.`)
    const a = Number(m[1])
    if (m[2] === undefined) { push(a); continue }
    const b = m[2] === '' ? pageCount : Number(m[2])
    const step = a <= b ? 1 : -1
    for (let p = a; step > 0 ? p <= b : p >= b; p += step) push(p)
  }
  return out
}

export function complement(indices: number[], pageCount: number): number[] {
  const drop = new Set(indices)
  return Array.from({ length: pageCount }, (_, i) => i).filter(i => !drop.has(i))
}

export function chunks(size: number, pageCount: number): number[][] {
  if (!Number.isInteger(size) || size < 1) throw new ValidationError('Pages per file must be a whole number of at least 1.')
  const out: number[][] = []
  for (let i = 0; i < pageCount; i += size) out.push(Array.from({ length: Math.min(size, pageCount - i) }, (_, k) => i + k))
  return out
}

export function splitAfter(pages1Based: number[], pageCount: number): number[][] {
  const cuts = [...new Set(pages1Based)].sort((a, b) => a - b)
  for (const c of cuts) if (!Number.isInteger(c) || c < 1 || c > pageCount) throw new ValidationError(`Can't split after page ${c}: this PDF has ${pageCount} pages.`)
  const out: number[][] = []
  let start = 0
  for (const c of [...cuts.filter(c => c < pageCount), pageCount]) {
    out.push(Array.from({ length: c - start }, (_, k) => start + k))
    start = c
  }
  return out
}

// "1-3, 5, 8": the pages as a person would type them.
export const formatList = (indices: number[]): string => formatRange(indices).replace(/_/g, ', ')

export function formatRange(indices: number[]): string {
  const parts: string[] = []
  let i = 0
  while (i < indices.length) {
    const step = indices[i + 1] === indices[i]! - 1 ? -1 : 1
    let j = i
    while (j + 1 < indices.length && indices[j + 1] === indices[j]! + step) j++
    parts.push(i === j ? `${indices[i]! + 1}` : `${indices[i]! + 1}-${indices[j]! + 1}`)
    i = j + 1
  }
  return parts.join('_')
}
