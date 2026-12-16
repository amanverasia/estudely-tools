import { ValidationError } from '../lib/errors'
import { completedYears } from './applications'

export interface ReportLine {
  label: string
  result: string
  detail: string
}

// Keep the exact decimal the visitor entered. Products and the number of
// classes needed near 100% can exceed Number.MAX_SAFE_INTEGER.
const scale = 1_000_000n
const hundred = 100n * scale

function decimal(value: string, label: string, percent = false) {
  if (!/^(?:\d{1,12}(?:\.\d{0,6})?|\.\d{1,6})$/.test(value))
    throw new ValidationError(`${label}: enter a non-negative number with at most 12 whole digits and 6 decimal places.`)
  const [whole, fraction = ''] = value.split('.')
  const n = BigInt(whole + fraction.padEnd(6, '0'))
  if (percent && n > hundred) throw new ValidationError(`${label}: enter a value from 0 to 100.`)
  return n
}

function display(n: bigint) {
  const fraction = (n % scale).toString().padStart(6, '0').replace(/0+$/, '')
  return `${n / scale}${fraction ? `.${fraction}` : ''}`
}

// Only for display. Mark inexact results, including 99.999…% shown as 100.00%.
function rate(part: bigint, total: bigint) {
  const scaled = part * 10_000n
  const rounded = (scaled + total / 2n) / total
  return `${scaled % total ? '≈' : '='} ${rounded / 100n}.${String(rounded % 100n).padStart(2, '0')}%`
}

function count(value: string, label: string) {
  if (!/^\d{1,12}$/.test(value)) throw new ValidationError(`${label}: enter a non-negative whole number with at most 12 digits.`)
  return BigInt(value)
}

interface Attendance {
  attended: string
  held: string
  target: string
  presences?: string
  absences?: string
}

export function attendance(input: Attendance): ReportLine[] {
  const attended = count(input.attended, 'Classes attended')
  const held = count(input.held, 'Classes held')
  if (attended > held) throw new ValidationError('Classes attended cannot exceed classes held.')
  const present = count(input.presences || '0', 'Planned presences')
  const absent = count(input.absences || '0', 'Planned absences')
  const target = decimal(input.target, 'Target percentage', true)
  const goal = `${display(target)}%`
  const fraction = (a: bigint, h: bigint) => `${a} / ${h} ${rate(a, h)}`
  const classes = (n: bigint) => n === 1n ? 'class' : 'classes'

  function project(a: bigint, h: bigint, title: string): ReportLine {
    const label = `${title}: ${h ? fraction(a, h) : 'No classes held yet'}`
    if (!target) return { label, result: 'At 0% there is no limit on absences.',
      detail: h ? 'Every attendance rate meets this target.' : 'Attendance is undefined until the first class.' }
    if (!h) return { label, result: `Attend the first class to reach ${goal}.`,
      detail: 'Attendance is undefined until the first class.' }
    // Each presence closes the shortfall by (100 − target); each absence
    // spends target points of surplus. An exact tie meets the requirement.
    const gap = target * h - hundred * a
    if (gap > 0n) {
      if (target === hundred) return { label, result: '100% is unreachable after an absence.',
        detail: 'Attending more classes cannot undo a missed class.' }
      const gain = hundred - target
      const n = (gap + gain - 1n) / gain
      return { label, result: `Attend ${n === 1n ? '1 more class' : `${n} consecutive classes`} to reach ${goal}.`,
        detail: `Below target. After that streak: ${fraction(a + n, h + n)}.` }
    }
    const n = -gap / target
    return { label, result: `You can miss ${n} more ${classes(n)} and stay at or above ${goal}.`,
      detail: `Target met. One more absence than that would give ${fraction(a, h + n + 1n)}, below target.` }
  }

  const lines = [project(attended, held, 'Current')]
  if (present || absent) {
    const plan = project(attended + present, held + present + absent, 'After plan')
    plan.detail = `Plan: ${present} present, ${absent} absent. ${plan.detail}`
    lines.push(plan)
  }
  return lines
}

interface Age {
  birth?: string
  cutoff?: string
  minimum?: string
  maximum?: string
  extraYears?: string
}
interface Marks {
  earned?: string
  total?: string
  minimum?: string
  percentage?: string
  lessMarks?: string
  lessPoints?: string
}
interface DateRule {
  name?: string
  actual?: string
  earliest?: string
  latest?: string
}
interface Outcome {
  result: 'Pass' | 'Fail' | 'Missing' | 'Invalid'
  detail: string
}
export interface Check extends Outcome { label: string }

function compare(pass: boolean, detail: string): Outcome {
  return { result: pass ? 'Pass' : 'Fail', detail }
}

function missing(rule: string, ...fields: string[]): Outcome {
  return { result: 'Missing', detail: `${rule} Enter ${fields.filter(Boolean).join(', ')}.`.trim() }
}

// Validate ISO calendar days by round-tripping in UTC. Date alone can
// silently normalise e.g. a non-leap 29 February into March.
function validateDates(...values: (string | undefined)[]) {
  for (const value of values) {
    if (!value) continue
    const date = new Date(`${value}T00:00:00Z`)
    if (!/^\d{4}-\d{2}-\d{2}$/.test(value) || value.startsWith('0000') ||
      !Number.isFinite(date.getTime()) || date.toISOString().slice(0, 10) !== value)
      throw new ValidationError('Choose a valid calendar date.')
  }
}

