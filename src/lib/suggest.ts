import { TOOLS } from '../tools/registry'
import type { ToolId } from '../tools/types'
import { type FileLike, isImage, isPdf, isSupported } from './file-kind'
import { MAX_IMAGES } from './image-names'

export interface Suggestion { kind: 'pdf' | 'images' | 'mixed' | 'none'; tools: ToolId[]; skipped: number }

// Pure: looks only at name and MIME type, never at file contents.
export function suggestTools(files: FileLike[]): Suggestion {
  let pdfs = 0, images = 0
  for (const f of files) { if (isPdf(f)) pdfs++; else if (isImage(f)) images++ }
  const skipped = files.length - pdfs - images
  const count = pdfs + images
  if (!count) return { kind: 'none', tools: [], skipped }
  const kind = pdfs && images ? 'mixed' : pdfs ? 'pdf' : 'images'
  if (images > MAX_IMAGES) return { kind, tools: [], skipped }
  const accept = kind === 'images' ? 'image' : kind
  const tools = TOOLS.filter(t => (t.accept === accept || t.accept === 'mixed') && t.minFiles <= count &&
    count <= (t.maxFiles ?? Infinity) && (count === 1 || t.multiple)).map(t => t.id)
  return { kind, tools, skipped }
}

// The files of the given kind, for handing to a tool.
export function filesOfKind<T extends FileLike>(files: T[], kind: 'pdf' | 'images' | 'mixed'): T[] {
  return files.filter(kind === 'pdf' ? isPdf : kind === 'mixed' ? isSupported : isImage)
}
