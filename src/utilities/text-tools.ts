import { diffLines } from 'diff'
import { ValidationError } from '../lib/errors'

export function wordReport(text: string, speed: number): string {
  if (text.length > 1_000_000) throw new ValidationError('Count a shorter section, under one million characters.')
  let words = 0, characters = 0, nonSpace = 0, sentences = 0, paragraphs = 0
  const segments = (granularity: 'word' | 'grapheme' | 'sentence') => new Intl.Segmenter(undefined, { granularity }).segment(text)
  for (const part of segments('word')) if (part.isWordLike) words++
  for (const { segment } of segments('grapheme')) {
    characters++
    if (segment.trim()) nonSpace++
  }
  for (const { segment } of segments('sentence')) if (segment.trim()) sentences++
  const lines = text ? text.split(/\r\n?|\n/) : []
  let blank = true
  for (const line of lines) {
    const empty = !line.trim()
    if (blank && !empty) paragraphs++
    blank = empty
  }
  const seconds = Math.ceil(words * 60 / speed)
  return [
    `Words: ${words}`, `Characters: ${characters}`, `Characters without whitespace: ${nonSpace}`,
    `Sentences: ${sentences}`, `Lines: ${lines.length}`, `Paragraphs: ${paragraphs}`,
    `UTF-8 bytes: ${new TextEncoder().encode(text).length}`,
    `Reading time: ${Math.floor(seconds / 60)} min ${seconds % 60} sec at ${speed} words/min`,
  ].join('\n')
}

