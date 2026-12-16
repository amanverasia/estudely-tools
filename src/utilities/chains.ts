import { h } from '../dom'
import { userMessage, ValidationError } from '../lib/errors'
import { stopOcrEngine } from '../lib/ocr-engine'
import { numberField, radioField } from '../ui/fields'
import { checkedSteps, defaults, exportRecipe, type Field, type Kind, kinds, orderProblem, parseRecipe,
  presets, recipeLimit, specs, type Step, transition } from './chains-model'
import { runChain } from './chains-run'
import type { Setup } from './types'
import '../tools/defs/workflows.css'
import './chains.css'

function control(field: Field, value: Field['initial']) {
  if (field.kind === 'check') {
    const input = h('input', { type: 'checkbox', checked: value === true })
    return {
      el: h('label', { class: 'choice' }, input, h('span', {}, field.label)),
      get: () => input.checked, summary: () => `${field.label}: ${input.checked ? 'yes' : 'no'}`,
    }
  }
  if (field.kind === 'integer') {
    const { el, input } = numberField(field.label, { value: Number(value), min: field.min, max: field.max })
    input.required = true
    return { el, get: () => input.valueAsNumber, summary: () => `${field.label}: ${input.value || '—'}` }
  }
  const { el, get } = radioField(field.label, field.choices, String(value))
  return { el, get, summary: () => field.choices.find(([key]) => key === get())![1] }
}

