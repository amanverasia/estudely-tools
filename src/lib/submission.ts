import type { InputFile } from '../job/task'
import type { BookmarkSpec } from './bookmark-editor'
import type { PageInfo } from './document-tools'
import { commonSizeName } from './document-report'
import { ValidationError } from './errors'

export const PAPER = { a4: [595.276, 841.89], a5: [419.528, 595.276], letter: [612, 792] } as const

// All steps preserve page count. This lets the builder validate page ranges
// and bookmark destinations before any expensive rendering or recognition.
export function pagePlan(files: Pick<InputFile, 'type' | 'pageCount'>[]) {
  let pages = 0, images = 0
  const starts = files.map(file => {
    const start = pages + 1
    if (file.type === 'application/pdf') {
      if (!file.pageCount) throw new ValidationError('A PDF could not be counted. Select the files again.')
      pages += file.pageCount
    } else { pages++; images++ }
    return start
  })
  return { images, pages, starts }
}
export type PagePlan = ReturnType<typeof pagePlan>

// Never put user-entered titles into validation messages.
export function customBookmarks(text: string, pages: number): BookmarkSpec[] {
  const entries: BookmarkSpec[] = []
  for (const [i, raw] of text.split('\n').entries()) {
    if (!raw.trim()) continue
    const match = /^(>*)\s*(\d+)\s+(.+)$/.exec(raw.trim())
    const page = Number(match?.[2])
    if (!match || !Number.isInteger(page) || page < 1 || page > pages)
      throw new ValidationError(`Bookmark line ${i + 1}: enter a page from 1 to ${pages}, a space and a title.`)
    const level = match[1]!.length
    if (level > (entries.at(-1)?.level ?? -1) + 1)
      throw new ValidationError(`Bookmark line ${i + 1}: start at the top level and indent only one level at a time.`)
    entries.push({ page, title: match[3]!.trim(), level })
  }
  if (!entries.length) throw new ValidationError('Enter at least one bookmark with a page and title.')
  return entries
}

export function targetBytes(kb: number) {
  if (!Number.isInteger(kb) || kb < 1 || !Number.isSafeInteger(kb * 1024))
    throw new ValidationError('Enter a target size in whole KB, at least 1.')
  return kb * 1024
}

// The download list rounds sizes. A single byte over the limit still fails.
export function sizeCheck(bytes: number, target: number) {
  const over = bytes - target
  const kb = target / 1024
  // Application limits and strict "under" requests can end between whole KB.
  const limit = Number.isInteger(kb) ? `${kb} KB limit` : `${target}-byte limit`
  const verdict = over > 0
    ? `Over the ${limit} by ${over} ${over === 1 ? 'byte' : 'bytes'}.`
    : `Within the ${limit}.`
  const decimal = Number.isInteger(kb) && over <= 0 && bytes > kb * 1000
    ? ` This exceeds ${kb * 1000} bytes if the site counts 1 KB as 1,000 bytes.` : ''
  return `${verdict} Final PDF: ${bytes} bytes.${decimal}`
}

export function paperCheck(pages: PageInfo[]) {
  const other = pages.filter(p => commonSizeName(p.width, p.height) !== 'A4').length
  if (!pages.length) return 'Could not check the final page sizes.'
  if (other) return `${other} of ${pages.length} pages did not match A4.`
  return `A4 confirmed on ${pages.length} ${pages.length === 1 ? 'page' : 'pages'}.`
}
