import type { ToolId } from './types'

// One description of how a tool treats the original PDF drives both the
// intake checks and the notices/consent controls. Keep new tools explicit.
type Effect = 'copy' | 'rebuild' | 'edit' | 'read' | 'create' | 'unlock'
const effects: Record<ToolId, Effect> = {
  merge: 'copy', split: 'copy', extract: 'copy', delete: 'copy', reorder: 'copy',
  organise: 'copy', interleave: 'copy', 'split-bookmarks': 'copy', 'blank-pages': 'copy',
  resize: 'rebuild', 'n-up': 'rebuild', booklet: 'rebuild', deskew: 'rebuild',
  rotate: 'edit', watermark: 'edit', 'page-numbers': 'edit', compress: 'edit', ocr: 'edit',
  protect: 'edit', crop: 'edit', editor: 'edit', 'image-watermark': 'edit',
  'fill-forms': 'edit', flatten: 'edit', metadata: 'edit',
  'pdf-to-images': 'read', 'pdf-to-text': 'read', inspect: 'read', 'extract-images': 'read',
  attachments: 'read', compare: 'read', 'images-to-pdf': 'create', 'photo-scan': 'create',
  unlock: 'unlock',
  submission: 'rebuild', workflows: 'rebuild', reader: 'copy', search: 'copy', duplicates: 'copy',
  'split-size': 'copy', 'split-spreads': 'rebuild', 'contact-sheet': 'rebuild',
  bookmarks: 'edit', tables: 'read', repair: 'edit',
}

// A second rewrite would invalidate the measured size or try to open an
// already-encrypted result. The metadata editor has its own explicit fields.
const skipStrip: ToolId[] = ['protect', 'metadata', 'workflows', 'submission', 'split-size']
const sideBySide: ToolId[] = ['rotate', 'resize', 'crop', 'n-up', 'booklet']

export function toolPolicy(id: ToolId) {
  const effect = effects[id]
  const modifies = effect === 'copy' || effect === 'rebuild' || effect === 'edit'
  return {
    effect, modifies,
    stripInfo: (modifies && !skipStrip.includes(id)) || effect === 'unlock',
    preview: id === 'compress' ? 'compare' : sideBySide.includes(id) ? 'live'
      : id === 'watermark' || id === 'page-numbers' || id === 'image-watermark' ? 'page' : null,
  }
}
