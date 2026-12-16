import { h } from '../dom'
import type { SourceOptions } from '../job/pipeline'
import type { InputFile } from '../job/task'
import type { ScanLook } from '../lib/scan-pixels'
import { pagePlan, targetBytes } from '../lib/submission'
import type { SourcePreset } from '../lib/workflow-preset'
import { numberField, radioField } from './fields'

// Both tools use the frame's sortable file list. Only counts and destinations
// are needed here; a removed file should not stay alive through the form.
export function sourceFields(files: InputFile[]) {
  const count = h('p', { class: 'hint', 'aria-live': 'polite' })
  const mode = radioField<SourcePreset['mode']>('Images', [['convert', 'Convert as they are'], ['scan', 'Scan photos']], 'convert')
  const perspective = radioField<'auto' | 'full'>('Photo area', [['auto', 'Find document edges'], ['full', 'Whole photo']], 'auto',
    'Check the corners. Automatic cropping can be wrong. If no edge is found, the whole photo is used.')
  const look = radioField<ScanLook>('Scan finish', [['grey', 'Greyscale'], ['colour', 'Colour'], ['bw', 'Black and white']], 'grey')
  const cleanup = h('input', { type: 'checkbox', checked: true })
  const scan = h('div', { class: 'field', hidden: true }, perspective.el, look.el,
    h('label', { class: 'choice' }, cleanup, 'Whiten paper and remove specks'))
  mode.onChange(() => { scan.hidden = mode.get() !== 'scan' })
  const images = h('div', { class: 'field' }, mode.el, scan)
  const flatten = h('input', { type: 'checkbox' })
  const forms = h('div', { class: 'field' },
    h('label', { class: 'choice' }, flatten, 'Flatten filled forms before combining'),
    h('span', { class: 'hint' }, 'Makes field values part of the page so they survive resizing. They can no longer be edited. Dynamic XFA forms cannot be flattened.'))
  const el = h('div', {}, count, images, forms)
  function update(inputs: InputFile[]) {
    const plan = pagePlan(inputs)
    images.hidden = !plan.images
    forms.hidden = !inputs.some(f => f.safety?.hasForm)
    if (forms.hidden) flatten.checked = false
    const order = inputs.length > 1 ? ' Files are combined from top to bottom. Use Move up or Move down above to change the order.' : ''
    count.textContent = `One PDF · ${plan.pages} ${plan.pages === 1 ? 'page' : 'pages'}.${order}`
    return plan
  }
  let plan = update(files)
  return {
    el, plan: () => plan,
    updateFiles(inputs: InputFile[]) { plan = update(inputs); return true },
    preset(): SourcePreset {
      return { mode: mode.get(), perspective: perspective.get(), look: look.get(), cleanup: cleanup.checked, flatten: flatten.checked }
    },
    applyPreset(value: SourcePreset) {
      mode.set(value.mode)
      scan.hidden = value.mode !== 'scan'
      perspective.set(value.perspective)
      look.set(value.look)
      cleanup.checked = value.cleanup
      flatten.checked = value.flatten
    },
    read(): SourceOptions {
      const useScan = !images.hidden && mode.get() === 'scan'
      return {
        flatten: !forms.hidden && flatten.checked,
        scan: useScan ? { look: look.get(), perspective: perspective.get(), cleanup: cleanup.checked ? 'auto' : 'none', pageSize: 'fit' } : undefined,
      }
    },
  }
}

type Limit = '200' | '500' | '1024' | 'custom' | 'none'
export function targetField(required: boolean) {
  const choices: [Limit, string][] = [['200', '200 KB'], ['500', '500 KB'], ['1024', '1 MB (1,024 KB)'], ['custom', 'Custom']]
  if (!required) choices.push(['none', 'No target'])
  const target = radioField<Limit>('Target size', choices, '500',
    '1 KB = 1,024 bytes. Some sites count 1,000 bytes per KB. A smaller target can reduce image quality and resolution. Some PDFs cannot be made small enough.')
  const custom = numberField('Custom target (KB)', { min: 1, value: 750 })
  custom.el.hidden = true
  target.onChange(() => { custom.el.hidden = target.get() !== 'custom' })
  return {
    el: h('div', { class: 'field' }, target.el, custom.el),
    summary: () => target.get() === 'none' ? 'No target' : `${target.get() === 'custom' ? custom.input.value : target.get()} KB target`,
    setKB(kb: number | undefined) {
      const standard = choices.find(([key]) => Number(key) === kb)
      target.set(standard?.[0] ?? (kb === undefined && !required ? 'none' : 'custom'))
      custom.el.hidden = target.get() !== 'custom'
      if (!custom.el.hidden) custom.input.value = String(kb ?? '')
    },
    read() {
      const value = target.get()
      if (value === 'none') return undefined
      return targetBytes(value === 'custom' ? custom.get() : Number(value))
    },
  }
}
