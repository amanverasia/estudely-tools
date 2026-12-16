import { h } from '../dom'
import { userMessage, ValidationError } from '../lib/errors'
import { radioField } from '../ui/fields'
import { hint, num, row } from './pixels'
import { answerSheets, fieldNames, omrSheets, type Paper, papers, photoSheets, type SheetPlan } from './print-sheets-layout'
import { exportSheets, paintPreview } from './print-sheets-render'
import type { Setup } from './types'
import './print-sheets.css'

function check(label: string, checked: boolean) {
  const input = h('input', { type: 'checkbox', checked })
  return { input, el: h('label', { class: 'choice' }, input, label) }
}

function photoControls(host: HTMLElement) {
  const paper = radioField<Paper>('Paper size', (Object.keys(papers) as Paper[]).map(key => [key, key]), 'A4')
  const orientation = radioField('Orientation', [['portrait', 'Portrait'], ['landscape', 'Landscape']], 'portrait')
  const width = num('Photo width (mm)', 35, 5, 297, 0.1), height = num('Photo height (mm)', 45, 5, 297, 0.1)
  const margin = num('Page margin (mm)', 10, 0, 100, 0.1), spacing = num('Spacing (mm)', 3, 0, 100, 0.1)
  const mode = radioField('Framing', [['crop', 'Centre crop'], ['fit', 'Fit whole photo']], 'crop',
    'Crop fills the frame. Fit adds white space where the proportions differ.')
  const guides = check('Show cut guides', true)
  const copies = h('div', { class: 'sheet-copies' })
  const group = h('fieldset', { class: 'field', hidden: true }, h('legend', {}, 'Copies in file order'), copies)
  host.append(paper.el, orientation.el, row(width, height), row(margin, spacing), mode.el, guides.el, group,
    hint('One frame size for all photos. Start at the top left after the margin. Photos are re-encoded as JPEG at 300 pixels per inch. Small originals may look soft.'))
  let entries: { file: File; count: ReturnType<typeof num> }[] = []
  return {
    select(files: File[]) {
      // Keep counts with the actual selection, even when names collide.
      const old = entries.slice()
      entries = files.map((file, i) => {
        const count = num(`Copies for photo ${i + 1}`, 1, 1, 100)
        const match = old.findIndex(item => item.file === file)
        if (match >= 0) count.input.value = old.splice(match, 1)[0]!.count.input.value
        const name = h('bdi', { class: 'hint', id: `${count.input.id}-name`, translate: 'no' }, file.name)
        count.input.setAttribute('aria-describedby', name.id)
        count.el.append(name)
        return { file, count }
      })
      group.hidden = !files.length
      copies.replaceChildren(...entries.map(e => e.count.el))
    },
    read: () => photoSheets({ paper: paper.get(), orientation: orientation.get(), width: width.get(), height: height.get(),
      margin: margin.get(), spacing: spacing.get(), mode: mode.get(), guides: guides.input.checked, copies: entries.map(e => e.count.get()) }),
  }
}

