import { h } from '../dom'
import { ValidationError } from '../lib/errors'
import { textField } from '../ui/fields'
import { attendance, checklist, type ReportLine } from './education-rules'
import { hint, row } from './pixels'
import { type Run, type Setup, textOutput } from './types'
import './education.css'

// Text inputs preserve the exact decimal and distinguish a blank from a zero.
function number(label: string, mode: 'numeric' | 'decimal', value = '', placeholder = '') {
  const field = textField(label, { value, placeholder })
  field.input.inputMode = mode
  return { ...field, get: () => field.input.value.trim() }
}

function date(label: string) {
  const input = h('input', { type: 'date', min: '0001-01-01', max: '9999-12-31', autocomplete: 'off' })
  return { el: h('label', { class: 'field' }, label, input), get: () => input.value }
}

const section = (title: string, ...children: HTMLElement[]) =>
  h('fieldset', { class: 'field application-step' }, h('legend', {}, title), ...children)

function report(ctx: Run, name: string, title: string, lines: ReportLine[], explanation: string) {
  ctx.signal.throwIfAborted()
  const summary = h('section', { class: 'education-report', 'aria-label': 'Summary' }, h('h3', {}, title))
  for (const { label, result, detail } of lines) {
    const problem = result === 'Fail' || result === 'Invalid' || result === 'Missing'
    summary.append(h('div', { class: 'education-line' },
      h('bdi', {}, label), h('strong', { class: problem ? 'problem' : '' }, result),
      h('p', {}, detail)))
  }
  ctx.detail(summary)
  const body = lines.map(line => `${line.label}\n${line.result} · ${line.detail}`)
  return [textOutput([title, ...body, explanation].join('\n\n'), name)]
}

const rounding = 'Percentages round to two decimals for display (≈). Exact counts determine the result. Classes needed round up; classes you can miss round down.'
const attendanceForm: Setup = ({ options }) => {
  const attended = number('Classes attended', 'numeric')
  const held = number('Classes held', 'numeric')
  const target = number('Target (%)', 'decimal', '75')
  const presences = number('Planned presences', 'numeric', '', '0')
  const absences = number('Planned absences', 'numeric', '', '0')
  options.append(row(attended, held, target),
    hint('Count each class once. Enter a target from 0 to 100 with up to six decimal places.'),
    section('Future classes · optional', row(presences, absences),
      hint('These classes are in addition to those already held. Blank counts mean zero. The projection checks the end of the plan.')),
    hint(rounding))
  const read = () => attendance({ attended: attended.get(), held: held.get(), target: target.get(),
    presences: presences.get(), absences: absences.get() })
  return {
    validate() {
      if (!attended.get() || !held.get() || !target.get()) return 'Enter classes attended, classes held and your target.'
      try { read() }
      catch (error) {
        if (error instanceof ValidationError) return error.message
        throw error
      }
    },
    async run(ctx) {
      return report(ctx, 'attendance.txt', 'Attendance plan', read(), rounding)
    },
  }
}

function choice(label: string, group: HTMLFieldSetElement) {
  const input = h('input', { type: 'checkbox' })
  const sync = () => { group.hidden = group.disabled = !input.checked }
  input.addEventListener('change', sync)
  sync()
  return { el: h('label', { class: 'choice' }, input, h('span', {}, label)), input }
}

function dateRules(changed: () => void) {
  const add = h('button', { type: 'button' }, 'Add date rule')
  const controls = h('div', { class: 'field-row' }, add)
  const group = section('Required dates', hint('Enter one or both limits for each event. The endpoints count.'), controls)
  const rows: ReturnType<typeof create>[] = []
  function create() {
    const name = textField('Event name (optional)', { placeholder: 'e.g. Result declared' })
    name.input.maxLength = 60
    const actual = date('Date to check'), earliest = date('Earliest allowed date'), latest = date('Latest allowed date')
    const legend = h('legend')
    const remove = h('button', { type: 'button' })
    const el = h('fieldset', { class: 'field education-date' }, legend, row(name, actual), row(earliest, latest), remove)
    const get = () => ({ name: name.get().trim(), actual: actual.get(), earliest: earliest.get(), latest: latest.get() })
    remove.addEventListener('click', () => {
      const index = rows.findIndex(rule => rule.el === el)
      rows.splice(index, 1)
      el.remove()
      renumber()
      changed()
      ;(rows[index]?.input ?? add).focus()
    })
    return { el, legend, remove, input: name.input, get }
  }
  function renumber() {
    rows.forEach(({ legend, remove }, i) => {
      legend.textContent = `Date rule ${i + 1}`
      remove.textContent = `Remove date rule ${i + 1}`
      remove.hidden = rows.length === 1
    })
  }
  function append() {
    const rule = create()
    rows.push(rule)
    controls.before(rule.el)
    renumber()
    return rule
  }
  append()
  add.addEventListener('click', () => {
    const rule = append()
    changed()
    rule.input.focus()
  })
  return { group, get: () => rows.map(rule => rule.get()) }
}

