import { describe, expect, it } from 'vitest'
import { ValidationError } from '../lib/errors'
import { attendance, checklist } from './education-rules'

describe('attendance', () => {
  const base = { attended: '7', held: '10', target: '75' }

  it('keeps the current record and applies planned presences and absences only to the projection', () => {
    const [now, plan] = attendance({ ...base, presences: '6', absences: '1' })
    expect(now).toMatchObject({ label: 'Current: 7 / 10 = 70.00%', result: 'Attend 2 consecutive classes to reach 75%.' })
    expect(now!.detail).toContain('9 / 12 = 75.00%')
    expect(plan).toMatchObject({ label: 'After plan: 13 / 17 ≈ 76.47%', result: 'You can miss 0 more classes and stay at or above 75%.' })
    expect(plan!.detail).toContain('13 / 18')
    expect(attendance({ ...base, presences: '', absences: '0' })).toHaveLength(1)
  })

  it('never treats zero classes as 0% and starts a plan from the first class', () => {
    const [now, plan] = attendance({ ...base, attended: '0', held: '0', absences: '1' })
    expect(now!.label).toContain('No classes held')
    expect(now!.result).toContain('first class')
    expect(plan!.label).toContain('0 / 1 = 0.00%')
    expect(plan!.result).toContain('Attend 3 consecutive classes')
  })

  it('distinguishes zero, perfect and permanently unreachable targets', () => {
    expect(attendance({ ...base, target: '0' })[0]!.result).toContain('no limit')
    const [now, plan] = attendance({ ...base, attended: '10', target: '100', absences: '1' })
    expect(now!.result).toContain('miss 0 more classes')
    expect(plan!.result).toContain('100% is unreachable')
    expect(attendance({ ...base, target: '100' })[0]!.result).toContain('100% is unreachable')
  })

  it('uses exact comparisons and ceiling/floor counts even when the displayed rates match', () => {
    const twoOfThree = { attended: '2', held: '3' }
    const below = attendance({ ...twoOfThree, target: '66.67' })[0]!
    expect(below.label).toContain('≈ 66.67%')
    expect(below.result).toContain('Attend 1 more class')
    expect(attendance({ ...twoOfThree, target: '66.666666' })[0]!.result).toContain('miss 0 more classes')
    expect(attendance({ ...base, attended: '8', target: '66.66' })[0]!.result).toContain('miss 2 more classes')
    expect(attendance({ ...base, attended: '8', target: '66.67' })[0]!.result).toContain('miss 1 more class')
    expect(attendance({ ...base, attended: '9', held: '12' })[0]!.result).toContain('miss 0 more classes')
    expect(attendance({ attended: '0', held: '1000000001', target: '99.999999' })[0]!.result)
      .toContain('99999999099999999')
  })

  it.each([
    { attended: '11' }, { held: '0' }, { held: '-1' }, { attended: '' }, { attended: '2.5' },
    { presences: '-1' }, { absences: '1.5' }, { absences: '1e3' }, { presences: '1000000000000' },
    { target: '' }, { target: '100.01' }, { target: '75.0000001' }, { target: '-1' }, { target: 'NaN' },
  ])('rejects bad counts and targets: %j', invalid => {
    expect(() => attendance({ ...base, ...invalid })).toThrow(ValidationError)
  })
})

