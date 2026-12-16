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

export function outName(inputName: string, suffix: string, ext: string): string {
  const tail = `${suffix ? `-${suffix}` : ''}.${ext}`
  return safeBase(inputName).slice(0, 120 - tail.length) + tail
}

export const nameKey = (name: string) => name.normalize().toLowerCase()

export function uniqueNames(names: string[]): string[] {
  const used = new Set<string>()
  const counts = new Map<string, number>()
  return names.map(n => {
    const key = nameKey(n)
    let out = n
    let c = counts.get(key) ?? 0
    // Keep counting until the candidate is free, so 'a-2.pdf' in the input
    // cannot collide with a generated 'a-2.pdf'.
    while (used.has(nameKey(out))) {
      c++
      const dot = n.lastIndexOf('.')
      out = dot > 0 ? `${n.slice(0, dot)}-${c + 1}${n.slice(dot)}` : `${n}-${c + 1}`
    }
    counts.set(key, c)
    used.add(nameKey(out))
    return out
  })
}
