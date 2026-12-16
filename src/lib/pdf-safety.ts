import { PDFArray, PDFDict, type PDFDocument, PDFHexString, PDFName, type PDFPage, PDFRef, PDFStream, PDFString, type PDFObject } from 'pdf-lib'
import { omitUnusedXObjects } from './pdf-page-resources'

// What a source PDF carries that an operation can lose or invalidate.
// Everything here is read from the bytes in memory; nothing leaves the browser.
export interface SafetyReport {
  /** Interactive form: AcroForm fields or widget annotations. */
  hasForm: boolean
  /** Links that jump inside the document (/Dest or a GoTo action). */
  internalLinks: number
  /** A document outline (bookmarks). */
  hasOutline: boolean
  /** A filled-in signature: a /Sig value or a /ByteRange. An empty signature field does not count. */
  signed: boolean
  /** A JavaScript or Launch action anywhere in the file (links, open action, document scripts). */
  hasScripts: boolean
  /** Embedded files: a name tree, associated files or a file-attachment annotation. */
  hasAttachments: boolean
  /** Images or forms that may be shared across pages in a multipage document. */
  hasPageXObjects?: boolean
  /** Accessibility tagging (a structure tree). */
  hasTags: boolean
  /** Optional content (layers). */
  hasLayers: boolean
  /** XFA form packets (dynamic forms). */
  hasXfa: boolean
  /** Custom page labels (i, ii, 1, 2...). */
  hasPageLabels: boolean
}

const N = (s: string) => PDFName.of(s)
const isName = (o: PDFObject | undefined, s: string) => o instanceof PDFName && o.decodeText() === s

function dictOf(o: PDFObject | undefined): PDFDict | undefined {
  return o instanceof PDFDict ? o : o instanceof PDFStream ? o.dict : undefined
}

function annotsOf(page: PDFDict): PDFDict[] {
  const arr = page.lookupMaybe(N('Annots'), PDFArray)
  if (!arr) return []
  const out: PDFDict[] = []
  for (let i = 0; i < arr.size(); i++) {
    const d = arr.lookupMaybe(i, PDFDict)
    if (d) out.push(d)
  }
  return out
}

function hasPageXObjects(page: PDFPage): boolean {
  try { return !!page.node.Resources()?.lookupMaybe(PDFName.XObject, PDFDict)?.keys().length }
  catch { return true } // uncertain resources should not prevent intake
}

// Where an annotation's internal destination lives, if it has one.
function destHolder(a: PDFDict): { holder: PDFDict; key: PDFName; dest: PDFObject | undefined } | null {
  if (a.has(N('Dest'))) return { holder: a, key: N('Dest'), dest: a.lookup(N('Dest')) }
  const act = a.lookupMaybe(N('A'), PDFDict)
  if (act && isName(act.lookup(N('S')), 'GoTo')) return { holder: a, key: N('A'), dest: act.lookup(N('D')) }
  return null
}

// A JavaScript or Launch action in this object or in the direct dictionaries and arrays
// nested in it (actions are usually written inline in an annotation's /A or the catalog).
function hasScriptAction(o: PDFObject, depth = 0): boolean {
  if (depth > 8) return false
  if (o instanceof PDFDict) {
    const s = o.get(N('S'))
    if (isName(s, 'JavaScript') || isName(s, 'Launch')) return true
    for (const [, v] of o.entries()) if (!(v instanceof PDFRef) && hasScriptAction(v, depth + 1)) return true
  } else if (o instanceof PDFArray) {
    for (const v of o.asArray()) if (!(v instanceof PDFRef) && hasScriptAction(v, depth + 1)) return true
  }
  return false
}

export function inspectDoc(doc: PDFDocument): SafetyReport {
  const cat = doc.catalog
  const r: SafetyReport = {
    hasForm: false, internalLinks: 0, hasOutline: cat.has(N('Outlines')), signed: false,
    hasScripts: false, hasAttachments: cat.has(N('AF')) || !!cat.lookupMaybe(N('Names'), PDFDict)?.has(N('EmbeddedFiles')),
    hasTags: cat.has(N('StructTreeRoot')), hasLayers: cat.has(N('OCProperties')), hasXfa: false, hasPageLabels: cat.has(N('PageLabels')),
  }
  const form = cat.lookupMaybe(N('AcroForm'), PDFDict)
  r.hasXfa = !!form?.has(N('XFA'))
  const fields = form?.lookupMaybe(N('Fields'), PDFArray)
  if (fields && fields.size() > 0) r.hasForm = true
  const pages = doc.getPages()
  for (const page of pages) {
    if (pages.length > 1 && !r.hasPageXObjects && hasPageXObjects(page)) r.hasPageXObjects = true
    if (page.node.has(N('AF'))) r.hasAttachments = true
    for (const a of annotsOf(page.node)) {
      if (isName(a.lookup(N('Subtype')), 'Widget')) r.hasForm = true
      if (a.has(N('AF')) || isName(a.lookup(N('Subtype')), 'FileAttachment')) r.hasAttachments = true
      if (destHolder(a)) r.internalLinks++
    }
  }
  for (const [, obj] of doc.context.enumerateIndirectObjects()) {
    const d = dictOf(obj)
    if (!d) continue
    if (d.has(N('ByteRange')) || (isName(d.lookup(N('FT')), 'Sig') && d.has(N('V')))) r.signed = true
    if (!r.hasScripts && hasScriptAction(d)) r.hasScripts = true
  }
  return r
}

