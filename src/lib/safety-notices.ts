import { MAX_IMAGES, WARN_IMAGES } from './image-names'
import type { SafetyReport } from './pdf-safety'
import { toolPolicy } from '../tools/policy'
import type { ToolId } from '../tools/types'

export interface Inspected { name: string; type?: string; safety?: SafetyReport }

function imageNotices(files: Inspected[]): string[] {
  const out: string[] = []
  const n = files.length
  if (n > MAX_IMAGES) out.push(`${n} images is more than the limit of ${MAX_IMAGES} per run, so Run will be refused. Remove some, or make the PDF in groups and merge them.`)
  else if (n > WARN_IMAGES) out.push(`${n} images will be read into memory together. This can be slow and use a lot of memory; consider making the PDF in groups and merging them.`)
  if (files.some(f => f.type === 'image/gif' || f.type === 'image/webp')) out.push('If a GIF or WebP image is animated, only its first frame is used.')
  return out
}

// Names on the user's own screen are fine; keep a long list short.
const list = (names: string[]) => names.length <= 3 ? names.join(', ') : `${names.slice(0, 3).join(', ')} and ${names.length - 3} more`
const verb = (names: string[], one: string, many: string) => names.length === 1 ? one : many

// Plain, factual, non-blocking notices about what the chosen tool will do to
// features of the selected PDFs. The app never signs documents.
export function safetyNotices(toolId: ToolId, files: Inspected[]): string[] {
  const { effect } = toolPolicy(toolId)
  if (effect === 'create') return imageNotices(files)
  if (effect === 'unlock') {
    // The file is encrypted, so it cannot be read here before the password is entered.
    return ['Removing the password writes a new file. If this PDF is digitally signed, the signature will no longer be valid. This app cannot sign documents.']
  }
  if (effect === 'read') return []
  const seen = files.filter((f): f is Inspected & { safety: SafetyReport } => !!f.safety)
  const out = toolId === 'submission' || toolId === 'workflows'
    ? imageNotices(files.filter(f => f.type !== 'application/pdf')) : []
  const signed = seen.filter(f => f.safety.signed).map(f => f.name)
  if (toolId === 'repair' && seen.length < files.length) {
    out.push('This file could not be inspected before repair. A recovered copy may lose content or invalidate a signature. Check it against the original.')
  }
  if (signed.length) out.push(`${list(signed)} ${verb(signed, 'is', 'are')} signed. Any change breaks a signature, so the output will no longer be validly signed. This app cannot sign documents.`)
  const scripts = seen.filter(f => f.safety.hasScripts).map(f => f.name)
  if (effect === 'rebuild' && seen.length) {
    out.push('Rebuilding pages can remove links, comments, bookmarks, attachments, accessibility tags and interactive fields. Fill and flatten forms first if their values need to appear on the page.')
    if (scripts.length) out.push(toolId === 'workflows' || toolId === 'submission'
      ? 'Some steps can keep scripts and launch actions in the result. This app does not run them.'
      : 'Scripts and launch actions are not carried into rebuilt pages.')
  } else if (effect === 'copy') {
    const forms = seen.filter(f => f.safety.hasForm).map(f => f.name)
    if (forms.length) out.push(`${list(forms)} ${verb(forms, 'has', 'have')} form fields. In the output they keep their look but cannot be filled in or edited.`)
    const links = seen.filter(f => f.safety.internalLinks > 0).map(f => f.name)
    if (links.length) out.push(`${list(links)} ${verb(links, 'has', 'have')} links that jump to other pages. A link is kept only if its target page is in the output; web links are always kept.`)
    const outline = seen.filter(f => f.safety.hasOutline).map(f => f.name)
    if (outline.length) out.push(`${list(outline)} ${verb(outline, 'has', 'have')} bookmarks. They are not kept in the output.`)
    // Everything else a fresh document does not carry over.
    const lost: [keyof SafetyReport, string][] = [['hasTags', 'accessibility tags'], ['hasPageLabels', 'page labels'], ['hasAttachments', 'attached files'], ['hasLayers', 'layers'], ['hasXfa', 'dynamic (XFA) form data']]
    const names = new Set<string>(), what: string[] = []
    for (const [key, label] of lost) {
      const withIt = seen.filter(f => f.safety[key]).map(f => f.name)
      if (withIt.length) { what.push(label); withIt.forEach(n => names.add(n)) }
    }
    if (what.length) out.push(`The output is a new PDF built from the pages. ${what.join(', ')} in ${list([...names])} ${what.length === 1 && what[0] === 'dynamic (XFA) form data' ? 'is' : 'are'} not copied.`)
    if (!['merge', 'interleave', 'reorder'].includes(toolId) && seen.some(f => f.safety.hasPageXObjects))
      out.push('Shared images can remain in the PDF when their use is unclear. Do not rely on page selection to remove sensitive content.')
    if (scripts.length) out.push(`${list(scripts)} ${verb(scripts, 'has', 'have')} JavaScript or launch actions. They are removed from the output.`)
  } else if (effect === 'edit' && scripts.length) {
    out.push(`${list(scripts)} ${verb(scripts, 'has', 'have')} JavaScript or launch actions. They are kept in the output and are not run here.`)
  }
  return out
}
