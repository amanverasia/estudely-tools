export interface Replacement {
  text: string
  find: string
  replacement: string
  regex: boolean
  ignoreCase: boolean
  all: boolean
}

export type ReplaceResult = { result: string; count: number } | { error: 'empty' | 'pattern' | 'large' }

// Run only in the disposable worker. A pathological pattern can block even
// the first match, and a short replacement can expand into a very large file.
export function replaceText({ text, find, replacement, regex, ignoreCase, all }: Replacement): ReplaceResult {
  if (!find) return { error: 'empty' }
  const pattern = regex ? find : find.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  let result = '', count = 0, start = 0
  const limit = 4_000_000
  if (text.length > limit) return { error: 'large' }
  try {
    const matches = text.matchAll(new RegExp(pattern, ignoreCase ? 'gimu' : 'gmu'))
    // Limit substitution to explicit captures, the match, and a literal dollar.
    const parts = regex ? replacement.split(/(\$(?:\$|&|[1-9]\d?))/g) : [replacement]
    for (const match of matches) {
      result += text.slice(start, match.index)
      for (const [i, part] of parts.entries()) {
        if (i % 2 === 0) result += part
        else if (part === '$$') result += '$'
        else if (part === '$&') result += match[0]
        else {
          const group = Number(part.slice(1))
          result += group < match.length ? match[group] ?? '' : part
        }
        if (result.length > limit) return { error: 'large' }
      }
      count++
      start = match.index + match[0].length
      if (!all) break
    }
  } catch {
    // RegExp exceptions quote the pattern. Never send them to the page.
    return { error: 'pattern' }
  }
  result += text.slice(start)
  return result.length > limit ? { error: 'large' } : { result, count }
}