describe('eligibility checklist', () => {
  const age = { birth: '2008-02-29', cutoff: '2026-02-28', minimum: '18', maximum: '30' }
  const marks = { earned: '2', total: '3', minimum: '2', percentage: '66.67' }
  const date = { name: 'Result', actual: '2024-02-29', earliest: '2024-02-29', latest: '2024-03-01' }

  it('applies inclusive completed-year bounds, advancing a leap birthday on 1 March', () => {
    const before = checklist({ age })[0]!
    expect(before.result).toBe('Fail')
    expect(before.detail).toContain('17 completed years')
    expect(checklist({ age: { ...age, cutoff: '2026-03-01' } })[0]!.result).toBe('Pass')
    expect(checklist({ age: { ...age, cutoff: '2028-02-29', minimum: '20', maximum: '20' } })[0]!.result).toBe('Pass')
    expect(checklist({ age: { ...age, birth: age.cutoff, minimum: '0', maximum: '' } })[0]!.result).toBe('Pass')
  })

  it('shows the explicit maximum-age adjustment and never applies it to the minimum', () => {
    const older = { ...age, birth: '1993-02-28', minimum: '' }
    expect(checklist({ age: older })[0]!.result).toBe('Fail')
    const relaxed = checklist({ age: { ...older, extraYears: '3' } })[0]!
    expect(relaxed.result).toBe('Pass')
    expect(relaxed.detail).toContain('30 + 3 = 33')
    expect(checklist({ age: { ...age, extraYears: '5' } })[0]!.result).toBe('Fail')
    expect(checklist({ age: { ...older, maximum: '', extraYears: '3' } })[0]!.result).toBe('Missing')
  })

  it('checks raw marks and percentage independently, without rounding into a pass', () => {
    const outcomes = checklist({ marks })
    expect(outcomes.map(r => r.result)).toEqual(['Pass', 'Fail'])
    expect(outcomes[1]!.detail).toContain('2 / 3 ≈ 66.67%')
    expect(outcomes[1]!.detail).toContain('2 × 100 < 3 × 66.67')
    const adjusted = checklist({ marks: { ...marks, earned: '1.8', lessMarks: '.2', lessPoints: '6.67' } })
    expect(adjusted.map(r => r.result)).toEqual(['Pass', 'Pass'])
    expect(adjusted[0]!.detail).toContain('2 − 0.2 = 1.8')
    expect(adjusted[1]!.detail).toContain('66.67 − 6.67 = 60')
    expect(checklist({ marks: { earned: '0', minimum: '0' } })[0]!.result).toBe('Pass')
    expect(checklist({ marks: { earned: '0.03', total: '0.1', percentage: '30' } })[0]!.result).toBe('Pass')
  })

  it('compares calendar dates including both endpoints and optional one-sided bounds', () => {
    const dates = [date, { ...date, actual: date.latest }, { ...date, earliest: '', actual: '2024-03-02' },
      { ...date, latest: '', actual: '2024-02-28' }]
    expect(checklist({ dates }).map(r => r.result)).toEqual(['Pass', 'Pass', 'Fail', 'Fail'])
  })

  it('keeps missing and invalid entries distinct from passes and failures in the same run', () => {
    const results = checklist({ age, marks: { ...marks, total: '' }, dates: [
      { ...date, actual: '' }, { ...date, actual: '2025-02-29' }, { ...date, latest: '2024-02-28' },
    ] })
    expect(results.map(r => r.result)).toEqual(['Fail', 'Pass', 'Missing', 'Missing', 'Invalid', 'Invalid'])
    expect(results[2]!.detail).toContain('total marks')
    expect(results[3]!.detail).toContain(date.latest)
    expect(() => checklist({})).toThrow(ValidationError)
    expect(checklist({ age: {}, marks: {}, dates: [{}] }).map(r => r.result)).toEqual(['Missing', 'Missing', 'Missing'])
    expect(checklist({ marks: { minimum: '0', earned: '' } })[0]!.result).toBe('Missing')
  })

  it.each([
    { age: { ...age, birth: '2007-02-29' } }, { age: { ...age, cutoff: '2006-01-01' } },
    { age: { ...age, maximum: '17' } }, { age: { ...age, extraYears: '1.5' } },
    { marks: { earned: '1', total: '0', percentage: '60' } }, { marks: { earned: '12', total: '10', minimum: '8' } },
    { marks: { earned: '1', minimum: '1', lessMarks: '2' } }, { marks: { earned: '1', total: '2', percentage: '101' } },
    { marks: { earned: '1', total: '2', percentage: '60', lessPoints: '-1' } },
    { dates: [{ ...date, actual: '1900-02-29' }] }, { dates: [{ ...date, earliest: '0000-01-01' }] },
  ])('flags invalid rules or entries: %j', input => {
    expect(checklist(input)[0]!.result).toBe('Invalid')
  })
})
