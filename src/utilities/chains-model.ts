import { ValidationError } from '../lib/errors'
import { isImage, isPdf, isSupported } from '../lib/file-kind'
import { maxText, maxZipTotal } from '../lib/file-limits'
import { isText } from '../tools/catalog'

// The same closed set of fields builds the controls, types the runner and
// validates both sides of the recipe boundary. No arbitrary string setting.
const integer = (label: string, initial: number, min: number, max: number) =>
  ({ kind: 'integer' as const, label, initial, min, max })
const check = (label: string, initial: boolean) => ({ kind: 'check' as const, label, initial })
function choice<const T extends string>(label: string, choices: [T, string][], initial: NoInfer<T>) {
  return { kind: 'choice' as const, label, choices, initial: initial as T }
}
export type Field = ReturnType<typeof integer | typeof check | typeof choice>
type Value = Field['initial']

const inputs = {
  images: { label: 'one or more images', many: true },
  scans: { label: 'one or more PDFs or images', many: true },
  pdf: { label: 'one PDF', many: false },
  text: { label: 'one UTF-8 text file', many: false },
  csv: { label: 'one UTF-8 CSV file', many: false },
  files: { label: 'one or more files', many: true },
}
type Input = keyof typeof inputs
type Output = 'images' | 'pdf' | 'text' | 'csv' | 'zip' | 'same'
interface Spec {
  title: string
  input: Input
  output: Output
  hint: string
  fields: Record<string, Field>
}

export const specs = {
  'resize-image': {
    title: 'Resize images', input: 'images', output: 'images',
    hint: 'Fit the longest side without enlarging. Rebuilding the first frame as PNG can increase file size.',
    fields: { side: integer('Longest side (px)', 1600, 1, 16384) },
  },
  'strip-exif': {
    title: 'Strip metadata', input: 'images', output: 'images',
    hint: 'Rebuild the first frame as PNG without the original EXIF, camera or GPS tags. Visible details remain.',
    fields: {},
  },
  'convert-image': {
    title: 'Convert images', input: 'images', output: 'images',
    hint: 'First frame only. WebP falls back to JPEG if unavailable. JPEG puts white behind transparent pixels.',
    fields: {
      format: choice('Image format', [['webp', 'WebP where available'], ['jpeg', 'JPEG'], ['png', 'PNG']], 'webp'),
      quality: integer('JPEG or WebP quality (%)', 90, 1, 100),
    },
  },
  deskew: {
    title: 'Straighten scans', input: 'scans', output: 'pdf',
    hint: 'Combine in order. Check angles and edges. Changed pages become pictures and lose selectable text. Rebuilding can remove fields, links, bookmarks, attachments and tags. Flatten filled forms first.',
    fields: {
      reach: choice('Tilt', [['small', 'Within 5°'], ['skewed', 'Within 20°'], ['any', 'Include sideways pages']], 'skewed'),
      look: choice('Finish', [['asis', 'Straighten only'], ['grey', 'Greyscale'], ['bw', 'Black and white']], 'asis'),
      edges: check('Find paper edges in photos', false),
    },
  },
  ocr: {
    title: 'Make searchable (OCR)', input: 'pdf', output: 'pdf',
    hint: 'One language per run. Recognition can be wrong, especially on faint scans and handwriting. Pages with 40 or more selectable characters are skipped by default. Re-reading can duplicate text.',
    fields: {
      language: choice('OCR language', [['eng', 'English'], ['hin', 'Hindi'], ['guj', 'Gujarati']], 'eng'),
      existing: choice('Pages with text', [['skip', 'Skip them'], ['all', 'Read them too']], 'skip'),
      orient: choice('Turned pages', [['assume', 'Assume upright'], ['auto', 'Detect orientation']], 'assume'),
      review: check('Review recognised text', true),
    },
  },
  compress: {
    title: 'Compress PDF', input: 'pdf', output: 'pdf',
    hint: 'Re-save eligible pictures as JPEG. Savings depend on the file. Keep the previous PDF if it is smaller.',
    fields: {
      quality: integer('JPEG quality (%)', 70, 1, 100),
      dpi: integer('Resolution cap (dpi)', 150, 36, 600),
      grayscale: check('Convert re-saved pictures to greyscale', false),
    },
  },
  tables: {
    title: 'Extract table', input: 'pdf', output: 'csv',
    hint: 'Pause to select a page and region and correct cells. Requires a text layer. Check hidden text and merged cells.',
    fields: {},
  },
  'clean-csv': {
    title: 'Clean CSV', input: 'csv', output: 'csv',
    hint: 'Prefix possible spreadsheet formulas, including signed numbers, with an apostrophe.',
    fields: {
      header: check('First row contains column names', true),
      trim: check('Trim spaces', true),
      unique: check('Remove duplicate rows', true),
      sort: choice('Sort by first column', [['none', 'Keep order'], ['asc', 'Ascending'], ['desc', 'Descending']], 'none'),
    },
  },
  chart: {
    title: 'Draw chart', input: 'csv', output: 'images',
    hint: 'Pause to check columns. Blank and non-numeric values are skipped. Choose at most 80 values for bars or 1,000 for a line.',
    fields: {
      style: choice('Chart type', [['bar', 'Bar'], ['line', 'Line']], 'bar'),
      header: check('Use first row as headings', true),
      label: integer('Label column', 1, 1, 200000),
      value: integer('Value column (0 for automatic)', 0, 0, 200000),
    },
  },
  'pdf-to-text': {
    title: 'Extract text', input: 'pdf', output: 'text',
    hint: 'Reads the PDF text layer in position order. Check columns and hidden text. Use OCR first for scans.',
    fields: { markers: check('Add page headings', false), review: check('Review extracted text', true) },
  },
  unwrap: {
    title: 'Unwrap lines', input: 'text', output: 'text',
    hint: 'Joins wrapped lines with a space. A blank line separates paragraphs.',
    fields: { paragraphs: check('Keep paragraph breaks', true), hyphens: check('Join words split by a hyphen', true) },
  },
  'unique-lines': {
    title: 'Remove duplicate lines', input: 'text', output: 'text',
    hint: 'Keep the first occurrence of each line, in order. Blank lines also count.',
    fields: { ignoreCase: check('Ignore case', false), trim: check('Ignore surrounding spaces', true) },
  },
  rename: {
    title: 'Rename files', input: 'files', output: 'same',
    hint: 'Number in selection order with the original extensions. Use after editing and before ZIP.',
    fields: { start: integer('Start at', 1, 0, 999999999), digits: integer('Minimum digits', 3, 1, 9) },
  },
  zip: {
    title: 'Create ZIP', input: 'files', output: 'zip',
    hint: 'Last step. Store up to 256 MiB without compression. Duplicate names are numbered.',
    fields: {},
  },
} satisfies Record<string, Spec>

