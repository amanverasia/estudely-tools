import { translate } from '../i18n/translate'
import { ValidationError } from '../lib/errors'
import { amount, choice, flag, multiple, optionalAmount, type Preset, type PresetEntry } from '../lib/presets'
import { presetControls } from '../ui/preset-controls'
import { formats, type Rule } from './packet-rules'
import { size } from './pixels'
import { checkedLimits, effectiveLimits, sizeCap, type SizeMode, type SizeRule } from './portal-limits'
import type { KitFields } from './requirements-preview'
import type { Editor } from './types'

const convention = {
  unit: choice('File size unit', [
    ['binary', 'KB (1,024 bytes)'], ['decimal', 'KB (1,000 bytes)'], ['both', 'Fit both KB limits'], ['bytes', 'Exact bytes'],
  ]),
  strictMax: flag('Strict maximum (under)'),
}
const max = sizeCap('bytes')
const limits = {
  ...convention, minKB: amount('Minimum size', 0, max), maxKB: amount('Maximum size', 1, max),
}
const picture = {
  format: choice('Image format', [['JPEG', 'JPEG'], ['PNG', 'PNG'], ['WebP', 'WebP']]),
  width: amount('Image width (px)', 1, 16384), height: amount('Image height (px)', 1, 16384), ...limits,
}
const kit = {
  photo: { title: 'Photograph', fields: picture },
  signature: { title: 'Signature', fields: picture },
  certificates: { title: 'Certificates', fields: {
    required: flag('Require a certificate PDF'), ...limits,
    straighten: flag('Find paper edges in photos and straighten certificate scans'),
  } },
}
export const examPreset: Preset<typeof kit> = {
  tool: 'exam-pack', sections: kit, maxEntries: 3,
  validateEntry({ kind, options }) {
    checkedLimits(options)
    if (kind !== 'certificates') size(options.width, options.height)
  },
  validate(entries) {
    if (entries.map(e => e.kind).join() !== 'photo,signature,certificates')
      throw new ValidationError('Choose a complete exam kit preset.')
  },
}

function sizeSummary(rule: SizeRule & SizeMode) {
  const unit = convention.unit.choices.find(([v]) => v === rule.unit)![1]
  const upper = rule.maxKB === undefined ? '' : `${rule.strictMax ? '<' : '≤'} ${rule.maxKB}`
  const bounds = [rule.minKB === undefined ? '' : `≥ ${rule.minKB}`, upper].filter(Boolean).join(', ')
  return [bounds, translate(unit), translate(effectiveLimits(rule))].filter(Boolean).join(' · ')
}
const required = (on: boolean) => translate(on ? 'Required' : 'Optional')
type Kit = { photo: KitFields; signature: KitFields; certificates: KitFields; straighten: HTMLInputElement; signed: HTMLInputElement }

function readLimits(fields: KitFields) {
  const { unit, strictMax } = fields.getSizeMode()
  return { unit, strictMax, minKB: fields.minKB.valueAsNumber, maxKB: fields.maxKB.valueAsNumber }
}
function readPicture(fields: KitFields) {
  const { width, height, format } = fields.picture!
  return { format: format.get(), width: width.valueAsNumber, height: height.valueAsNumber, ...readLimits(fields) }
}

export function examPresets(editor: Pick<Editor, 'signal'>, fields: Kit, resetDraft?: () => void) {
  return presetControls({
    spec: examPreset, signal: editor.signal,
    notice: 'Applying clears pasted instructions and signed PDF approval. Check framing and signature cleanup for the selected images.',
    read: () => [
      { kind: 'photo', options: readPicture(fields.photo) },
      { kind: 'signature', options: readPicture(fields.signature) },
      { kind: 'certificates', options: {
        ...readLimits(fields.certificates), required: fields.certificates.required!.checked, straighten: fields.straighten.checked,
      } },
    ],
    describe({ kind, options }) {
      return kind === 'certificates'
        ? `PDF · ${required(options.required)} · ${sizeSummary(options)} · ${translate(options.straighten ? 'Straighten scans' : 'Keep original angles')}`
        : `${required(true)} · ${options.format} · ${options.width} × ${options.height} px · ${sizeSummary(options)}`
    },
    apply(entries) {
      fields.signed.checked = false
      resetDraft?.()
      for (const { kind, options } of entries) {
        const part = fields[kind]
        if (kind === 'certificates') {
          part.required!.checked = options.required
          fields.straighten.checked = options.straighten
        } else {
          const { width, height, format } = part.picture!
          width.value = String(options.width)
          height.value = String(options.height)
          format.set(options.format)
        }
        part.minKB.value = String(options.minKB)
        part.maxKB.value = String(options.maxKB)
        part.setSizeMode({ unit: options.unit, strictMax: options.strictMax })
        // Invalidate each kit part's cache, including a previously signed PDF.
        part.group.dispatchEvent(new Event('input', { bubbles: true }))
      }
    },
  })
}