// copyPages follows every reference it meets, so anything on a kept page that
// points (directly or through a chain) at another page drags that page, and
// through its /Parent the whole source page tree, into the output as an orphan
// object, with the content the user removed. It also never points a link at
// the copy of a page it also copied. So, for the copy only, these are taken
// off the kept pages (restore() puts them back: split copies many groups from
// one loaded document, and relink() re-aims internal links whose target page
// is among the copied pages; links to pages that are not copied are dropped):
//   - page: /AA (open/close actions), /B (article beads, which chain to beads
//     on other pages), file attachments and /AF (associated files);
//   - annotation: /P (back-pointer to its page), /Dest and GoTo /A, /AA
//     (additional actions), /Next on its action (chained actions), an /A of
//     any type that can name pages, fields or annotations, and /Parent, /IRT
//     or /Popup unless they point at an annotation on the same page. A form
//     widget's /Parent is its field, whose /Kids are widgets on other pages:
//     the output has no AcroForm, so widgets keep only their appearance.
// dropOrphanPages() is the backstop for page references missed here.
export interface CopyGuard { restore(): void; relink(copied: PDFPage[]): void }

// Actions that cannot reach another page, field or annotation of this file.
// JavaScript and Launch are not in this set: the copy drops them (the notice says so) instead of
// carrying a script into a file the recipient may open in Acrobat.
const SAFE_ACTIONS = new Set(['URI', 'GoToR', 'GoToE', 'Named'])
const SIBLING_KEYS = ['Parent', 'IRT', 'Popup'] as const

const isStr = (o: PDFObject | undefined): o is PDFString | PDFHexString => o instanceof PDFString || o instanceof PDFHexString

// Looks a string key up in a name tree (/Names pairs and /Kids), with a visit cap against loops.
function nameTreeFind(root: PDFDict | undefined, key: string): PDFObject | undefined {
  const stack = root ? [root] : []
  const seen = new Set<PDFDict>()
  while (stack.length && seen.size < 10000) {
    const node = stack.pop()!
    if (seen.has(node)) continue
    seen.add(node)
    const names = node.lookupMaybe(N('Names'), PDFArray)
    if (names) for (let i = 0; i + 1 < names.size(); i += 2) {
      const k = names.lookup(i)
      if (isStr(k) && k.decodeText() === key) return names.lookup(i + 1)
    }
    const kids = node.lookupMaybe(N('Kids'), PDFArray)
    if (kids) for (let i = kids.size() - 1; i >= 0; i--) {
      const child = kids.lookupMaybe(i, PDFDict)
      if (child) stack.push(child)
    }
  }
  return undefined
}

// A destination as an explicit array, whether written as an array, a name (old /Dests
// dictionary) or a string (/Names /Dests tree), as Word, LaTeX and Chrome write them.
export function resolveDest(src: PDFDocument, dest: PDFObject | undefined): PDFObject | undefined {
  let d = dest
  if (d instanceof PDFName) d = src.catalog.lookupMaybe(N('Dests'), PDFDict)?.lookup(d)
  else if (isStr(d)) d = nameTreeFind(src.catalog.lookupMaybe(N('Names'), PDFDict)?.lookupMaybe(N('Dests'), PDFDict), d.decodeText())
  return d instanceof PDFDict ? d.lookup(N('D')) : d
}