const scope = 'Only the rules you enter are checked. This is not an official eligibility decision.'
const birthdays = 'A 29 February birthday advances on 1 March in non-leap years.'
const eligibilityForm: Setup = ({ options, changed }) => {
  const birth = date('Date of birth'), cutoff = date('Cutoff date')
  const minAge = number('Minimum age (years)', 'numeric'), maxAge = number('Maximum age (years)', 'numeric')
  const extra = number('Category relaxation (extra years)', 'numeric', '', '0')
  const ages = section('Age on the cutoff date', row(birth, cutoff), row(minAge, maxAge, extra),
    hint(`Use one or both limits in completed years. Extra years increase only the maximum. ${birthdays}`))

  const earned = number('Marks obtained', 'decimal'), total = number('Total marks', 'decimal')
  const minMarks = number('Minimum marks', 'decimal'), lessMarks = number('Category reduction (marks)', 'decimal', '', '0')
  const minPercent = number('Minimum percentage (%)', 'decimal')
  const lessPoints = number('Category reduction (percentage points)', 'decimal', '', '0')
  const scores = section('Score thresholds', row(earned, total),
    hint('Total marks are required for a percentage check. If you already have a percentage, enter it out of 100.'),
    row(minMarks, lessMarks), row(minPercent, lessPoints),
    hint('Use one or both minimums, with up to six decimal places. A reduction of 5 points changes 60% to 55%. Percentages are compared before rounding.'))
  const dates = dateRules(changed)
  const age = choice('Age', ages), score = choice('Marks or percentage', scores), events = choice('Date requirements', dates.group)
  options.append(h('p', {}, scope),
    h('fieldset', { class: 'field' }, h('legend', {}, 'Rules to check'),
      h('div', { class: 'choices education-choices' }, age.el, score.el, events.el)),
    hint('Use the limits in your notice. All boundaries are inclusive. Enter only relaxations that apply to your category; blanks mean no adjustment.'),
    ages, scores, dates.group)
  return {
    validate: () => age.input.checked || score.input.checked || events.input.checked ? undefined : 'Choose at least one rule to check.',
    async run(ctx) {
      const lines = checklist({
        age: age.input.checked ? { birth: birth.get(), cutoff: cutoff.get(), minimum: minAge.get(),
          maximum: maxAge.get(), extraYears: extra.get() } : undefined,
        marks: score.input.checked ? { earned: earned.get(), total: total.get(), minimum: minMarks.get(),
          percentage: minPercent.get(), lessMarks: lessMarks.get(), lessPoints: lessPoints.get() } : undefined,
        dates: events.input.checked ? dates.get() : undefined,
      })
      const count = (result: string) => lines.filter(line => line.result === result).length
      const title = `${count('Pass')} passed · ${count('Fail')} failed · ${count('Missing')} missing · ${count('Invalid')} invalid`
      const notes = [scope, 'Limits are inclusive.', age.input.checked ? birthdays : '',
        score.input.checked ? 'Score reductions use marks or percentage points. ≈ means rounded for display only.' : '']
      return report(ctx, 'eligibility.txt', `Eligibility checklist · ${title}`, lines, notes.filter(Boolean).join(' '))
    },
  }
}

const setup: Setup = editor => editor.id === 'attendance' ? attendanceForm(editor) : eligibilityForm(editor)
export default setup