const packet = {
  role: { title: 'Document role', fields: {
    role: choice('Document role', [['Photograph', 'Photograph'], ['Signature', 'Signature'],
      ['Certificates', 'Certificates'], ['Document', 'Numbered document']]),
    required: flag('Required'), formats: multiple('Allowed formats', formats),
    width: optionalAmount('Image width (px)', 1, 100000), height: optionalAmount('Image height (px)', 1, 100000),
    pageWidth: optionalAmount('Page width (mm)', 0.1, 5080, 0.1), pageHeight: optionalAmount('Page height (mm)', 0.1, 5080, 0.1),
    minPages: optionalAmount('Minimum pages', 1, 100000), maxPages: optionalAmount('Maximum pages', 1, 100000),
    ...convention, minKB: optionalAmount('Minimum size', 0, max), maxKB: optionalAmount('Maximum size', 1, max),
  } },
}
type Role = PresetEntry<typeof packet>['options']
export const packetPreset: Preset<typeof packet> = {
  tool: 'packet', sections: packet, maxEntries: 30,
  validateEntry({ options: rule }) {
    checkedLimits(rule)
    if (rule.strictMax && rule.maxKB === undefined) throw new ValidationError('Set a maximum size to use a strict limit.')
    if (rule.minPages && rule.maxPages && rule.minPages > rule.maxPages)
      throw new ValidationError('Maximum pages must be at least the minimum.')
    if (!rule.formats.includes('PDF') && (rule.pageWidth || rule.pageHeight || rule.minPages || rule.maxPages))
      throw new ValidationError('Allow PDF or clear the page requirements.')
    if (!rule.formats.some(f => f !== 'PDF') && (rule.width || rule.height))
      throw new ValidationError('Allow an image format or clear the pixel dimensions.')
  },
}

function readRole(rule: Rule): Role {
  // Custom labels can contain names or instructions. Keep only stock choices.
  const { role, required, formats, width, height, pageWidth, pageHeight, minPages, maxPages, minKB, maxKB } = rule
  return {
    role: role === 'Photograph' || role === 'Signature' || role === 'Certificates' ? role : 'Document',
    required, formats, width, height, pageWidth, pageHeight, minPages, maxPages, minKB, maxKB,
    unit: rule.unit ?? 'binary', strictMax: maxKB !== undefined && !!rule.strictMax,
  }
}
function roleName(rule: Role, index: number) {
  return rule.role === 'Document' ? `Document ${index + 1}` : rule.role
}

export function packetPresets(editor: Pick<Editor, 'signal' | 'changed'>, read: () => Rule[], replace: (rules: Rule[]) => void) {
  return presetControls({
    spec: packetPreset, signal: editor.signal,
    notice: 'Custom role names become numbered documents. Applying replaces the roles and corrections. Check file assignments and rename roles as needed.',
    read: () => read().map(rule => ({ kind: 'role' as const, options: readRole(rule) })),
    describe({ options: rule }, i) {
      const { width, height, pageWidth, pageHeight, minPages, maxPages } = rule
      const role = rule.role === 'Document' ? `${translate('Document')} ${i + 1}` : translate(rule.role)
      const any = translate('any')
      return [role, required(rule.required), rule.formats.join(' / '),
        (width || height) && `${width ?? any} × ${height ?? any} px`,
        (pageWidth || pageHeight) && `${pageWidth ?? any} × ${pageHeight ?? any} mm`,
        (minPages || maxPages) && `${minPages ?? 1}–${maxPages ?? '∞'} ${translate('pages')}`,
        sizeSummary(rule)].filter(Boolean).join(' · ')
    },
    apply(entries) {
      replace(entries.map(({ options }, i) => ({ ...options, role: roleName(options, i) })))
      editor.changed()
    },
  })
}
