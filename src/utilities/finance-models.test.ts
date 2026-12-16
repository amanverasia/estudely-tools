import { describe, expect, it } from 'vitest'
import { ValidationError } from '../lib/errors'
import { calculateGrowth, calculateLoan, scheduleCsv } from './finance-models'

const loan = { principal: '1000', annualRate: '12', months: '12', fees: '15.50' }

describe('reducing-balance loans', () => {
  it('uses monthly interest and a corrected last instalment, with fees paid separately', () => {
    const result = calculateLoan(loan)
    expect(result).toMatchObject({ emi: 8885n, interest: 6619n, repayments: 106619n, fees: 1550n, cost: 8169n, total: 108169n })
    expect(result.schedule).toHaveLength(12)
    expect(result.schedule[0]).toEqual({ month: 1, opening: 100000n, payment: 8885n, principal: 7885n, interest: 1000n, balance: 92115n })
    expect(result.schedule.at(-1)).toEqual({ month: 12, opening: 8796n, payment: 8884n, principal: 8796n, interest: 88n, balance: 0n })
    const noFees = calculateLoan({ ...loan, fees: '0' })
    expect(noFees.schedule).toEqual(result.schedule)
    expect(result.total - noFees.total).toBe(1550n)
  })

  it('reconciles every month, even over a long term at a fractional rate', () => {
    const result = calculateLoan({ ...loan, principal: '25,00,000', annualRate: '8.125', months: '360' })
    let balance = result.principal, paid = 0n, interest = 0n
    for (const row of result.schedule) {
      expect(row.opening).toBe(balance)
      expect(row.payment).toBe(row.principal + row.interest)
      expect(row.principal).toBeGreaterThan(0n)
      balance -= row.principal
      expect(row.balance).toBe(balance)
      paid += row.payment
      interest += row.interest
    }
    expect(balance).toBe(0n)
    expect(interest).toBe(result.interest)
    expect(paid).toBe(result.repayments)
    expect(paid + result.fees).toBe(result.total)
  })

  it('splits a zero-rate principal and exports exact ungrouped rupees', () => {
    const result = calculateLoan({ ...loan, principal: '10,000', annualRate: '0', months: '3' })
    expect(result.interest).toBe(0n)
    expect(scheduleCsv(result.schedule).trim().split('\r\n').slice(1)).toEqual([
      '1,10000.00,3333.33,3333.33,0.00,6666.67',
      '2,6666.67,3333.33,3333.33,0.00,3333.34',
      '3,3333.34,3333.34,3333.34,0.00,0.00',
    ])
  })

  it('handles one month, half-paisa interest and a tiny balance paid off early', () => {
    expect(calculateLoan({ ...loan, principal: '0.50', months: '1' }).emi).toBe(51n)
    const early = calculateLoan({ ...loan, principal: '0.03', annualRate: '0', months: '5' })
    expect(early.schedule.map(p => p.payment)).toEqual([1n, 1n, 1n])
    expect(early.schedule.at(-1)!.balance).toBe(0n)
  })

  it('rejects invalid periods, non-amortising paise amounts and invalid terms', () => {
    for (const months of ['0', '-1', '', '1e2', '2.5', '601']) expect(() => calculateLoan({ ...loan, months })).toThrow(ValidationError)
    for (const invalid of [{ principal: '0' }, { principal: '0.01' }, { fees: '-1' }, { annualRate: '-5' }]) {
      expect(() => calculateLoan({ ...loan, ...invalid })).toThrow(ValidationError)
    }
  })
})

const growth = { initial: '0', contribution: '1000', annualRate: '12', years: '1', frequency: 'monthly', timing: 'end' } as const

describe('hypothetical growth', () => {
  it('distinguishes beginning- and end-of-month SIPs without rounding each month', () => {
    expect(calculateGrowth(growth)).toMatchObject({ periods: 12, contributed: 1200000n, gain: 68250n, value: 1268250n })
    expect(calculateGrowth({ ...growth, timing: 'begin' })).toMatchObject({ contributed: 1200000n, gain: 80933n, value: 1280933n })
  })

  it('calculates lump-sum growth with annual and quarterly compounding', () => {
    const lump = { ...growth, initial: '10,000', contribution: '0', annualRate: '10' }
    expect(calculateGrowth({ ...lump, frequency: 'yearly', years: '2' })).toMatchObject({ gain: 210000n, value: 1210000n })
    expect(calculateGrowth({ ...lump, frequency: 'quarterly' })).toMatchObject({ periods: 4, gain: 103813n, value: 1103813n })
  })

  it('keeps initial and regular contributions separate, including at zero return', () => {
    const both = { ...growth, initial: '1000', contribution: '200', frequency: 'half-yearly' } as const
    expect(calculateGrowth(both)).toMatchObject({ initial: 100000n, recurring: 40000n, gain: 13560n, value: 153560n })
    expect(calculateGrowth({ ...both, annualRate: '0', timing: 'begin' })).toMatchObject({
      recurring: 40000n, contributed: 140000n, gain: 0n, value: 140000n,
    })
  })

  it('rejects invalid periods, amounts and rates', () => {
    for (const years of ['0', '51', '-1', '', '1.5', 'NaN']) expect(() => calculateGrowth({ ...growth, years })).toThrow(ValidationError)
    for (const invalid of [{ initial: '-1' }, { contribution: '0' }, { annualRate: 'Infinity' }]) {
      expect(() => calculateGrowth({ ...growth, ...invalid })).toThrow(ValidationError)
    }
  })
})
