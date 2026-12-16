import { ValidationError } from '../lib/errors'
import { parseMoney, parseRate, plainRupees, RATE_ONE, rounded } from './finance-money'

interface LoanInput {
  principal: string
  annualRate: string
  months: string
  fees: string
}

interface Instalment {
  month: number
  opening: bigint
  payment: bigint
  principal: bigint
  interest: bigint
  balance: bigint
}

const frequency = { monthly: 12, quarterly: 4, 'half-yearly': 2, yearly: 1 }

interface GrowthInput {
  initial: string
  contribution: string
  annualRate: string
  years: string
  frequency: keyof typeof frequency
  timing: 'begin' | 'end'
}

function term(raw: string, unit: 'months' | 'years') {
  const input = raw.trim(), max = unit === 'months' ? 600 : 50
  const value = input.length <= 64 && /^\d+$/.test(input) ? Number(input) : 0
  if (value < 1 || value > max) {
    throw new ValidationError(`Enter a whole number of ${unit} from 1 to ${max}.`)
  }
  return value
}

// Exact future values of one lump sum and a stream of unit payments.
// Both share a denominator. With i = rate / scale, the factors are
// (1+i)^n and ((1+i)^n - 1)/i. Beginning payments grow one extra period.
// Integer powers are bounded by 600 periods, even at monthly frequency.
function factors(rate: bigint, scale: bigint, count: number, timing: GrowthInput['timing'] = 'end') {
  const n = BigInt(count)
  if (rate === 0n) return { lump: 1n, stream: n, denominator: 1n }
  const lump = (scale + rate) ** n, denominator = scale ** n
  // The difference of powers is an exact multiple of rate.
  const stream = (lump - denominator) / rate * (timing === 'begin' ? scale + rate : scale)
  return { lump, stream, denominator }
}

export function calculateLoan(input: LoanInput) {
  const principal = parseMoney(input.principal, { name: 'Principal' })
  if (!principal) throw new ValidationError('Enter a principal of at least one paisa.')
  const fees = parseMoney(input.fees, { name: 'Upfront fees' })
  const rate = parseRate(input.annualRate), months = term(input.months, 'months')
  const scale = RATE_ONE * 12n
  const { lump, stream } = factors(rate, scale, months)
  const emi = rounded(principal * lump, stream)
  const schedule: Instalment[] = []
  let balance = principal, interest = 0n
  for (let month = 1; month <= months && balance > 0n; month++) {
    const opening = balance
    const charge = rounded(opening * rate, scale)
    if (emi <= charge) throw new ValidationError('The rounded EMI would pay no principal. Shorten the term or increase the principal.')
    const paid = month === months || emi - charge >= opening ? opening : emi - charge
    balance -= paid
    interest += charge
    schedule.push({ month, opening, payment: paid + charge, principal: paid, interest: charge, balance })
  }
  const repayments = principal + interest
  return { principal, rate, months, fees, emi, schedule, interest, repayments, cost: interest + fees, total: repayments + fees }
}
export type Loan = ReturnType<typeof calculateLoan>

// Only generated month indices and unsigned decimal amounts enter the CSV.
export function scheduleCsv(schedule: Instalment[]) {
  const header = 'Month,Opening (INR),Instalment (INR),Principal (INR),Interest (INR),Balance (INR)'
  const rows = schedule.map(row => [
    row.month, ...[row.opening, row.payment, row.principal, row.interest, row.balance].map(plainRupees),
  ].join(','))
  return [header, ...rows].join('\r\n') + '\r\n'
}

export function calculateGrowth(input: GrowthInput) {
  const initial = parseMoney(input.initial, { name: 'Initial investment' })
  const contribution = parseMoney(input.contribution, { name: 'Contribution per period' })
  if (!initial && !contribution) throw new ValidationError('Invest at least one paisa initially or per period.')
  const years = term(input.years, 'years'), rate = parseRate(input.annualRate)
  const perYear = frequency[input.frequency], periods = years * perYear
  const { lump, stream, denominator } = factors(rate, RATE_ONE * BigInt(perYear), periods, input.timing)
  const recurring = contribution * BigInt(periods), contributed = initial + recurring
  const value = rounded(initial * lump + contribution * stream, denominator)
  return { initial, contribution, rate, years, periods, recurring, contributed, gain: value - contributed, value }
}