export type Kind = keyof typeof specs
type Fields<K extends Kind> = (typeof specs)[K]['fields']
export type Step = { [K in Kind]: { kind: K; options: { [P in keyof Fields<K>]: Fields<K>[P] extends Field ? Fields<K>[P]['initial'] : never } } }[Kind]
export const kinds = Object.keys(specs) as Kind[]
export const presets: [string, Kind[]][] = [
  ['Photo sharing', ['resize-image', 'strip-exif', 'convert-image', 'rename', 'zip']],
  ['Searchable scans', ['deskew', 'ocr', 'compress']],
  ['PDF table to chart', ['tables', 'clean-csv', 'chart']],
  ['PDF to clean text', ['pdf-to-text', 'unwrap', 'unique-lines']],
  ['Clean extracted text', ['unwrap', 'unique-lines']],
  ['Start empty', []],
]

export function defaults(kind: Kind): Step {
  const options = Object.fromEntries(Object.entries(specs[kind].fields).map(([key, field]) => [key, field.initial]))
  return { kind, options } as Step
}

export function transition(kind: Kind) {
  const { input, output } = specs[kind]
  const result = output === 'zip' ? 'one ZIP' : output === 'same' ? 'same count'
    : output === 'images' ? input === 'csv' ? 'one PNG' : 'one per image' : inputs[output].label
  return `${inputs[input].label} → ${result}`
}

function source(files: readonly File[]): Input {
  if (files.every(isPdf)) return 'pdf'
  if (files.every(isImage)) return 'images'
  if (files.every(isSupported)) return 'scans'
  if (files.every(f => /^text\/csv(?:;|$)/i.test(f.type) || /\.csv$/i.test(f.name))) return 'csv'
  return files.every(isText) ? 'text' : 'files'
}

