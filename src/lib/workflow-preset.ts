import { orderProblem, type StepId, titles } from '../job/pipeline'
import { ValidationError } from './errors'
import { amount, choice, flag, optionalAmount, type Preset, type PresetEntry, type Sections } from './presets'

// Remember that a selection must be made, never the original page numbers.
const scope = choice('Page selection', [['all', 'All pages'], ['choose', 'Enter a new page range']])
const sections = {
  sources: { title: 'Convert images and merge', fields: {
    mode: choice('Images', [['convert', 'Convert as they are'], ['scan', 'Scan photos']]),
    perspective: choice('Photo area', [['auto', 'Find document edges'], ['full', 'Whole photo']]),
    look: choice('Scan finish', [['grey', 'Greyscale'], ['colour', 'Colour'], ['bw', 'Black and white']]),
    cleanup: flag('Whiten paper and remove specks'),
    flatten: flag('Flatten filled forms before combining'),
  } },
  rotate: { title: titles.rotate, fields: {
    scope, angle: choice('Rotate by', [['90', '90° clockwise'], ['180', '180°'], ['270', '90° anticlockwise']]),
  } },
  deskew: { title: titles.deskew, fields: {
    scope, reach: choice('Tilt', [['small', 'Within 5°'], ['skewed', 'Within 20°'], ['any', 'Include sideways pages']]),
    look: choice('Deskew finish', [['asis', 'Straighten only'], ['grey', 'Greyscale'], ['bw', 'Black and white']]),
  } },
  ocr: { title: titles.ocr, fields: {
    scope, language: choice('OCR language', [['eng', 'English'], ['hin', 'Hindi'], ['guj', 'Gujarati']]),
    existing: choice('Pages with selectable text', [['skip', 'Skip them'], ['all', 'Read them too']]),
    orient: choice('Turned pages', [['assume', 'Assume upright'], ['auto', 'Detect and turn upright']]),
  } },
  resize: { title: titles.resize, fields: {
    paper: choice('Paper size', [['a4', 'A4'], ['a5', 'A5'], ['letter', 'US Letter']]),
    orientation: choice('Orientation', [['portrait', 'Portrait'], ['landscape', 'Landscape']]),
  } },
  bookmarks: { title: titles.bookmarks, fields: {
    mode: choice('Bookmark destinations', [['files', 'One per file'], ['pages', 'One per page'], ['custom', 'Custom bookmarks']]),
  } },
  numbers: { title: titles.numbers, fields: {
    scope, start: amount('Start at', 0, 999_999_999),
    position: choice('Number position', [['bottom-center', 'Bottom centre'], ['bottom-right', 'Bottom right'], ['top-right', 'Top right']]),
    format: choice('Number format', [['n', '1'], ['n-of-total', '1 of N'], ['page-n', 'Page 1']]),
  } },
  watermark: { title: titles.watermark, fields: {
    scope, size: amount('Watermark size (pt)', 12, 200),
    angle: choice('Direction', [['45', 'Diagonal'], ['0', 'Horizontal']]),
    opacity: choice('Strength', [['0.15', 'Light'], ['0.3', 'Medium'], ['0.5', 'Strong']]),
    color: choice('Watermark colour', [['gray', 'Grey'], ['red', 'Red'], ['blue', 'Blue']]),
  } },
  compress: { title: titles.compress, fields: {
    targetKB: optionalAmount('Target size in KB', 1, 1_048_576),
    quality: choice('Image quality', [['0.5', 'Low'], ['0.7', 'Medium'], ['0.85', 'High']]),
    resolution: choice('Image resolution', [['72', '72 dpi'], ['150', '150 dpi'], ['300', '300 dpi'], ['0', 'Keep resolution']]),
    grayscale: flag('Convert re-saved pictures to greyscale'),
  } },
  protect: { title: titles.protect, fields: {} },
} satisfies Record<StepId | 'sources', Sections[string]>

export type WorkflowEntry = PresetEntry<typeof sections>
export type WorkflowStep = Exclude<WorkflowEntry, { kind: 'sources' }>
export type SourcePreset = Extract<WorkflowEntry, { kind: 'sources' }>['options']

export const workflowPreset: Preset<typeof sections> = {
  tool: 'workflows', sections, maxEntries: Object.keys(sections).length,
  validate(entries) {
    const order: StepId[] = []
    for (const [i, entry] of entries.entries()) {
      if ((entry.kind === 'sources') !== (i === 0)) throw new ValidationError('Start with one set of conversion settings.')
      if (entry.kind !== 'sources') order.push(entry.kind)
    }
    const problem = orderProblem(order)
    if (problem) throw new ValidationError(problem)
  },
}

export function needsInput(entry: WorkflowEntry) {
  return entry.kind === 'protect' || entry.kind === 'watermark' ||
    (entry.kind === 'bookmarks' && entry.options.mode === 'custom') ||
    ('scope' in entry.options && entry.options.scope === 'choose')
}