function writtenControls(host: HTMLElement, questions: ReturnType<typeof num>, changed: () => void) {
  const style = radioField('Writing area', [['ruled', 'Ruled'], ['boxed', 'Boxed']], 'ruled')
  const marks = num('Marks per question', 5, 0, 1000, 0.25), lines = num('Lines per answer', 4, 1, 32)
  const add = h('button', { type: 'button' }, 'Adjust a question')
  const list = h('div', { class: 'sheet-adjustments' })
  host.append(style.el, row(marks, lines), hint('Each line adds 8 mm, including in boxes. Use 0 marks to hide the mark label.'),
    list, add)
  type Field = ReturnType<typeof num>
  const edits = new Set<{ number: Field; marks: Field; lines: Field }>()
  const sync = () => { add.disabled = !questions.input.validity.valid || edits.size >= questions.get() }
  questions.input.addEventListener('input', sync)
  add.addEventListener('click', () => {
    if (!marks.input.reportValidity() || !lines.input.reportValidity()) return
    const used = new Set([...edits].map(edit => edit.number.get()))
    let n = 1
    while (used.has(n)) n++
    const edit = { number: num('Question number', n, 1, 200), marks: num('Marks', marks.get(), 0, 1000, 0.25),
      lines: num('Lines', lines.get(), 1, 32) }
    const remove = h('button', { type: 'button' }, 'Remove adjustment')
    const group = h('fieldset', { class: 'field' }, h('legend', {}, 'Question adjustment'),
      row(edit.number, edit.marks, edit.lines), remove)
    remove.addEventListener('click', () => {
      edits.delete(edit)
      group.remove()
      sync(); changed(); add.focus()
    })
    edits.add(edit)
    list.append(group)
    sync(); changed(); edit.number.input.focus()
  })
  return () => {
    const answers = Array.from({ length: questions.get() }, () => ({ marks: marks.get(), lines: lines.get() }))
    const used = new Set<number>()
    for (const edit of edits) {
      const n = edit.number.get()
      if (n > answers.length || used.has(n))
        throw new ValidationError('Choose a different question in the sheet for each adjustment, or remove the extra adjustment.')
      used.add(n)
      answers[n - 1] = { marks: edit.marks.get(), lines: edit.lines.get() }
    }
    return { answers, style: style.get() }
  }
}

function examControls(host: HTMLElement, omr: boolean, changed: () => void) {
  const questions = num('Number of questions', omr ? 100 : 10, 1, omr ? 500 : 200)
  const margin = num('Page margin (mm)', 12, 10, 30)
  const fields = fieldNames.map((name, i) => ({ name, ...check(name, i < 2) }))
  host.append(row(questions, margin), h('fieldset', { class: 'field' }, h('legend', {}, 'Candidate fields on each page'),
    h('div', { class: 'choices' }, ...fields.map(f => f.el))))
  const common = () => ({ margin: margin.get(), fields: fields.filter(f => f.input.checked).map(f => f.name) })
  if (omr) {
    const choices = num('Choices per question', 4, 2, 8)
    host.append(choices.el, hint('Choose 2 to 8 options, labelled from A. For practice only; compatibility with OMR readers is not guaranteed.'))
    return () => omrSheets({ ...common(), questions: questions.get(), choices: choices.get() })
  }
  const written = writtenControls(host, questions, changed)
  return () => answerSheets({ ...common(), ...written() })
}

const advice = (paper: string) =>
  `Print on ${paper} at actual size (100%). Turn off “Fit to page” and check your printer’s margins.`