// With no selection the recipe may start with any input. After step one,
// enforce the same transitions as an actual run, including batch reducers.
export function orderProblem(order: readonly Kind[], files?: readonly File[]): string | undefined {
  if (!order.length) return 'Add at least one step.'
  if (new Set(order).size !== order.length) return 'Use each step only once.'
  if (files && (!files.length || files.length > 100)) return 'Select between 1 and 100 files.'
  let current: Input | 'zip' | undefined = files && source(files)
  let count = files?.length ?? 1
  let originals = true
  for (const [i, kind] of order.entries()) {
    const { input, output, title } = specs[kind]
    const step = `Step ${i + 1}, ${title}`
    const compatible = current === undefined || input === 'files' || input === current ||
      (input === 'scans' && (current === 'pdf' || current === 'images'))
    if (!compatible || (!inputs[input].many && count !== 1)) return `${step} needs ${inputs[input].label}.`
    if (originals && files) {
      if ((input === 'text' || input === 'csv') && files[0]!.size > maxText) return `${step} needs a file of 4 MiB or less.`
      if (kind === 'zip' && files.reduce((n, f) => n + f.size, 0) > maxZipTotal) return `${step} needs 256 MiB or less in total.`
    }
    if (kind === 'zip' && i < order.length - 1) return 'Create ZIP must be the last step.'
    if (kind === 'rename' && order[i + 1] && order[i + 1] !== 'zip') return 'Rename files after editing, just before ZIP or at the end.'
    if (kind === 'deskew' && order.slice(0, i).includes('ocr')) return 'Straighten scans before OCR to keep the searchable text.'
    if ((kind === 'resize-image' || kind === 'strip-exif') && order.slice(0, i).includes('convert-image'))
      return 'Resize and strip metadata before converting to keep the chosen image format.'
    if (output !== 'same') {
      current = output
      if (input !== 'images') count = 1
      originals = false
    }
  }
}

function record(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value)
}

function only(value: Record<string, unknown>, keys: string[]) {
  return Object.keys(value).length === keys.length && keys.every(key => Object.hasOwn(value, key))
}

function checkedStep(value: unknown, index: number): Step {
  const label = `Step ${index + 1}`
  if (!record(value) || !only(value, ['kind', 'options']) || typeof value.kind !== 'string' || !Object.hasOwn(specs, value.kind))
    throw new ValidationError(`${label}: unknown step or unexpected fields.`)
  const kind = value.kind as Kind
  const { title, fields } = specs[kind]
  if (!record(value.options) || !only(value.options, Object.keys(fields)))
    throw new ValidationError(`${label}, ${title}: missing or unknown settings.`)
  const options: Record<string, Value> = {}
  for (const [key, field] of Object.entries(fields) as [string, Field][]) {
    const v = value.options[key]
    if (field.kind === 'integer') {
      if (typeof v !== 'number' || !Number.isSafeInteger(v) || v < field.min || v > field.max)
        throw new ValidationError(`${label}, ${title}: ${field.label} must be a whole number from ${field.min} to ${field.max}.`)
    } else if (field.kind === 'check' ? typeof v !== 'boolean' : !field.choices.some(([option]) => option === v)) {
      throw new ValidationError(`${label}, ${title}: check the setting “${field.label}”.`)
    }
    options[key] = v as Value
  }
  return { kind, options } as Step
}

export function checkedSteps(values: readonly unknown[], files?: readonly File[]): Step[] {
  if (values.length > kinds.length) throw new ValidationError('Too many steps. Use each step only once.')
  const steps = values.map(checkedStep)
  const problem = orderProblem(steps.map(s => s.kind), files)
  if (problem) throw new ValidationError(problem)
  return steps
}

export const recipeLimit = 16 * 1024
export function parseRecipe(text: string) {
  if (text.length > recipeLimit || new TextEncoder().encode(text).length > recipeLimit)
    throw new ValidationError('Choose a recipe of 16 KiB or less.')
  let value: unknown
  try { value = JSON.parse(text) } catch { throw new ValidationError('Could not read this recipe. Choose a JSON recipe exported here.') }
  if (!record(value) || !only(value, ['version', 'steps']) || value.version !== 1 || !Array.isArray(value.steps))
    throw new ValidationError('Choose a version 1 recipe with only “version” and “steps”.')
  return checkedSteps(value.steps)
}

export function exportRecipe(steps: readonly Step[]) {
  return JSON.stringify({ version: 1, steps: checkedSteps(steps) }, null, 2)
}
