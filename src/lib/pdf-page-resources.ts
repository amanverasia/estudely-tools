import { strFromU8 } from 'fflate'
import { PDFDict, PDFName, PDFStream, type PDFObject, type PDFPage } from 'pdf-lib'
import { pageContentBytes, streamBytes } from './page-content'

const N = PDFName.of

// Patterns, Type 3 glyphs and transparency groups have further drawing streams
// of their own. Leave resources alone if we cannot account for all their uses.
function indirectDrawing(resources: PDFDict): boolean {
  if (resources.lookupMaybe(N('Pattern'), PDFDict)?.keys().length) return true
  const fonts = resources.lookupMaybe(PDFName.Font, PDFDict)
  if (fonts?.keys().some(k => fonts.lookup(k, PDFDict).lookup(N('Subtype')) === N('Type3'))) return true
  const states = resources.lookupMaybe(PDFName.ExtGState, PDFDict)
  return !!states?.keys().some(k => {
    const state = states.lookup(k, PDFDict)
    return state.has(N('SMask')) || state.has(PDFName.Font)
  })
}

// A resource map can serve several pages, nested forms and appearances. First
// collect the union of their uses, without changing any dictionaries. An
// undecodable stream could reference any of them, so abandon pruning on doubt.
function unusedXObjects(pages: PDFPage[]) {
  const unused = new Map<PDFDict, Map<string, PDFName>>()
  const checked = new Set<PDFDict>()
  const pending: { stream: PDFStream; parent?: PDFDict }[] = []

  function scan(resources: PDFDict | undefined, read: () => Uint8Array | null): boolean {
    if (!resources) return true
    if (!checked.has(resources)) {
      if (indirectDrawing(resources)) return false
      checked.add(resources)
    }
    const objects = resources.lookupMaybe(PDFName.XObject, PDFDict)
    if (!objects) return true
    let names = unused.get(objects)
    if (!names) {
      names = new Map()
      for (const key of objects.keys()) {
        const obj = objects.lookup(key, PDFStream)
        const type = obj.dict.lookup(N('Subtype'))
        if (type !== N('Image') && type !== N('Form')) return false
        const name = key.decodeText()
        if (/#[\da-f]{2}/i.test(name)) return false // ambiguous literal escape in a resource key
        names.set(name, key)
      }
      unused.set(objects, names)
    }
    if (!names.size) return true
    const bytes = read()
    if (!bytes) return false
    // Every Do operand is a PDF name. Count *any* occurrence, even one in
    // a string, comment or inline image: a false positive only retains extra
    // data. Preserve bytes 0x80–ff and use PDF delimiters, not JS whitespace.
    for (const match of strFromU8(bytes, true).matchAll(/\/([^\0\t\n\f\r ()<>[\]{}/%]*)/g)) {
      const name = match[1]!.replace(/#([\da-f]{2})/gi, (_, hex) => String.fromCharCode(Number.parseInt(hex, 16)))
      const key = names.get(name)
      if (!key) continue
      names.delete(name) // visit each form once per resource map, even in cycles
      const stream = objects.lookup(key, PDFStream)
      if (stream.dict.lookup(N('Subtype')) === N('Form')) pending.push({ stream, parent: resources })
      if (!names.size) break
    }
    return true
  }

  // /AP has normal, rollover and down entries. Each can itself be a map
  // from appearance state names to streams (for example a checked widget).
  function appearance(obj: PDFObject | undefined, parent: PDFDict | undefined, depth = 0): boolean {
    if (obj instanceof PDFStream) { pending.push({ stream: obj, parent }); return true }
    return obj instanceof PDFDict && depth < 2 && obj.keys().every(k => appearance(obj.lookup(k), parent, depth + 1))
  }

  for (const page of pages) {
    const resources = page.node.Resources()
    if (!scan(resources, () => pageContentBytes(page))) return null
    const annotations = page.node.Annots()
    if (!annotations) continue
    for (let i = 0; i < annotations.size(); i++) {
      const annot = annotations.lookup(i, PDFDict)
      if (annot.has(N('AP')) && !appearance(annot.lookup(N('AP')), resources)) return null
    }
  }
  for (const { stream, parent } of pending) {
    const resources = stream.dict.lookupMaybe(PDFName.Resources, PDFDict) ?? parent
    if (!scan(resources, () => streamBytes(stream))) return null
  }
  return unused
}

/** Temporarily detach unused image/form entries before pdf-lib copies their streams. */
export function omitUnusedXObjects(pages: PDFPage[], omit: (dict: PDFDict, key: PDFName) => void): void {
  let unused: ReturnType<typeof unusedXObjects>
  try { unused = unusedXObjects(pages) } catch { return } // malformed or unsupported resources
  if (!unused) return
  for (const [objects, names] of unused) for (const key of names.values()) omit(objects, key)
}
