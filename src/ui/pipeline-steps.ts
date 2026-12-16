import { h } from '../dom'
import type { Step, StepId } from '../job/pipeline'
import { ValidationError } from '../lib/errors'
import { parsePageList } from '../lib/pages'
import { customBookmarks, type PagePlan, PAPER } from '../lib/submission'
import { workflowPreset, type WorkflowStep } from '../lib/workflow-preset'
import protect from '../tools/defs/protect'
import { numberField, radioField, textField } from './fields'
import { ocrLanguageField } from './ocr-language'
import { targetField } from './pipeline-fields'

export interface StepFields {
  el: HTMLElement
  summary(): string
  preset(): WorkflowStep
  read(plan: PagePlan): Step
}

function radio<T extends string>(field: { label: string; choices: [T, string][] }, initial: NoInfer<T>, hint?: string) {
  return radioField(field.label, field.choices, initial, hint)
}

// These pages refer to the combined PDF, which does not exist yet. Avoid
// running any page grids or starting OCR when a preset is merely viewed.
function range(label: string, choose: boolean) {
  const field = textField(label, { value: choose ? '' : 'all', hint: 'Use all, or a list like 1-3, 5. Page numbers refer to the combined PDF.' })
  const scope = (): 'all' | 'choose' => field.get().trim().toLowerCase() === 'all' ? 'all' : 'choose'
  function indices(plan: PagePlan) {
    try { return parsePageList(field.get(), plan.pages) }
    catch { throw new ValidationError(`${label}: enter all or a list of pages between 1 and ${plan.pages}.`) }
  }
  return {
    el: field.el, indices, scope,
    spec(plan: PagePlan) { indices(plan); return field.get() },
    selected(plan: PagePlan) {
      return scope() === 'all' ? undefined : indices(plan).sort((a, b) => a - b)
    },
  }
}

