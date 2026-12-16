import { ValidationError } from './errors'

// The same closed field list types the adapters, checks both sides of the
// download boundary and builds the temporary review controls. No text fields.
export const amount = (label: string, min: number, max: number, step: 1 | 0.1 = 1) =>
  ({ type: 'number' as const, label, min, max, step, optional: false as const })
export const optionalAmount = (...args: Parameters<typeof amount>) => ({ ...amount(...args), optional: true as const })
export const flag = (label: string) => ({ type: 'flag' as const, label })
export const choice = <const T extends string>(label: string, choices: [T, string][]) =>
  ({ type: 'choice' as const, label, choices })
export const multiple = <const T extends string>(label: string, choices: readonly T[]) =>
  ({ type: 'multiple' as const, label, choices })

export type PresetField = ReturnType<typeof amount | typeof optionalAmount | typeof flag | typeof choice | typeof multiple>
type Value<F> = F extends ReturnType<typeof flag> ? boolean
  : F extends ReturnType<typeof choice> ? F['choices'][number][0]
  : F extends ReturnType<typeof multiple> ? F['choices'][number][]
  : F extends { optional: true } ? number | undefined : number
export type Sections = Record<string, { title: string; fields: Record<string, PresetField> }>
export type PresetEntry<S extends Sections> = {
  [K in keyof S & string]: { kind: K; options: { [P in keyof S[K]['fields']]: Value<S[K]['fields'][P]> } }
}[keyof S & string]
export interface Preset<S extends Sections> {
  tool: 'exam-pack' | 'packet' | 'workflows'
  sections: S
  maxEntries: number
  validateEntry?(entry: PresetEntry<S>): void
  validate?(entries: PresetEntry<S>[]): void
}

export const presetLimit = 16 * 1024
export const tooLarge = 'Choose a preset of 16 KiB or less.'
const invalid = 'Invalid preset. Check the settings or export a new preset.'

function object(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value)
}

function checkedValue(field: PresetField, value: unknown) {
  switch (field.type) {
    case 'flag':
      if (typeof value === 'boolean') return value
      break
    case 'choice':
      if (typeof value === 'string' && field.choices.some(([key]) => key === value)) return value
      break
    case 'multiple':
      if (Array.isArray(value) && value.length && value.length <= field.choices.length &&
        new Set(value).size === value.length && value.every(item => field.choices.includes(item))) return [...value]
      break
    case 'number':
      if (field.optional && value === undefined) return undefined
      if (typeof value === 'number' && value >= field.min && value <= field.max &&
        Number.isSafeInteger(field.step === 1 ? value : value * 10)) return value
      throw new ValidationError(`${field.label}: enter a value from ${field.min} to ${field.max} in steps of ${field.step}.`)
  }
  throw new ValidationError(`${field.label}: check the selected options.`)
}

export function checkedEntry<S extends Sections>({ sections, validateEntry }: Preset<S>, entry: unknown): PresetEntry<S> {
  if (!object(entry) || Object.keys(entry).length !== 2 || !Object.hasOwn(entry, 'kind') || !Object.hasOwn(entry, 'options') ||
    typeof entry.kind !== 'string' || !Object.hasOwn(sections, entry.kind) || !object(entry.options)) throw new ValidationError(invalid)
  const { kind, options } = entry
  const { fields } = sections[kind]!
  if (Object.keys(options).some(key => !Object.hasOwn(fields, key))) throw new ValidationError(invalid)
  // Reconstruct, never serialize or apply the original object.
  const clean = Object.fromEntries(Object.entries(fields).map(([key, field]) =>
    [key, checkedValue(field, Object.hasOwn(options, key) ? options[key] : undefined)]))
  const checked = { kind, options: clean } as PresetEntry<S>
  validateEntry?.(checked)
  return checked
}

export function checkedEntries<S extends Sections>(spec: Preset<S>, entries: unknown) {
  if (!Array.isArray(entries) || !entries.length || entries.length > spec.maxEntries) throw new ValidationError(invalid)
  const clean = entries.map(entry => checkedEntry(spec, entry))
  spec.validate?.(clean)
  return clean
}

export function parsePreset<S extends Sections>(spec: Preset<S>, text: string) {
  if (text.length > presetLimit || new TextEncoder().encode(text).length > presetLimit) throw new ValidationError(tooLarge)
  let value: unknown
  try { value = JSON.parse(text) } catch { throw new ValidationError('Choose a JSON preset exported by this tool.') }
  if (!object(value) || Object.keys(value).length !== 3 || !['version', 'tool', 'entries'].every(k => Object.hasOwn(value, k)))
    throw new ValidationError(invalid)
  if (value.version !== 1) throw new ValidationError('Unsupported preset version. Choose a version 1 preset.')
  if (value.tool !== spec.tool) throw new ValidationError('This preset is for a different tool.')
  return checkedEntries(spec, value.entries)
}

export function exportPreset<S extends Sections>(spec: Preset<S>, entries: PresetEntry<S>[]) {
  const text = JSON.stringify({ version: 1, tool: spec.tool, entries: checkedEntries(spec, entries) })
  if (new TextEncoder().encode(text).length > presetLimit) throw new ValidationError(tooLarge)
  return text
}
