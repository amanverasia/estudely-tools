// A result keeps the same name in the download, ZIP, handoff and share sheet.
export function displayName(name: string) {
  return name.replace(/[\u0000-\u001f\u007f-\u009f\u061c\u200e\u200f\u2028-\u202e\u2066-\u2069]/g, '_')
}

export function leafName(path: string) {
  const leaf = path.split(/[\\/]/).pop() ?? ''
  const cleaned = displayName(leaf).normalize('NFC').replace(/[<>:"|?*]/g, '_').trim()
  let end = cleaned.length
  while (end && (cleaned[end - 1] === '.' || cleaned[end - 1] === ' ')) end--
  const name = cleaned.slice(0, end)
  if (!name) return 'file'
  return /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(name) ? `_${name}` : name
}

export function safeBase(name: string): string {
  const leaf = name.split(/[\\/]/).pop() ?? ''
  const noExt = leaf.replace(/\.[A-Za-z0-9]{1,5}$/, '')
  const cleaned = noExt.replace(/[\u0000-\u001f\u007f<>:"|?*]/g, '_').trim()
  return cleaned || 'document'
}

const maxNameBytes = 255
const utf8 = new TextEncoder()

// Reserve the whole ending first. encodeInto stops at a character boundary;
// the separate display-length cap must not bisect a surrogate pair either.
function withEnding(stem: string, ending: string, bytes: number, length = bytes): string {
  if (ending.length >= length) return ''
  const room = bytes - utf8.encode(ending).length
  if (room <= 0) return ''
  const { read } = utf8.encodeInto(stem, new Uint8Array(room))
  const base = stem.slice(0, Math.min(read, length - ending.length)).replace(/[\uD800-\uDBFF]$/, '')
  return base && base + ending
}

export function outName(inputName: string, suffix: string, ext: string, fallback = 'result'): string {
  const stem = safeBase(inputName)
  const build = (ending: string) => withEnding(stem, ending, maxNameBytes, 120)
  return build(`${suffix ? `-${suffix}` : ''}.${ext}`) || build(`-${fallback}.${ext}`) || build('')
}

// Keep the final extension when it fits, even after adding a collision number.
function fitName(name: string, counter = '', bytes = maxNameBytes): string {
  const dot = name.lastIndexOf('.')
  if (dot > 0) {
    const result = withEnding(name.slice(0, dot), counter + name.slice(dot), bytes)
    if (result) return result
  }
  return withEnding(name, counter, bytes) || `file${counter}`
}

export function splitBase(name: string, digits: number): string {
  const bytes = maxNameBytes - '.part'.length - digits
  const base = fitName(leafName(name), '', bytes)
  // Join applies leafName after removing the part number. Clipping can expose
  // trailing spaces/dots or a reserved name that needs an extra underscore.
  const cleaned = leafName(base)
  return cleaned.length > base.length ? fitName(cleaned, '', bytes) : cleaned
}

export const nameKey = (name: string) => name.normalize().toLowerCase()

export function uniqueNames(names: string[]): string[] {
  const used = new Set<string>()
  const counts = new Map<string, number>()
  return names.map(name => {
    const n = fitName(name)
    const key = nameKey(n)
    let out = n
    let c = counts.get(key) ?? 0
    // Keep counting until the candidate is free, so 'a-2.pdf' in the input
    // cannot collide with a generated 'a-2.pdf'.
    while (used.has(nameKey(out))) {
      c++
      out = fitName(n, `-${c + 1}`)
    }
    counts.set(key, c)
    used.add(nameKey(out))
    return out
  })
}