export function neutraliseForCopy(src: PDFDocument, keep: number[]): CopyGuard {
  const pages = src.getPages()
  const firstPos = new Map<PDFRef, number>()
  keep.forEach((idx, pos) => { const p = pages[idx]; if (p && !firstPos.has(p.ref)) firstPos.set(p.ref, pos) })
  const undo: (() => void)[] = []
  const take = (d: PDFDict, key: string | PDFName) => {
    const k = typeof key === 'string' ? N(key) : key
    const v = d.get(k)
    if (v === undefined) return
    d.delete(k)
    undo.push(() => d.set(k, v))
  }
  const links: { pos: number; annotIndex: number; key: 'Dest' | 'A'; targetPos: number; rest: PDFObject[] }[] = []
  const selected: PDFPage[] = []
  keep.forEach((idx, pos) => {
    const page = pages[idx]
    if (!page || firstPos.get(page.ref) !== pos) return
    selected.push(page)
    take(page.node, 'AA')
    take(page.node, 'B')
    take(page.node, 'AF')
    let arr = page.node.Annots()
    if (!arr) return
    // Filter before computing sibling refs and link positions. A popup or
    // reply must not pull an omitted attachment back through /Parent or /IRT.
    // Replace the array on this page only; even /Annots can be shared.
    const retained = arr.asArray().filter(ref => {
      const annot = src.context.lookup(ref)
      if (!(annot instanceof PDFDict)) return true
      const subtype = annot.lookup(N('Subtype'))
      if (isName(subtype, 'FileAttachment')) return false
      const parent = isName(subtype, 'Popup') ? annot.lookup(N('Parent')) : undefined
      return !(parent instanceof PDFDict && isName(parent.lookup(N('Subtype')), 'FileAttachment'))
    })
    if (retained.length !== arr.size()) {
      take(page.node, 'Annots')
      if (!retained.length) return
      arr = src.context.obj(retained)
      page.node.set(N('Annots'), arr)
    }
    const siblings = new Set<PDFRef>()
    for (let i = 0; i < arr.size(); i++) { const r = arr.get(i); if (r instanceof PDFRef) siblings.add(r) }
    for (let i = 0; i < arr.size(); i++) {
      const a = arr.lookupMaybe(i, PDFDict)
      if (!a) continue
      take(a, 'P')
      take(a, 'AA')
      take(a, 'AF')
      for (const k of SIBLING_KEYS) {
        const v = a.get(N(k))
        if (v !== undefined && !(v instanceof PDFRef && siblings.has(v))) take(a, k)
      }
      const h = destHolder(a)
      if (h) {
        const dest = resolveDest(src, h.dest)
        const first = dest instanceof PDFArray ? dest.get(0) : undefined
        const targetPos = first instanceof PDFRef ? firstPos.get(first) : undefined
        if (targetPos !== undefined && dest instanceof PDFArray) {
          links.push({ pos, annotIndex: i, key: h.key.decodeText() as 'Dest' | 'A', targetPos, rest: dest.asArray().slice(1) })
        }
        take(a, h.key.decodeText())
      }
      const act = a.lookupMaybe(N('A'), PDFDict)
      if (act) {
        const s = act.lookup(N('S'))
        // A GoTo action can also reach the file spec of an omitted attachment.
        const file = act.lookup(N('F'))
        if (s instanceof PDFName && SAFE_ACTIONS.has(s.decodeText()) && !(file instanceof PDFDict && file.has(N('EF')))) take(act, 'Next')
        else take(a, 'A')
      }
    }
  })
  if (selected.length < pages.length) omitUnusedXObjects(selected, take)
  return {
    restore() { for (const u of undo.reverse()) u() },
    relink(copied) {
      for (const l of links) {
        const page = copied[l.pos]
        const target = copied[l.targetPos]
        const arr = page?.node.lookupMaybe(N('Annots'), PDFArray)
        const a = arr?.lookupMaybe(l.annotIndex, PDFDict)
        if (!a || !target) continue
        const dest = page!.doc.context.obj([target.ref, ...l.rest])
        if (l.key === 'Dest') a.set(N('Dest'), dest)
        else a.set(N('A'), page!.doc.context.obj({ Type: 'Action', S: 'GoTo', D: dest }))
      }
    },
  }
}

const isPageDict = (o: PDFObject | undefined) => o instanceof PDFDict && isName(o.get(N('Type')), 'Page')

/** Refs of every /Type /Page object in the document's object table. */
export function pageObjectRefs(doc: PDFDocument): Set<PDFRef> {
  const out = new Set<PDFRef>()
  for (const [ref, obj] of doc.context.enumerateIndirectObjects()) if (isPageDict(obj)) out.add(ref)
  return out
}

// The backstop after copyPages: the output must contain exactly the page
// objects it had before plus the pages just copied. Any other page object
// arrived through a reference chain neutraliseForCopy did not cut; it is
// deleted (references to it become null) and pruneUnreachable() then drops
// the content it alone pointed to. Returns how many were removed.
export function dropOrphanPages(out: PDFDocument, before: Set<PDFRef>, copied: PDFPage[]): number {
  const expected = new Set<PDFRef>([...before, ...copied.map(p => p.ref)])
  let removed = 0
  for (const ref of pageObjectRefs(out)) {
    if (!expected.has(ref)) { out.context.delete(ref); removed++ }
  }
  return removed
}

/** Deletes every indirect object not reachable from the trailer (call right before saving). */
export function pruneUnreachable(doc: PDFDocument): void {
  const ctx = doc.context
  const seen = new Set<PDFRef>()
  const stack: PDFObject[] = Object.values(ctx.trailerInfo).filter((o): o is PDFObject => o !== undefined)
  while (stack.length) {
    const o = stack.pop()!
    if (o instanceof PDFRef) {
      if (seen.has(o)) continue
      seen.add(o)
      const target = ctx.lookup(o)
      if (target) stack.push(target)
    } else if (o instanceof PDFDict) {
      for (const [, v] of o.entries()) stack.push(v)
    } else if (o instanceof PDFStream) {
      for (const [, v] of o.dict.entries()) stack.push(v)
    } else if (o instanceof PDFArray) {
      stack.push(...o.asArray())
    }
  }
  for (const [ref] of ctx.enumerateIndirectObjects()) if (!seen.has(ref)) ctx.delete(ref)
}
