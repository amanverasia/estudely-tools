import { byteLimits, sizeCap, type SizeMode, type SizeRule, unitScale } from './portal-limits'

// Numeric groups are bounded and anchored so an unrecognised amount cannot
// silently turn into just its last digits. Commas must group thousands.
const number = String.raw`((?:\d{1,3}(?:,\d{3}){1,2}|\d{1,9})(?:\.\d{1,6})?|\.\d{1,6})`
const unit = String.raw`([km]\s*i?\s*b(?:ytes?)?|(?:kilo|mega|kibi|mebi)\s*bytes?|bytes?)\b`
const under = '(?:under|below|(?:strictly )?(?:less|smaller) than|<(?!=))'
const minimum = '(?:min(?:imum)?|at least|(?:no|not) (?:less than|under|below)|>=|≥)'
const maximum = '(?:max(?:imum)?|up ?to|(?:no|not) (?:more than|greater than|over|above|exceed(?:ing)?)|at most|less than or equal to|<=|≤|limit)'
const start = String.raw`(?<![\d.])(?<!\d,)`
const prefix = new RegExp(String.raw`(?:(?<![a-z])|(?=[<≥≤>]))(${minimum}|${maximum}|${under})\.?\s*(?:file\s*)?(?:size)?\s*[:=]?\s*${number}\s*${unit}`, 'gi')
const suffix = new RegExp(String.raw`${start}${number}\s*${unit}\s*(${minimum}|${maximum}|or less)\b`, 'gi')
const range = new RegExp(String.raw`${start}(?:between\s+)?${number}\s*(?:${unit})?\s*(?:-|to|and)\s*(${under})?\s*${number}\s*${unit}`, 'gi')
const lower = new RegExp(`^${minimum}$`)
const strict = new RegExp(`^${under}$`)
const definition = /\b(?:1\s*kb\s*(?:=|is|means)\s*(1[ ,]?0(?:00|24))\s*b(?:ytes?)?|(1[ ,]?0(?:00|24))\s*b(?:ytes?)?\s*(?:per|\/|=\s*1)\s*kb|decimal|binary|fit both)\b/g

interface Bound { min: boolean; amount: string; unit: string; strict: boolean }

// Multiply before dividing, so e.g. 1.001 decimal KB is exactly 1001
// bytes. A fractional byte, malformed grouping or overflow is never rounded.
function exactBytes(value: string, factor: number) {
  const [whole = '', fraction = ''] = value.replaceAll(',', '').split('.')
  const numerator = Number(whole + fraction) * factor
  return Number.isSafeInteger(numerator) ? numerator / 10 ** fraction.length : NaN
}

/** Parse one role only. Return unconsumed words for the wider ambiguity check. */
export function proposeSize(input: string, warnings: string[], pdf: boolean) {
  const definitions = new Set<SizeMode['unit']>()
  const bounds: Bound[] = []
  function record(kind: string, amount: string, unit: string) {
    bounds.push({ amount, unit: unit.replaceAll(' ', ''), min: lower.test(kind), strict: strict.test(kind) })
    return ' '
  }
  const text = input.replace(definition, (match, after, before) => {
    if (match === 'fit both') definitions.add('both')
    else definitions.add(match === 'decimal' || /00$/.test(after ?? before) ? 'decimal' : 'binary')
    return ' '
  }).replace(range, (match, a, u, kind, b, v) => {
    // Leave "at least … and under …" for the two prefix matches below.
    if (/\band\b/.test(match) && !/\bbetween\b/.test(match)) return match
    record('min', a, u ?? v)
    record(kind ?? 'max', b, v)
    return ' '
  }).replace(prefix, (_, kind, amount, u) => record(kind, amount, u))
    .replace(suffix, (_, amount, u, kind) => record(kind, amount, u))

  const rule: SizeRule = {}
  const result = { text, rule }
  if (bounds.some(b => /^[km](?:ib|ebi)/.test(b.unit))) definitions.add('binary')
  if (definitions.size > 1) {
    warnings.push('Conflicting size units. Confirm the definition of KB and enter the limits manually.')
    return result
  }
  const mode = [...definitions][0] ?? 'binary'
  const scale = unitScale(mode)
  const minimums = new Set<number>(), maximums = new Set<number>()
  const upperModes = new Set<boolean>()
  let inBytes = bounds.every(b => b.unit.startsWith('b'))
  for (const bound of bounds) {
    const factor = bound.min ? scale.min : scale.max
    const multiplier = bound.unit.startsWith('b') ? 1 : bound.unit.startsWith('m') ? factor ** 2 : factor
    const amount = exactBytes(bound.amount, multiplier)
    if (!Number.isInteger(amount) || amount < (bound.min ? 0 : 1) || amount > sizeCap('bytes')) {
      warnings.push('Size cannot be entered exactly. Check the unit and use whole bytes within the editor limits.')
      return result
    }
    if (amount % factor) inBytes = true
    if (bound.min) minimums.add(amount)
    else { maximums.add(amount); upperModes.add(bound.strict) }
  }
  const min = [...minimums][0], max = [...maximums][0]
  const strictMax = upperModes.has(true)
  if (minimums.size > 1 || maximums.size > 1 || upperModes.size > 1 ||
      (min !== undefined && max !== undefined && min > max - Number(strictMax))) {
    warnings.push('Contradictory size limits. Enter an ordered minimum and maximum.')
    if ((mode === 'both' || strictMax) && min !== undefined && max !== undefined) {
      const { problem } = byteLimits({ unit: inBytes ? 'bytes' : mode, minKB: inBytes ? min : min / scale.min,
        maxKB: inBytes ? max : max / scale.max, strictMax })
      if (problem) warnings.push(problem)
    }
    return result
  }
  if (min !== undefined) rule.minKB = inBytes ? min : min / scale.min
  else if (!pdf) warnings.push('Minimum size not specified. Use 0 if there is no minimum.')
  if (max !== undefined) rule.maxKB = inBytes ? max : max / scale.max
  else warnings.push('Maximum size not specified. Confirm the limit.')
  if (bounds.length && (inBytes || mode !== 'binary')) rule.unit = inBytes ? 'bytes' : mode
  if (strictMax) rule.strictMax = true
  const { problem } = byteLimits(rule)
  if (problem) { warnings.push(problem); return { text, rule: {} } }
  if (inBytes && bounds.some(b => !b.unit.startsWith('b')))
    warnings.push('Converted to exact bytes. Confirm the size unit against the original instructions.')
  return result
}
