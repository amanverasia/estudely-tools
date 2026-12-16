import { ValidationError } from '../lib/errors'

export interface SizeMode {
  unit: 'binary' | 'decimal' | 'both' | 'bytes'
  strictMax: boolean
}

// Keep the numbers as entered for editing and presets. In bytes mode these
// two legacy field names hold byte counts, not fractional KB.
export interface SizeRule extends Partial<SizeMode> {
  minKB?: number
  maxKB?: number
}

export const defaultSizeMode: SizeMode = { unit: 'binary', strictMax: false }
export const sizeCap = (unit?: SizeMode['unit']) => unit === 'bytes' ? 102400000 : 100000
export const bytes = (n: number) => `${n} ${n === 1 ? 'byte' : 'bytes'}`
export const portalHint = 'JPEG quality can only change size so far. Check the actual bytes; images are never padded to meet a minimum.'

export function unitScale(unit: SizeMode['unit'] = 'binary') {
  return {
    min: unit === 'bytes' ? 1 : unit === 'decimal' ? 1000 : 1024,
    max: unit === 'bytes' ? 1 : unit === 'binary' ? 1024 : 1000,
  }
}

// Both comparisons are inclusive after this conversion. To satisfy *both*
// definitions of KB take the higher floor and the lower ceiling.
export function byteLimits({ unit = 'binary', strictMax, minKB, maxKB }: SizeRule) {
  const scale = unitScale(unit)
  const min = minKB === undefined ? undefined : minKB * scale.min
  const max = maxKB === undefined ? undefined : maxKB * scale.max - (strictMax ? 1 : 0)
  let problem = ''
  const cap = sizeCap(unit)
  if ((minKB !== undefined && (!Number.isInteger(minKB) || minKB < 0 || minKB > cap)) ||
      (maxKB !== undefined && (!Number.isInteger(maxKB) || maxKB < 1 || maxKB > cap))) {
    problem = unit === 'bytes' ? 'Use whole bytes up to 102400000. The maximum must be positive.' :
      'Use whole KB up to 100000. The maximum must be positive.'
  } else if (max === 0) problem = 'Under 1 byte leaves no room for a file. Increase the maximum.'
  else if (min !== undefined && max !== undefined && min > max) {
    if (unit === 'both') problem = 'No overlap: the minimum at 1,024 bytes per KB exceeds the maximum at 1,000 bytes per KB. Check the limits or choose one unit.'
    else if (strictMax) problem = 'For “Under”, the maximum must be greater than the minimum.'
    else problem = 'The maximum must be at least the minimum. Use 0 if there is no minimum.'
  }
  return { min, max, problem }
}

export function checkedLimits(rule: SizeRule) {
  const limits = byteLimits(rule)
  if (limits.problem) throw new ValidationError(limits.problem)
  return limits
}

export function effectiveLimits(rule: SizeRule) {
  const { min, max, problem } = byteLimits(rule)
  if (problem) return problem
  if (max === undefined) return min === undefined ? 'Any size' : `At least ${bytes(min)}`
  return min === undefined ? `At most ${bytes(max)}` : `${min}–${bytes(max)}`
}

export function expectedLimit(rule: SizeRule, lower: boolean, limit: number) {
  const value = lower ? rule.minKB : rule.maxKB
  const qualifier = lower ? 'At least' : rule.strictMax ? 'Under' : 'At most'
  if (rule.unit === 'bytes') return !lower && rule.strictMax ? `Under ${bytes(value!)} (at most ${bytes(limit)})` :
    `${qualifier} ${bytes(limit)}`
  const definition = rule.unit === 'both' ? 'fit both' : rule.unit === 'decimal' ? '1 KB = 1,000 bytes' : '1 KB = 1,024 bytes'
  return `${qualifier} ${value} KB (${definition}) · ${lower ? 'minimum' : 'maximum'} ${bytes(limit)}`
}

export function sizeVerdict(size: number, rule: SizeRule) {
  const { min, max } = checkedLimits(rule)
  if (max !== undefined && size > max) return 'Above maximum'
  if (min !== undefined && size < min) return 'Below minimum'
  return 'Within range'
}

export function portalReport(size: number, rule: SizeRule) {
  const verdict = sizeVerdict(size, rule)
  const { minKB, maxKB, unit = 'binary', strictMax } = rule
  if (unit === 'binary' && !strictMax && minKB !== undefined && maxKB !== undefined)
    return `${verdict}: ${size.toLocaleString('en-IN')} bytes (${(size / 1024).toFixed(2)} KB) · requested ${minKB}–${maxKB} KB.`
  return `${verdict}: ${bytes(size)} · expected ${effectiveLimits(rule)}.`
}
