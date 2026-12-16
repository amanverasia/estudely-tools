import { ValidationError } from '../lib/errors'

export interface JsonRequest {
  text: string
  mode: 'format' | 'minify' | 'validate'
  indent: '  ' | '    ' | '\t'
}

// Keep the original lexemes in source order. A JS object would discard
// duplicate keys, reorder integer keys and round numbers before formatting.
export interface JsonNode {
  key?: string
  token: string
  children?: JsonNode[]
}

export const inputLimit = 2_000_000
export const inputError = 'Use at most 2,000,000 input characters.'

// Match data-csv's jsonToRows, including the rectangular expansion limit.
// Only decode validated key strings for equality; never build a keyed object.
function flatRecords(root: JsonNode) {
  if (root.token !== '[' || !root.children?.length) return false
  const keys = new Set<string>()
  for (const record of root.children) {
    if (record.token !== '{') return false
    for (const item of record.children!) {
      if (item.children) return false
      keys.add(JSON.parse(item.key!))
    }
    if (keys.size * (root.children.length + 1) > 200_000) return false
  }
  return keys.size > 0
}

// Other tools can parse numbers as doubles. Be conservative about decimal
// precision, underflow and signed zero when deciding whether to offer CSV.
function precisionRisk(token: string) {
  const n = Number(token)
  if (!Number.isFinite(n) || Math.abs(n) > Number.MAX_SAFE_INTEGER || Object.is(n, -0)) return true
  if (!/[.eE]/.test(token)) return false
  const digits = token.split(/[eE]/, 1)[0]!.replace(/[-.]/g, '').replace(/^0+/, '')
  return digits.length > 15 || (n === 0 && digits.length > 0)
}

// A bounded JSON grammar gives the same error location on every engine.
// Native SyntaxError messages can contain excerpts of the input.
export function processJson({ text, mode, indent }: JsonRequest) {
  if (text.length > inputLimit) throw new ValidationError(inputError)
  let pos = 0, count = 0, duplicates = 0, risky = 0
  const pretty = mode === 'format'
  const output: string[] = []
  let length = 0
  function emit(s: string) {
    if (mode === 'validate') return
    length += s.length
    if (length > 4_000_000) {
      throw new ValidationError('The output exceeds 4,000,000 characters. Use less indentation, minify or validate instead.')
    }
    output.push(s)
  }
  function fail(reason: string): never {
    let line = 1, column = 1
    for (let i = 0; i < pos; i++) {
      const c = text[i]
      if (c === '\r' || c === '\n') {
        if (c === '\r' && text[i + 1] === '\n') i++
        line++; column = 1
      } else {
        if (text.codePointAt(i)! > 0xffff) i++
        column++
      }
    }
    throw new ValidationError(`JSON line ${line}, column ${column}: ${reason}`)
  }
  function space() {
    while (text[pos] === ' ' || text[pos] === '\t' || text[pos] === '\n' || text[pos] === '\r') pos++
  }
  function quoted() {
    const start = pos++
    while (pos < text.length) {
      if (text[pos] === '"') return text.slice(start, ++pos)
      if (text.charCodeAt(pos) < 32) fail('Escape control characters and line breaks inside strings.')
      if (text[pos++] !== '\\') continue
      if (text[pos] === 'u') {
        pos++
        for (let i = 0; i < 4; i++) {
          if (!/[0-9a-f]/i.test(text[pos] ?? '')) fail('Use four hexadecimal digits after a Unicode escape.')
          pos++
        }
      } else {
        if (!/["\\/bfnrt]/.test(text[pos] ?? '')) fail('Invalid string escape.')
        pos++
      }
    }
    return fail('Close the string with a double quote.')
  }
  function digits() {
    const start = pos
    while (text.charCodeAt(pos) >= 48 && text.charCodeAt(pos) <= 57) pos++
    if (start === pos) fail('Expected a digit.')
  }
  function primitive() {
    const start = pos
    if (text[pos] === '"') return quoted()
    if (text[pos] === '-' || /\d/.test(text[pos] ?? '')) {
      if (text[pos] === '-') pos++
      if (text[pos] === '0') {
        pos++
        if (/\d/.test(text[pos] ?? '')) fail('Remove the leading zero from the number.')
      } else digits()
      if (text[pos] === '.') { pos++; digits() }
      if (text[pos] === 'e' || text[pos] === 'E') {
        pos++
        if (text[pos] === '+' || text[pos] === '-') pos++
        digits()
      }
      const token = text.slice(start, pos)
      if (precisionRisk(token)) risky++
      return token
    }
    for (const word of ['true', 'false', 'null']) {
      if (text[pos] !== word[0]) continue
      for (const c of word) {
        if (text[pos] !== c) fail('Expected true, false or null.')
        pos++
      }
      return word
    }
    return fail('Expected a JSON value. Strings need double quotes.')
  }
  function value(depth: number, key?: string): JsonNode {
    if (++count > 50_000) fail('The limit is 50,000 values including objects and arrays.')
    const token = text[pos]
    if (token !== '[' && token !== '{') {
      const raw = primitive()
      emit(raw)
      return { key, token: raw }
    }
    if (depth >= 100) fail('The nesting limit is 100 levels.')
    const close = token === '[' ? ']' : '}'
    const seen = token === '{' ? new Set<string>() : undefined
    const children: JsonNode[] = []
    emit(token); pos++; space()
    if (text[pos] !== close) {
      while (true) {
        if (pretty) emit('\n' + indent.repeat(depth + 1))
        let name: string | undefined
        if (seen) {
          if (text[pos] !== '"') fail('Expected a double-quoted property name.')
          name = quoted()
          const decoded: string = JSON.parse(name)
          if (seen.has(decoded)) duplicates++
          seen.add(decoded)
          space()
          if (text[pos] !== ':') fail('Expected a colon after the property name.')
          emit(name); emit(pretty ? ': ' : ':'); pos++; space()
        }
        children.push(value(depth + 1, name))
        space()
        if (text[pos] === close) break
        if (text[pos] !== ',') fail(seen ? 'Expected a comma or closing brace.' : 'Expected a comma or closing bracket.')
        emit(','); pos++; space()
        if (text[pos] === close) fail('Remove the trailing comma.')
      }
      if (pretty) emit('\n' + indent.repeat(depth))
    }
    emit(close); pos++
    return { key, token, children }
  }
  space()
  const root = value(0)
  space()
  if (pos !== text.length) fail('Unexpected text after the JSON value.')
  const result = mode === 'validate' ? text : output.join('')
  const csvReady = !duplicates && !risky && result.length <= 2_000_000 && flatRecords(root)
  return { result, root, count, duplicates, risky, csvReady }
}

export type JsonReply = ReturnType<typeof processJson> | { error: string }