function preview(signal: AbortSignal) {
  const zoom = h('button', { type: 'button', hidden: true }, 'Enlarge preview')
  const heading = h('div', { class: 'sheet-heading' }, h('h2', { 'data-i18n': true }, 'Print preview'), zoom)
  const summary = h('p', { class: 'sheet-summary', 'aria-live': 'polite', 'data-i18n': true })
  const previous = h('button', { type: 'button', 'aria-label': 'Previous page' }, 'Previous')
  const next = h('button', { type: 'button', 'aria-label': 'Next page' }, 'Next')
  const current = h('span', { 'aria-live': 'polite', 'data-i18n': true })
  const pager = h('div', { class: 'sheet-pager' }, previous, current, next)
  const message = h('p', { 'aria-live': 'polite', 'data-i18n': true })
  const paper = h('canvas', { role: 'img', hidden: true })
  const viewport = h('div', { class: 'sheet-viewport', role: 'region', 'aria-label': 'Preview area' }, paper)
  zoom.addEventListener('click', () => {
    const enlarged = viewport.classList.toggle('enlarged')
    zoom.textContent = enlarged ? 'Fit page' : 'Enlarge preview'
    if (enlarged) viewport.tabIndex = 0
    else viewport.removeAttribute('tabindex')
  })
  const print = hint('')
  const el = h('figure', { class: 'sheet-preview' }, h('figcaption', {}, heading, summary, pager), message, viewport, print)
  let plan: SheetPlan | undefined, files: File[] = [], at = 0
  let active: AbortController | undefined, timer: ReturnType<typeof setTimeout> | undefined
  function clear() {
    active?.abort()
    clearTimeout(timer)
    viewport.hidden = paper.hidden = true
    paper.width = paper.height = 0
    message.textContent = ''
  }
  signal.addEventListener('abort', () => { clear(); files = []; plan = undefined }, { once: true })
  function show(index: number) {
    if (!plan || index < 0 || index >= plan.pages.length || signal.aborted) return
    clear()
    const sheet = plan
    at = index
    const label = `Page ${at + 1} of ${plan.pages.length} · ${plan.pages[at]!.label}`
    current.textContent = label
    previous.hidden = next.hidden = plan.pages.length === 1
    previous.setAttribute('aria-disabled', String(at === 0))
    next.setAttribute('aria-disabled', String(at === plan.pages.length - 1))
    paper.setAttribute('aria-label', `Print preview · ${label}`)
    active = new AbortController()
    const render = active.signal
    async function paint() {
      try {
        await paintPreview(paper, sheet, index, files, render)
        if (!render.aborted) {
          viewport.hidden = paper.hidden = false
          viewport.scrollLeft = viewport.scrollTop = 0
          message.textContent = ''
        }
      } catch (err) {
        if (!render.aborted) { paper.width = 0; message.textContent = userMessage(err) }
      }
    }
    if (sheet.frame) {
      message.textContent = 'Preparing preview…'
      timer = setTimeout(paint, 150)
    } else void paint()
  }
  previous.addEventListener('click', () => show(at - 1))
  next.addEventListener('click', () => show(at + 1))
  pager.addEventListener('keydown', e => {
    if (e.isComposing || e.ctrlKey || e.altKey || e.metaKey) return
    if (e.key === 'Home') show(0)
    else if (e.key === 'End') show((plan?.pages.length ?? 1) - 1)
    else if (e.key === 'ArrowLeft') show(at - 1)
    else if (e.key === 'ArrowRight') show(at + 1)
    else return
    e.preventDefault()
  })
  return {
    el,
    update(value: SheetPlan | string, selected: File[]) {
      files = selected
      if (typeof value === 'string') {
        clear(); plan = undefined
        zoom.hidden = pager.hidden = print.hidden = true
        summary.textContent = value
        return
      }
      plan = value
      zoom.hidden = pager.hidden = print.hidden = false
      summary.textContent = `${plan.paper} · ${plan.width} × ${plan.height} mm · ${plan.summary}`
      print.textContent = advice(plan.paper)
      show(0)
    },
  }
}

const setup: Setup = editor => {
  const { id, signal, options } = editor
  const host = h('div', { class: 'sheet-controls' })
  const viewer = preview(signal)
  const photos = id === 'photo-sheets' ? photoControls(host) : undefined
  const getPlan = photos?.read ?? examControls(host, id === 'omr', () => { refresh(); editor.changed() })
  options.append(h('div', { class: 'sheet-editor' }, host, viewer.el))
  let selected: File[] = []
  let problem: string | undefined
  function read() {
    const invalid = host.querySelector<HTMLInputElement>('input:invalid')
    if (invalid) throw new ValidationError(`Check ${invalid.labels?.[0]?.textContent}. Enter a value from ${invalid.min} to ${invalid.max} in steps of ${invalid.step}.`)
    return getPlan()
  }
  function refresh() {
    problem = undefined
    if (photos && !selected.length) { viewer.update('Select files to preview the layout.', []); return }
    try { viewer.update(read(), selected) }
    catch (err) {
      problem = userMessage(err)
      viewer.update('Adjust the settings to preview a printable layout.', selected)
    }
  }
  host.addEventListener('input', refresh, { signal })
  refresh()
  return {
    validate: () => problem,
    selection(files) {
      if (!photos) return
      selected = files
      photos.select(files)
      refresh()
    },
    async run(ctx) {
      const plan = read()
      const bytes = await exportSheets(plan, ctx)
      ctx.note(`${plan.summary} ${advice(plan.paper)}`)
      return [{ name: `${id}.pdf`, type: 'application/pdf', bytes }]
    },
  }
}
export default setup
