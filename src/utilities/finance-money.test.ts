import { describe, expect, it } from 'vitest'
import { ValidationError } from '../lib/errors'
import { calculateGst, formatMoney, formatRate, parseMoney, parseRate, rupeesInWords } from './finance-money'

describe('Indian amounts', () => {
  it.each([
    ['0', '₹0.00', 'Zero rupees only'],
    ['-0.0049', '₹0.00', 'Zero rupees only'],
    ['-0.005', '-₹0.01', 'Minus one paisa only'],
    ['  ₹ 000001.005  ', '₹1.01', 'One rupee and one paisa only'],
    ['100.5', '₹100.50', 'One hundred rupees and fifty paise only'],
    ['001234.567', '₹1,234.57', 'One thousand two hundred and thirty-four rupees and fifty-seven paise only'],
    ['99,999.995', '₹1,00,000.00', 'One lakh rupees only'],
    ['99,99,999.9999', '₹1,00,00,000.00', 'One crore rupees only'],
    ['-₹12,03,04,005.09', '-₹12,03,04,005.09', 'Minus twelve crore three lakh four thousand five rupees and nine paise only'],
    ['1000000000', '₹1,00,00,00,000.00', 'One hundred crore rupees only'],
  ])('formats %s and spells exactly the displayed amount', (raw, formatted, words) => {
    const value = parseMoney(raw, { signed: true })
    expect(formatMoney(value)).toBe(formatted)
    expect(rupeesInWords(value)).toBe(words)
    expect(parseMoney(formatted, { signed: true })).toBe(value)
  })

  it('retains every paisa beyond the safe JS integer range and checks the rounded maximum', () => {
    const maximum = parseMoney('99999999999999.994')
    expect(maximum).toBe(9_999_999_999_999_999n)
    expect(formatMoney(maximum)).toBe('₹9,99,99,99,99,99,999.99')
    expect(rupeesInWords(maximum)).toBe('Ninety-nine lakh ninety-nine thousand nine hundred and ninety-nine crore ninety-nine lakh ninety-nine thousand nine hundred and ninety-nine rupees and ninety-nine paise only')
    expect(() => parseMoney('99999999999999.995')).toThrow(ValidationError)
    expect(() => parseMoney('-100000000000000', { signed: true })).toThrow(ValidationError)
  })

  it.each(['', ' ', '.', '.01', '1.', '1.2.3', '1,2', '12,34', '1,234,567', '123,456', '12,3,456',
    '1,,234', '1.02,345', '₹₹10', '- 1', '+1', '₹-1', '1 234', '12e3', 'Infinity', '0x10', '1'.repeat(65)])(
    'rejects malformed or ambiguous %j without guessing', value => {
      expect(() => parseMoney(value, { signed: true })).toThrow(ValidationError)
    })
})

describe('GST', () => {
  it('adds fractional GST and recovers the same base and split from the inclusive price', () => {
    const add = calculateGst('1,234.56', '7.50', 'exclusive', 'dual')
    expect(add).toMatchObject({ base: 123456n, tax: 9259n, total: 132715n, cgst: 4630n, sgst: 4629n, igst: 0n })
    expect(calculateGst('1327.15', '7.5', 'inclusive', 'dual')).toEqual(add)
    expect(formatRate(add.rate)).toBe('7.5%')
  })

  it('keeps the entered total, rounds tax once, and assigns the full tax to IGST', () => {
    expect(calculateGst('1180', '18', 'inclusive', 'igst')).toMatchObject({
      base: 100000n, tax: 18000n, igst: 18000n, cgst: 0n, sgst: 0n, total: 118000n,
    })
    expect(calculateGst('0.01', '100', 'inclusive', 'dual')).toMatchObject({ base: 0n, cgst: 1n, sgst: 0n, total: 1n })
    expect(calculateGst('0.01', '50', 'exclusive', 'dual')).toMatchObject({ base: 1n, tax: 1n, total: 2n })
    expect(calculateGst('0', '18', 'exclusive', 'dual').total).toBe(0n)
    expect(calculateGst('1.005', '0', 'inclusive', 'igst')).toMatchObject({ base: 101n, tax: 0n, total: 101n })
  })

  it('reconciles base, components and total at both ends of the range', () => {
    for (const amount of ['0.04', '1.23', '10000.07', '99999999999999.99']) {
      for (const rate of ['0.0001', '0.125', '2.5', '18', '99.9999', '100']) {
        for (const basis of ['exclusive', 'inclusive'] as const) {
          const { base, total, tax, sgst, cgst } = calculateGst(amount, rate, basis, 'dual')
          expect(base + tax).toBe(total)
          expect(cgst + sgst).toBe(tax)
          expect(cgst - sgst).toBe(tax % 2n)
          expect(basis === 'inclusive' ? total : base).toBe(parseMoney(amount))
        }
      }
    }
  })

  it('rejects negative prices even when they would round to zero and rejects invalid rates', () => {
    expect(() => calculateGst('-0.001', '5', 'exclusive', 'dual')).toThrow(ValidationError)
    for (const rate of ['', '1e-3', '18%', '0,5', '1.2.3', '-1', '100.0001', '1.23456']) {
      expect(() => parseRate(rate)).toThrow(ValidationError)
    }
  })
})