const setup: Setup = ({ options, signal, changed }) => {
  const list = h('ol', { class: 'workflow-steps', 'aria-label': 'Workflow steps' })
  const buttons = h('div', { class: 'workflow-actions', role: 'group', 'aria-label': 'Presets' })
  const additions = h('div', { class: 'workflow-actions', role: 'group', 'aria-label': 'Add a step' })
  const feedback = h('p', { 'aria-live': 'polite', class: 'hint' })
  const update = h('p', { 'aria-live': 'polite', class: 'sr-only' })
  const progress = h('p', { class: 'workflow-progress', hidden: true })
  const empty = h('p', { class: 'hint' }, 'Choose a first step below.')
  const picker = h('input', { type: 'file', 'aria-label': 'Recipe JSON', accept: '.json,application/json', hidden: true })
  const load = h('button', { type: 'button', click: () => picker.click() }, 'Import recipe')
  const save = h('button', { type: 'button' }, 'Export recipe')
  const recipe = h('div', { class: 'workflow-actions' }, load, save, picker)
  const container = h('div', { class: 'workflow chains' },
    h('h2', {}, 'Start with a preset'),
    h('p', { class: 'hint' }, 'Choosing a preset or importing a recipe replaces your steps. Your selected files stay in order.'),
    buttons, h('h2', {}, 'Workflow steps'), list, empty,
    h('h2', {}, 'Add a step'),
    h('p', { class: 'hint' }, 'Available steps fit your files and workflow. Each goes in the last compatible position. Use Up and Down to reorder.'),
    additions, update,
    h('h2', {}, 'Reuse these settings'),
    h('p', { class: 'hint' }, 'Version 1 JSON · 16 KiB maximum. Only steps and settings are saved. Files, names, text and review edits stay out of recipes.'),
    recipe, feedback, progress)
  options.append(container)
  let selected: File[] = []
  let generation = 0
  let download = ''
  type Card = ReturnType<typeof card>
  let cards: Card[] = []
  const order = () => cards.map(c => c.kind)
  const read = () => cards.map(c => c.read())
  const presetButtons = presets.map(([name, steps]) => h('button', { type: 'button', click: () => {
    replace(steps.map(defaults), name)
    update.textContent = `${name}. ${steps.length} steps.`
  } }, name))
  const addButtons = kinds.map(kind => h('button', { type: 'button', class: 'chip', click: () => add(kind) },
    h('span', { 'aria-hidden': 'true' }, '+ '), specs[kind].title))
  buttons.append(...presetButtons)
  additions.append(...addButtons)

  function card(step: Step) {
    const { kind } = step
    const { title, fields, hint } = specs[kind]
    const values = step.options as Record<string, Field['initial']>
    const controls = (Object.entries(fields) as [string, Field][]).map(([key, field]) => ({ key, ...control(field, values[key]!) }))
    const number = h('span', { class: 'workflow-index', 'aria-hidden': 'true' })
    const summary = h('p', { class: 'workflow-summary' })
    const settings = h('div', { class: 'workflow-settings', id: `chain-${kind}`, role: 'group', 'aria-label': `${title} settings` },
      ...controls.map(f => f.el))
    const edit = h('button', { type: 'button', 'aria-controls': settings.id, click: () => expand(!!settings.hidden) })
    const up = h('button', { type: 'button', 'aria-label': `Move ${title} up`, click: () => move(kind, -1) }, 'Up')
    const down = h('button', { type: 'button', 'aria-label': `Move ${title} down`, click: () => move(kind, 1) }, 'Down')
    const remove = h('button', { type: 'button', 'aria-label': `Remove ${title}`, click: () => drop(kind) }, 'Remove')
    const row = h('li', { 'data-step': kind },
      h('div', { class: 'workflow-head' }, number,
        h('div', {}, h('h3', {}, title), h('span', { class: 'workflow-summary' }, transition(kind))),
        h('div', { class: 'workflow-actions' }, controls.length ? edit : null, up, down, remove)),
      summary, h('p', { class: 'hint' }, hint), settings)
    function expand(open: boolean) {
      settings.hidden = !open || !controls.length
      edit.textContent = open ? 'Done' : 'Edit'
      edit.setAttribute('aria-expanded', String(open))
      edit.setAttribute('aria-label', open ? `Done editing ${title}` : `Edit ${title}`)
    }
    const refresh = () => { summary.textContent = controls.map(f => f.summary()).join(' · ') }
    settings.addEventListener('input', refresh)
    expand(false)
    refresh()
    return {
      kind, row, up, down, number, focus: controls.length ? edit : remove, expand, summary,
      read: () => ({ kind, options: Object.fromEntries(controls.map(c => [c.key, c.get()])) }) as Step,
    }
  }

  function slot(kind: Kind) {
    const ids = order()
    if (ids.includes(kind)) return -1
    for (let i = ids.length; i >= 0; i--) {
      const candidate = [...ids.slice(0, i), kind, ...ids.slice(i)]
      if (!orderProblem(candidate, selected.length ? selected : undefined)) return i
    }
    return -1
  }
  function available() {
    addButtons.forEach((b, i) => { b.disabled = slot(kinds[i]!) === -1 })
  }
  function refresh(preset?: string) {
    generation++
    feedback.textContent = ''
    presetButtons.forEach((b, i) => { b.setAttribute('aria-pressed', String(presets[i]![0] === preset)) })
    try { checkedSteps(read()); save.disabled = false }
    catch (err) {
      save.disabled = true
      if (!selected.length && cards.length) feedback.textContent = userMessage(err)
    }
  }
  function render(preset?: string) {
    cards.forEach((c, i) => {
      c.number.textContent = String(i + 1).padStart(2, '0')
      c.up.disabled = i === 0
      c.down.disabled = i === cards.length - 1
    })
    list.replaceChildren(...cards.map(c => c.row))
    empty.hidden = !!cards.length
    available()
    refresh(preset)
  }
  function replace(steps: Step[], preset?: string) {
    cards = steps.map(card)
    render(preset)
    changed()
  }
  function add(kind: Kind) {
    const at = slot(kind)
    if (at < 0) return
    const next = card(defaults(kind))
    cards.splice(at, 0, next)
    render()
    next.expand(true)
    next.focus.focus()
    update.textContent = `Added ${specs[kind].title} at step ${at + 1}.`
    changed()
  }
  function move(kind: Kind, by: number) {
    const i = order().indexOf(kind), to = i + by
    if (to < 0 || to >= cards.length) return
    const current = cards.splice(i, 1)[0]!
    cards.splice(to, 0, current)
    render()
    const button = by < 0 ? current.up : current.down
    ;(button.disabled ? current.focus : button).focus()
    update.textContent = `Moved ${specs[kind].title} to step ${to + 1}.`
    changed()
  }
  function drop(kind: Kind) {
    const i = order().indexOf(kind)
    cards.splice(i, 1)
    render()
    ;(cards[i]?.focus ?? cards[i - 1]?.focus ?? addButtons[kinds.indexOf(kind)]!).focus()
    update.textContent = `Removed ${specs[kind].title}. ${cards.length} steps left.`
    changed()
  }
  list.addEventListener('input', () => refresh())
  // A failed import must not clear a valid plan or its downloads.
  picker.addEventListener('input', e => e.stopPropagation())
  picker.addEventListener('change', async () => {
    const file = picker.files?.[0]
    picker.value = ''
    if (!file) return
    const current = ++generation
    feedback.textContent = 'Checking recipe…'
    try {
      if (file.size > recipeLimit) throw new ValidationError('Choose a recipe of 16 KiB or less.')
      const text = await file.text()
      if (current !== generation || signal.aborted) return
      const steps = parseRecipe(text)
      replace(steps)
      feedback.textContent = `Imported ${steps.length} steps. Review settings before Run.`
    } catch (err) {
      if (current === generation && !signal.aborted)
        feedback.textContent = err instanceof ValidationError ? err.message : 'Could not read this recipe. Select it again.'
    }
  })
  function revoke() {
    if (download) URL.revokeObjectURL(download)
    download = ''
  }
  save.addEventListener('click', () => {
    try {
      const content = exportRecipe(read())
      revoke()
      download = URL.createObjectURL(new Blob([content], { type: 'application/json' }))
      const link = h('a', { href: download, download: 'workflow-recipe.json', target: '_blank', rel: 'noopener', hidden: true })
      document.body.append(link)
      try { link.click() } finally { link.remove() }
      feedback.textContent = 'Exported settings only.'
    } catch (err) { feedback.textContent = userMessage(err) }
  })
  signal.addEventListener('abort', () => {
    generation++
    selected = []
    revoke()
    stopOcrEngine()
  }, { once: true })
  const [name, initial] = presets[0]!
  cards = initial.map(defaults).map(card)
  render(name)
  return {
    selection(files) { selected = files; available() },
    validate() {
      try { checkedSteps(read(), selected) }
      catch (err) { return userMessage(err) }
    },
    async run(ctx) {
      generation++
      feedback.textContent = ''
      const report = h('ol')
      const clear = () => {
        for (const c of cards) c.row.removeAttribute('data-running')
        progress.hidden = true
        progress.textContent = ''
      }
      ctx.signal.addEventListener('abort', clear, { once: true })
      try {
        const result = await runChain({
          ...ctx, progress(message, done, total) {
            if (ctx.signal.aborted) return
            progress.hidden = false
            progress.textContent = message
            ctx.progress(message, done, total)
          },
        }, read(), (index, completed) => {
          const c = cards[index]!
          if (!completed) { clear(); c.row.toggleAttribute('data-running', true); return }
          report.append(h('li', {}, [specs[c.kind].title, c.summary.textContent, completed].filter(Boolean).join(' · ')))
        })
        ctx.detail(h('details', {}, h('summary', {}, 'Step settings and output sizes'), report))
        return result
      } finally {
        ctx.signal.removeEventListener('abort', clear)
        if (!ctx.signal.aborted) clear()
      }
    },
  }
}
export default setup