function years(value?: string) {
  if (!value) return undefined
  if (!/^\d{1,3}$/.test(value) || Number(value) > 200)
    throw new ValidationError('Use whole years from 0 to 200 for age limits and extra years.')
  return Number(value)
}

function checkAge(age: Age): Outcome {
  const { birth, cutoff } = age
  validateDates(birth, cutoff)
  const min = years(age.minimum), max = years(age.maximum), extra = years(age.extraYears) ?? 0
  if (min !== undefined && max !== undefined && min > max)
    throw new ValidationError('Minimum age cannot exceed the original maximum age.')
  const upper = max === undefined ? undefined : max + extra
  const rule = [
    min === undefined ? '' : `Minimum: ${min} years.`,
    upper === undefined ? '' : `Maximum${extra ? ` after category relaxation: ${max} + ${extra} =` : ':'} ${upper} years.`,
  ].filter(Boolean).join(' ')
  const needLimit = extra && upper === undefined ? 'maximum age for the relaxation' : rule ? '' : 'a minimum or maximum age'
  if (!birth || !cutoff || needLimit)
    return missing(rule, birth ? '' : 'date of birth', cutoff ? '' : 'cutoff date', needLimit)
  const ageAtCutoff = completedYears(birth, cutoff)
  const pass = (min === undefined || ageAtCutoff >= min) && (upper === undefined || ageAtCutoff <= upper)
  const start = Number(birth.slice(0, 4)), end = Number(cutoff.slice(0, 4))
  const calculation = `${end} − ${start}${end - start === ageAtCutoff ? '' : ' − 1'} = ${ageAtCutoff}`
  return compare(pass, `Born ${birth}. On ${cutoff}: ${calculation} completed years. ${rule}`)
}

function checkMarks(marks: Marks, percent: boolean): Outcome {
  const earned = marks.earned ? decimal(marks.earned, 'Marks obtained') : undefined
  const total = marks.total ? decimal(marks.total, 'Total marks') : undefined
  if (total === 0n) throw new ValidationError('Total marks must be greater than zero.')
  if (earned !== undefined && total !== undefined && earned > total)
    throw new ValidationError('Marks obtained cannot exceed total marks.')
  const minimum = percent ? marks.percentage : marks.minimum
  const reduction = percent ? marks.lessPoints : marks.lessMarks
  const less = decimal(reduction || '0', 'Category reduction', percent)
  if (!minimum) return missing('', percent ? 'minimum percentage' : 'minimum marks')
  const limit = decimal(minimum, percent ? 'Minimum percentage' : 'Minimum marks', percent)
  if (!percent && total !== undefined && limit > total)
    throw new ValidationError('Minimum marks cannot exceed total marks.')
  if (less > limit) throw new ValidationError('The category reduction cannot exceed the minimum.')
  const adjusted = limit - less
  const calculation = less ? ` after category reduction: ${display(limit)} − ${display(less)} =` : ':'
  const rule = `Minimum${calculation} ${display(adjusted)}${percent ? '%' : ' marks'}.`
  if (earned === undefined || (percent && total === undefined))
    return missing(rule, earned === undefined ? 'marks obtained' : '', percent && total === undefined ? 'total marks' : '')
  if (percent && total !== undefined) {
    const score = `${display(earned)} / ${display(total)} ${rate(earned, total)}`
    const pass = earned * hundred >= total * adjusted
    const exact = `${display(earned)} × 100 ${pass ? '≥' : '<'} ${display(total)} × ${display(adjusted)}`
    return compare(pass, `${score}. ${rule} Before rounding: ${exact}.`)
  }
  return compare(earned >= adjusted, `Obtained: ${display(earned)} marks. ${rule}`)
}

function checkDate({ earliest, latest, actual }: DateRule): Outcome {
  validateDates(earliest, latest, actual)
  if (earliest && latest && earliest > latest)
    throw new ValidationError('The earliest date cannot be after the latest date.')
  const rule = [earliest && `on or after ${earliest}`, latest && `on or before ${latest}`].filter(Boolean).join(' and ')
  if (!actual || !rule) return missing(rule ? `Required: ${rule}.` : '',
    actual ? '' : 'the date to check', rule ? '' : 'an earliest or latest date')
  return compare((!earliest || actual >= earliest) && (!latest || actual <= latest), `${actual}. Required: ${rule}.`)
}

export function checklist({ age, marks, dates }: { age?: Age; marks?: Marks; dates?: DateRule[] }): Check[] {
  const checks: Check[] = []
  // A bad setting in one rule must not hide the other checks.
  function add(label: string, evaluate: () => Outcome) {
    try { checks.push({ label, ...evaluate() }) }
    catch (error) {
      if (!(error instanceof ValidationError)) throw error
      checks.push({ label, result: 'Invalid', detail: error.message })
    }
  }
  if (age) add('Age at cutoff', () => checkAge(age))
  if (marks) {
    const raw = marks.minimum || marks.lessMarks
    const percentage = marks.percentage || marks.lessPoints
    if (raw) add('Minimum marks', () => checkMarks(marks, false))
    if (percentage) add('Minimum percentage', () => checkMarks(marks, true))
    if (!raw && !percentage) add('Score', () => missing('', 'minimum marks or a minimum percentage'))
  }
  dates?.forEach((date, index) => add(`Date ${index + 1}${date.name ? ` · ${date.name}` : ''}`, () => checkDate(date)))
  if (!checks.length) throw new ValidationError('Choose at least one rule to check.')
  return checks
}
