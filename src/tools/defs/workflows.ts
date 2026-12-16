import { h } from '../../dom'
import { translate } from '../../i18n/translate'
import { orderProblem, type Pipeline, runPipeline, type StepId, titles } from '../../job/pipeline'
import { userMessage, ValidationError } from '../../lib/errors'
import { stopOcrEngine } from '../../lib/ocr-engine'
import type { Sections } from '../../lib/presets'
import { needsInput, type WorkflowEntry, workflowPreset, type WorkflowStep } from '../../lib/workflow-preset'
import { sourceFields } from '../../ui/pipeline-fields'
import { stepFields } from '../../ui/pipeline-steps'
import { presetControls } from '../../ui/preset-controls'
import type { ToolDef } from '../types'
import './workflows.css'

const presets: [string, StepId[]][] = [
  ['Applications', ['resize', 'compress']],
  ['Study notes', ['ocr', 'bookmarks', 'numbers']],
  ['Document prep', ['resize', 'numbers', 'watermark']],
  ['Start empty', []],
]
const available = Object.keys(titles) as StepId[]

function describe(entry: WorkflowEntry) {
  if (entry.kind === 'protect') return translate('Enter a new password and choose permissions again.')
  const section: Sections[string] = workflowPreset.sections[entry.kind]
  const options: Record<string, unknown> = entry.options
  const parts: string[] = []
  for (const [key, field] of Object.entries(section.fields)) {
    if (entry.kind === 'sources' && entry.options.mode === 'convert' && !['mode', 'flatten'].includes(key)) continue
    const value = options[key]
    if (value === undefined) { parts.push(translate('No target')); continue }
    const display = field.type === 'choice' ? translate(field.choices.find(([v]) => v === value)![1])
      : field.type === 'flag' ? translate(value ? 'Yes' : 'No') : String(value)
    parts.push(`${translate(field.label)}: ${display}`)
  }
  if (entry.kind === 'watermark') parts.push(translate('Enter new watermark text.'))
  if (entry.kind === 'bookmarks' && entry.options.mode === 'custom') parts.push(translate('Enter a new bookmark list.'))
  return parts.join(' · ')
}

interface Workflow extends Pipeline {
  indicate(step: number | null, label?: string): void
}