export function stepFields(kind: StepId, signal: AbortSignal, preset?: WorkflowStep): StepFields {
  const choose = !!preset && 'scope' in preset.options && preset.options.scope === 'choose'
  const { sections } = workflowPreset
  switch (kind) {
    case 'rotate': {
      const pages = range('Pages to rotate', choose)
      const by = radio(sections.rotate.fields.angle, preset?.kind === kind ? preset.options.angle : '90')
      return {
        el: h('div', {}, pages.el, by.el),
        summary: () => `${by.get()}° clockwise`,
        preset: () => ({ kind, options: { angle: by.get(), scope: pages.scope() } }),
        read: plan => ({ kind, options: { angle: Number(by.get()) as 90 | 180 | 270, indices: pages.indices(plan) } }),
      }
    }
    case 'deskew': {
      const saved = preset?.kind === kind ? preset.options : undefined
      const pages = range('Pages to straighten', choose)
      const reach = radio(sections.deskew.fields.reach, saved?.reach ?? 'skewed')
      const look = radio(sections.deskew.fields.look, saved?.look ?? 'asis',
        'Clean-up affects every selected page. Changed pages become pictures and lose selectable text. Check the angles before saving.')
      return {
        el: h('div', {}, pages.el, reach.el, look.el),
        summary: () => 'Changed pages become pictures and lose selectable text.',
        preset: () => ({ kind, options: { scope: pages.scope(), reach: reach.get(), look: look.get() } }),
        read: plan => ({ kind, options: { pages: pages.spec(plan), look: look.get(), reach: reach.get() } }),
      }
    }
    case 'ocr': {
      const saved = preset?.kind === kind ? preset.options : undefined
      const language = ocrLanguageField()
      if (saved) language.set(saved.language)
      const pages = range('Pages to read', choose)
      const existing = radio(sections.ocr.fields.existing, saved?.existing ?? 'skip',
        'Pages with at least 40 characters are skipped by default. Reading them again can duplicate text.')
      const orient = radio(sections.ocr.fields.orient, saved?.orient ?? 'assume')
      return {
        el: h('div', {}, language.el, pages.el, existing.el, orient.el,
          h('p', { class: 'hint' }, 'Adds invisible text to make a searchable copy. Reading each page takes time. Check important text, especially handwriting and faint scans.')),
        summary: () => `${language.label()} · Recognition can be wrong.`,
        preset: () => ({ kind, options: { scope: pages.scope(), language: language.get(), existing: existing.get(), orient: orient.get() } }),
        read: plan => ({ kind, options: { language: language.get(), pages: pages.spec(plan), existing: existing.get(), orient: orient.get(), downloadText: false, review: 'save' } }),
      }
    }
    case 'resize': {
      const saved = preset?.kind === kind ? preset.options : undefined
      const paper = radio(sections.resize.fields.paper, saved?.paper ?? 'a4')
      const orientation = radio(sections.resize.fields.orientation, saved?.orientation ?? 'portrait',
        'Pages are centred and scaled to fit. The margins may be blank.')
      return {
        el: h('div', {}, paper.el, orientation.el),
        summary: () => `${paper.get() === 'letter' ? 'US Letter' : paper.get().toUpperCase()} · ${orientation.get()} · fit`,
        preset: () => ({ kind, options: { paper: paper.get(), orientation: orientation.get() } }),
        read() {
          const [w, ht] = PAPER[paper.get()]
          const landscape = orientation.get() === 'landscape'
          return { kind, options: { width: landscape ? ht : w, height: landscape ? w : ht, mode: 'fit' } }
        },
      }
    }
    case 'bookmarks': {
      const mode = radio(sections.bookmarks.fields.mode, preset?.kind === kind ? preset.options.mode : 'files',
        'Automatic titles are Section 1, Section 2, … or Page 1, Page 2, … in the current order. Custom page numbers stay fixed when you move files.')
      const area = h('textarea', { rows: 5, autocomplete: 'off', spellcheck: 'false', id: 'workflow-bookmark-list', 'aria-describedby': 'workflow-bookmark-help', placeholder: '1 Introduction\n> 2 Background\n4 Methods' })
      const custom = h('div', { class: 'field', hidden: mode.get() !== 'custom' }, h('label', { for: area.id }, 'Bookmark list'), area,
        h('span', { class: 'hint', id: 'workflow-bookmark-help' }, 'One per line: page number, space, title. Prefix a child with > and a grandchild with >>.'))
      mode.onChange(() => { custom.hidden = mode.get() !== 'custom' })
      return {
        el: h('div', {}, mode.el, custom),
        summary: () => `${mode.get() === 'files' ? 'One per file' : mode.get() === 'pages' ? 'One per page' : 'Custom list'} · replaces existing bookmarks`,
        preset: () => ({ kind, options: { mode: mode.get() } }),
        read(plan) {
          if (mode.get() === 'custom') return { kind, options: customBookmarks(area.value, plan.pages) }
          const perFile = mode.get() === 'files'
          const starts = perFile ? plan.starts : Array.from({ length: plan.pages }, (_, i) => i + 1)
          return { kind, options: starts.map((page, i) => ({ page, level: 0, title: `${perFile ? 'Section' : 'Page'} ${i + 1}` })) }
        },
      }
    }
    case 'numbers': {
      const saved = preset?.kind === kind ? preset.options : undefined
      const pages = range('Pages to number', choose)
      const start = numberField('Start at', { min: 0, value: saved?.start ?? 1 })
      const position = radio(sections.numbers.fields.position, saved?.position ?? 'bottom-center')
      const format = radio(sections.numbers.fields.format, saved?.format ?? 'n')
      return {
        el: h('div', {}, pages.el, start.el, position.el, format.el),
        summary: () => `Start at ${start.input.value} · ${position.get().replace('-', ' ')}`,
        preset: () => ({ kind, options: { scope: pages.scope(), start: start.input.valueAsNumber, position: position.get(), format: format.get() } }),
        read(plan) {
          const n = start.input.valueAsNumber
          if (!Number.isSafeInteger(n) || n < 0 || !Number.isSafeInteger(n + plan.pages)) throw new ValidationError('Enter a whole starting number, 0 or more.')
          return { kind, options: { start: n, position: position.get(), format: format.get(), fontSize: 10, pages: pages.selected(plan) } }
        },
      }
    }
    case 'watermark': {
      const saved = preset?.kind === kind ? preset.options : undefined
      const pages = range('Pages to watermark', choose)
      const text = textField('Watermark text', { value: saved ? '' : 'DRAFT', hint: 'The stamp goes over the page. It does not remove or hide the underlying text.' })
      const size = numberField('Watermark size (pt)', { min: 12, max: 200, value: saved?.size ?? 60 })
      const angle = radio(sections.watermark.fields.angle, saved?.angle ?? '45')
      const opacity = radio(sections.watermark.fields.opacity, saved?.opacity ?? '0.3')
      const color = radio(sections.watermark.fields.color, saved?.color ?? 'gray')
      return {
        el: h('div', {}, text.el, pages.el, size.el, angle.el, opacity.el, color.el),
        summary: () => `${!text.get() ? 'Enter watermark text' : text.get() === 'DRAFT' ? 'DRAFT' : 'Custom text'} · ${angle.get() === '45' ? 'diagonal' : 'horizontal'} · ${size.input.value} pt`,
        preset: () => ({ kind, options: { scope: pages.scope(), size: size.input.valueAsNumber, angle: angle.get(), opacity: opacity.get(), color: color.get() } }),
        read(plan) {
          const value = text.get().trim()
          if (!value || /[\r\n\t]/.test(value)) throw new ValidationError('Enter one line of watermark text.')
          if (size.get() < 12 || size.get() > 200) throw new ValidationError('Choose a watermark size from 12 to 200 points.')
          return { kind, options: { text: value, fontSize: size.get(), opacity: Number(opacity.get()), angle: Number(angle.get()), color: color.get(), pages: pages.selected(plan) } }
        },
      }
    }
    case 'compress': {
      const saved = preset?.kind === kind ? preset.options : undefined
      const target = targetField(false)
      if (saved) target.setKB(saved.targetKB)
      const quality = radio(sections.compress.fields.quality, saved?.quality ?? '0.7')
      const resolution = radio(sections.compress.fields.resolution, saved?.resolution ?? '150')
      const grey = h('input', { type: 'checkbox', checked: saved?.grayscale })
      return {
        el: h('div', {}, target.el, quality.el, resolution.el,
          h('label', { class: 'choice' }, grey, 'Convert re-saved pictures to greyscale'),
          h('p', { class: 'hint' }, 'Some images cannot be re-saved. Later steps, including a password, can increase the file size.')),
        summary: () => `${target.summary()} · results depend on the file`,
        preset() {
          const bytes = target.read()
          return { kind, options: { targetKB: bytes === undefined ? undefined : bytes / 1024, quality: quality.get(), resolution: resolution.get(), grayscale: grey.checked } }
        },
        read: () => ({ kind, options: { target: target.read(), quality: Number(quality.get()), maxDpi: Number(resolution.get()), grayscale: grey.checked } }),
      }
    }
    case 'protect': {
      const field = protect.form({ files: [], signal })
      return { el: field.el, summary: () => 'AES-256 · always last', preset: () => ({ kind, options: {} }),
        read: () => ({ kind, options: field.read() }) }
    }
  }
}