export function convertCase(text: string, mode: 'upper' | 'lower' | 'title' | 'sentence') {
  if (mode === 'upper') return text.toUpperCase()
  const lower = text.toLowerCase()
  if (mode === 'lower') return lower
  if (mode === 'title') return lower.replace(/\p{L}[\p{L}\p{M}\p{N}'’]*/gu, word => word.replace(/\p{L}/u, c => c.toUpperCase()))
  return lower.replace(/(?:^|[.!?।॥。！？\n])[\p{Z}\t"'“‘([{«]*\p{L}/gu, start => start.toUpperCase())
}

export function compareText(before: string, after: string, ignoreWhitespace: boolean, changesOnly: boolean) {
  if (before.length + after.length > 500_000) throw new ValidationError('Compare shorter sections, under 500,000 characters combined.')
  const parts = diffLines(before, after, { ignoreWhitespace, stripTrailingCr: true, timeout: 700, maxEditLength: 2000 })
  if (!parts) throw new ValidationError('Too many differences to compare at once. Try a shorter section.')
  let added = 0, removed = 0
  const lines: string[] = []
  for (const part of parts) {
    if (part.added) added += part.count
    else if (part.removed) removed += part.count
    else if (changesOnly) continue
    const prefix = part.added ? '+ ' : part.removed ? '- ' : '  '
    for (const line of part.value.replace(/\n$/, '').split('\n')) lines.push(prefix + line)
    if (before.endsWith('\n') !== after.endsWith('\n') && !part.value.endsWith('\n')) lines.push('\\ No newline at end')
  }
  return { added, removed, report: added + removed ? lines.join('\n') : 'No differences found.' }
}

// The last newline terminates a line. It isn't an extra empty item to sort.
function mapLines(text: string, fn: (rows: string[]) => string[]) {
  const rows = text.split(/\r\n?|\n/, 100_002)
  const end = rows.at(-1) === ''
  if (end) rows.pop()
  if (rows.length > 100_000) throw new ValidationError('Process at most 100,000 lines at once.')
  const result = fn(rows)
  return result.join('\n') + (end && result.length ? '\n' : '')
}

export function uniqueLines(text: string, ignoreCase: boolean, trim: boolean) {
  const seen = new Set<string>()
  return mapLines(text, rows => rows.filter(line => {
    const key = trim ? line.trim() : line
    const value = ignoreCase ? key.toLowerCase() : key
    if (seen.has(value)) return false
    seen.add(value)
    return true
  }))
}

export function sortLines(text: string, order: 'asc' | 'desc' | 'reverse' | 'shuffle', ignoreCase: boolean) {
  return mapLines(text, rows => {
    if (order === 'reverse') return rows.reverse()
    if (order === 'shuffle') {
      for (let i = rows.length - 1; i > 0; i--) {
        const j = Math.floor(Math.random() * (i + 1))
        ;[rows[i], rows[j]] = [rows[j]!, rows[i]!]
      }
      return rows
    }
    const byName = new Intl.Collator(undefined, { numeric: true, sensitivity: ignoreCase ? 'accent' : 'variant' })
    return rows.sort((a, b) => order === 'asc' ? byName.compare(a, b) : byName.compare(b, a))
  })
}

export function cleanWhitespace(text: string, trim: boolean, collapse: boolean, blanks: 'one' | 'remove' | 'keep') {
  return mapLines(text, rows => {
    const cleaned: string[] = []
    let blank = false
    for (let line of rows) {
      if (trim) line = line.trim()
      if (collapse) line = line.replace(/[ \t]+/g, ' ')
      const empty = !line.trim()
      if (!empty || blanks === 'keep' || (blanks === 'one' && !blank)) cleaned.push(line)
      blank = empty
    }
    return cleaned
  })
}

export function unwrap(text: string, keepParagraphs: boolean, dehyphenate: boolean) {
  let lines = mapLines(text, rows => rows.map(line => line.trim())).trim()
  if (dehyphenate) lines = lines.replace(/(\p{L})-\n(?=\p{L})/gu, '$1')
  return lines.replace(/\n+/g, breaks => keepParagraphs && breaks.length > 1 ? '\n\n' : ' ')
}

const zero = { en: 0x30, hi: 0x966, gu: 0xae6 }
export function numerals(text: string, target: keyof typeof zero) {
  // Substitute digits individually: account numbers, fractions and leading zeros stay exact.
  return text.replace(/[0-9०-९૦-૯]/g, digit => {
    const code = digit.charCodeAt(0)
    const base = code >= zero.gu ? zero.gu : code >= zero.hi ? zero.hi : zero.en
    return String.fromCharCode(zero[target] + code - base)
  })
}

const invisibleNames = new Map([
  [9, 'TAB'], [10, 'LF'], [13, 'CR'], [32, 'SPACE'], [0xa0, 'NBSP'], [0xad, 'SOFT HYPHEN'],
  [0x200b, 'ZERO WIDTH SPACE'], [0x200c, 'ZERO WIDTH NON-JOINER'], [0x200d, 'ZERO WIDTH JOINER'],
  [0x200e, 'LEFT-TO-RIGHT MARK'], [0x200f, 'RIGHT-TO-LEFT MARK'], [0x2028, 'LINE SEPARATOR'],
  [0x2029, 'PARAGRAPH SEPARATOR'], [0x202f, 'NARROW NBSP'], [0x2060, 'WORD JOINER'], [0xfeff, 'BOM'],
])
const hidden = /[\p{Z}\p{Cc}\p{Cf}\p{Default_Ignorable_Code_Point}]/u
const hex = (number: number, size: number) => number.toString(16).toUpperCase().padStart(size, '0')
const point = (char: string) => `U+${hex(char.codePointAt(0)!, 4)}`
const label = (char: string) => invisibleNames.get(char.codePointAt(0)!) ?? point(char)

export function inspectUnicode(text: string) {
  if (text.length > 25_000) throw new ValidationError('Inspect a shorter section, under 25,000 characters.')
  const encoder = new TextEncoder()
  const rows = ['Character\tCode point\tUTF-8 bytes (hex)\tUTF-16 units (hex)']
  for (const char of text) {
    const bytes = Array.from(encoder.encode(char), n => hex(n, 2)).join(' ')
    const units = char.split('').map(c => hex(c.charCodeAt(0), 4)).join(' ')
    const glyph = hidden.test(char) ? `[${label(char)}]` : char
    rows.push(`${glyph}\t${point(char)}\t${bytes}\t${units}`)
  }
  return rows.join('\n')
}

export function invisibles(text: string, remove: boolean, showSpaces: boolean) {
  if (text.length > 250_000) throw new ValidationError('Check a shorter section, under 250,000 characters.')
  let result = '', count = 0
  for (const char of text) {
    if (!hidden.test(char) || (char === ' ' && !showSpaces) || (remove && /[ \t\r\n]/.test(char))) {
      result += char
      continue
    }
    count++
    if (remove) result += /[\u2028\u2029]/.test(char) ? '\n' : /\p{Zs}/u.test(char) ? ' ' : ''
    else result += `[${label(char)}]${char === '\n' ? '\n' : ''}`
  }
  return { result, count }
}

// Keep balanced brackets inside links while dropping enclosing prose punctuation.
function trimLink(value: string) {
  const closing = new Map([[')', '('], [']', '['], ['}', '{']])
  const extra = new Map<string, number>()
  for (const [end, start] of closing) extra.set(end, value.split(end).length - value.split(start).length)
  let length = value.length
  while (length) {
    const last = value[length - 1]!
    const excess = extra.get(last) ?? 0
    if (excess > 0) extra.set(last, excess - 1)
    else if (!/[.,;:!?]/.test(last)) break
    length--
  }
  return value.slice(0, length)
}

export function extractLinks(text: string, mode: 'all' | 'emails' | 'links') {
  const found = new Set<string>()
  const pattern = /\b(?:https?:\/\/|www\.)[^\s<>"'`“”‘’]+|(?<![\w.+%-])[\w.+%-]{1,64}@(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}\b/gi
  for (const [match] of text.matchAll(pattern)) {
    const link = /^(?:https?:\/\/|www\.)/i.test(match)
    if (link && mode !== 'emails') {
      const value = trimLink(match)
      if (/^(?:https?:\/\/|www\.)[\p{L}\p{N}[]/iu.test(value)) found.add(value)
    } else if (!link && mode !== 'links') found.add(match)
  }
  return [...found]
}

const sentences = [
  'Lorem ipsum dolor sit amet, consectetur adipiscing elit.',
  'Sed do eiusmod tempor incididunt ut labore et dolore magna aliqua.',
  'Ut enim ad minim veniam, quis nostrud exercitation ullamco laboris nisi ut aliquip ex ea commodo consequat.',
  'Duis aute irure dolor in reprehenderit in voluptate velit esse cillum dolore eu fugiat nulla pariatur.',
  'Excepteur sint occaecat cupidatat non proident, sunt in culpa qui officia deserunt mollit anim id est laborum.',
  'Mauris in aliquam sem fringilla ut morbi tincidunt augue.',
  'Nunc sed velit dignissim sodales ut eu sem integer vitae.',
  'Amet dictum sit amet justo donec enim diam vulputate.',
  'Pellentesque habitant morbi tristique senectus et netus et malesuada fames.',
  'Eget nunc lobortis mattis aliquam faucibus purus in massa tempor.',
  'Laoreet sit amet cursus sit amet dictum sit amet justo.',
]

export function lorem(paragraphs: number, perParagraph: number) {
  return Array.from({ length: paragraphs }, (_, p) =>
    Array.from({ length: perParagraph }, (_, i) => sentences[(p * perParagraph + i) % sentences.length]).join(' '),
  ).join('\n\n')
}