const def: ToolDef<Workflow> = {
  dispose: stopOcrEngine,
  form({ files, signal }) {
    const sources = sourceFields(files)
    const list = h('ol', { class: 'workflow-steps', 'aria-label': 'Workflow steps' })
    const message = h('p', { class: 'sr-only', 'aria-live': 'polite' })
    const progress = h('p', { class: 'workflow-progress', hidden: true })
    const empty = h('p', { class: 'hint' }, 'Add a step below, or run with images or multiple files to simply combine them.')
    const presetsRow = h('div', { class: 'workflow-actions', role: 'group', 'aria-label': 'Presets' })
    const addRow = h('div', { class: 'workflow-actions', role: 'group', 'aria-label': 'Add a step' })
    const el = h('div', { class: 'workflow' },
      h('h2', {}, 'Convert images and merge'), sources.el,
      h('h2', {}, 'Presets'), h('p', { class: 'hint' }, 'Choosing a preset replaces the steps and their settings.'), presetsRow,
      h('h2', {}, 'Workflow steps'),
      h('p', { class: 'hint' }, 'Run in order on the combined PDF. Deskew before OCR, then add stamps. Add bookmarks after deskew and resize. A password always goes last.'),
      list, empty, h('h2', {}, 'Add a step'), addRow, message, progress)

    type Card = ReturnType<typeof card>
    let cards: Card[] = []
    const ids = () => cards.map(c => c.kind)
    const presetButtons = presets.map(([name, kinds]) => h('button', { type: 'button', click: () => {
      loadPreset(name, kinds)
      message.textContent = `${name}: ${kinds.length ? kinds.map(k => titles[k]).join(', ') : 'all steps removed'}.`
    } }, name))
    presetsRow.append(...presetButtons)
    const addButtons = available.map(kind => h('button', { type: 'button', class: 'chip', click: () => add(kind) },
      h('span', { 'aria-hidden': 'true' }, '+ '), titles[kind]))
    addRow.append(...addButtons)

    function markPreset(active?: string) {
      presetButtons.forEach((b, i) => b.setAttribute('aria-pressed', String(presets[i]![0] === active)))
    }
    list.addEventListener('input', () => markPreset())

    function card(kind: StepId, preset?: WorkflowStep) {
      const controller = new AbortController()
      const fields = stepFields(kind, controller.signal, preset)
      const name = titles[kind]
      const number = h('span', { class: 'workflow-index', 'aria-hidden': 'true' })
      const summary = h('span', { class: 'workflow-summary' }, fields.summary())
      const edit = h('button', { type: 'button', 'aria-controls': `workflow-${kind}` })
      const up = h('button', { type: 'button', 'aria-label': `Move ${name} up`, click: () => move(kind, -1) }, 'Up')
      const down = h('button', { type: 'button', 'aria-label': `Move ${name} down`, click: () => move(kind, 1) }, 'Down')
      const removeBtn = h('button', { type: 'button', 'aria-label': `Remove ${name}`, click: () => remove(kind) }, 'Remove')
      const settings = h('div', { class: 'workflow-settings', id: `workflow-${kind}`, role: 'group', 'aria-label': `${name} settings` }, fields.el)
      const row = h('li', { 'data-step': kind },
        h('div', { class: 'workflow-head' }, number,
          h('div', {}, h('h3', {}, name), summary),
          h('div', { class: 'workflow-actions' }, edit, up, down, removeBtn)),
        settings)
      function expand(open: boolean) {
        edit.textContent = open ? 'Done' : 'Edit'
        edit.setAttribute('aria-label', open ? `Done editing ${name}` : `Edit ${name}`)
        edit.setAttribute('aria-expanded', String(open))
        settings.hidden = !open
      }
      edit.addEventListener('click', () => expand(!!settings.hidden))
      fields.el.addEventListener('input', () => { summary.textContent = fields.summary() })
      expand(!!preset && needsInput(preset))
      return { kind, row, number, up, down, edit, expand, read: fields.read, preset: fields.preset, dispose: () => controller.abort() }
    }

    function allowed(i: number, to: number) {
      if (to < 0 || to >= cards.length) return false
      const order = ids()
      order.splice(to, 0, order.splice(i, 1)[0]!)
      return !orderProblem(order)
    }

    function render(active?: string) {
      markPreset(active)
      cards.forEach((c, i) => {
        c.number.textContent = String(i + 1).padStart(2, '0')
        c.up.disabled = !allowed(i, i - 1)
        c.down.disabled = !allowed(i, i + 1)
      })
      // Move the actual nodes so typed settings and expanded panels survive.
      list.replaceChildren(...cards.map(c => c.row))
      empty.hidden = !!cards.length
      const order = ids()
      addButtons.forEach((b, i) => { b.disabled = order.includes(available[i]!) })
    }

    function loadPreset(name: string, kinds: StepId[]) {
      for (const c of cards) c.dispose()
      cards = kinds.map(kind => card(kind))
      render(name)
    }

    function add(kind: StepId) {
      const order = ids()
      // Prefer the normal preparation order, but keep any manual moves.
      const slots = Array.from({ length: order.length + 1 }, (_, i) => i)
        .filter(i => !orderProblem([...order.slice(0, i), kind, ...order.slice(i)]))
      const at = slots.find(i => i < order.length && available.indexOf(order[i]!) > available.indexOf(kind)) ?? slots.at(-1)
      if (at === undefined) return
      const next = card(kind)
      next.expand(true)
      cards.splice(at, 0, next)
      render()
      next.edit.focus()
      message.textContent = `Added ${titles[kind]} as step ${at + 1} of ${cards.length}.`
    }

    function move(kind: StepId, delta: number) {
      const i = ids().indexOf(kind), to = i + delta
      if (!allowed(i, to)) return
      const current = cards.splice(i, 1)[0]!
      cards.splice(to, 0, current)
      render()
      const button = delta < 0 ? current.up : current.down
      ;(button.disabled ? current.edit : button).focus()
      message.textContent = `Moved ${titles[kind]} to step ${to + 1} of ${cards.length}.`
    }

    function remove(kind: StepId) {
      const i = ids().indexOf(kind)
      cards.splice(i, 1)[0]!.dispose()
      render()
      const next = cards[i] ?? cards[i - 1]
      ;(next?.edit ?? addButtons[available.indexOf(kind)]!).focus()
      message.textContent = `Removed ${titles[kind]}. ${cards.length} steps left.`
    }

    loadPreset(...presets[0]!)
    presetsRow.after(presetControls({
      spec: workflowPreset, signal, describe,
      notice: 'Enter custom page ranges, bookmarks, watermark text and passwords again. Check permissions before Run.',
      read: () => [{ kind: 'sources', options: sources.preset() }, ...cards.map(c => c.preset())],
      apply(entries) {
        // Build the replacement before releasing the current fields (and
        // clearing any revealed passwords). Source file order stays in the frame.
        const [source, ...steps] = entries
        if (source?.kind !== 'sources') throw new ValidationError('Start with one set of conversion settings.')
        const next = steps.filter(step => step.kind !== 'sources').map(step => card(step.kind, step))
        sources.applyPreset(source.options)
        for (const c of cards) c.dispose()
        cards = next
        render()
        el.dispatchEvent(new Event('workflow-preset-applied', { bubbles: true }))
      },
    }))
    signal.addEventListener('abort', () => { for (const c of cards) c.dispose() }, { once: true })
    return {
      el,
      updateFiles(inputs) {
        sources.updateFiles(inputs)
        const i = ids().indexOf('protect')
        if (i >= 0) {
          cards[i]!.dispose()
          cards[i] = card('protect')
          cards[i]!.expand(true)
          render()
          message.textContent = 'The selected files changed. Enter password settings again.'
        }
        return true
      },
      read() {
        const steps = cards.map((c, i) => {
          try { return c.read(sources.plan()) }
          catch (err) {
            c.expand(true)
            c.edit.focus()
            throw new ValidationError(`Step ${i + 1}, ${titles[c.kind]}: ${userMessage(err)}`)
          }
        })
        return {
          sources: sources.read(), steps,
          indicate(step, label) {
            progress.hidden = step === null
            progress.textContent = label ?? ''
            // Preparation precedes the first editable step.
            cards.forEach((c, i) => c.row.toggleAttribute('data-running', step === i + 1))
          },
        }
      },
    }
  },
  async run(ctx, plan) {
    const clear = () => plan.indicate(null)
    ctx.signal.addEventListener('abort', clear, { once: true })
    try {
      return await runPipeline({
        ...ctx, progress(done, total, label) {
          plan.indicate(Math.floor(done), label)
          ctx.progress(done, total, label)
        },
      }, plan, 'workflow')
    } finally {
      ctx.signal.removeEventListener('abort', clear)
      if (!ctx.signal.aborted) clear()
    }
  },
}
export default def
