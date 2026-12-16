import { ValidationError } from '../lib/errors'

// Every monetary value is an integer number of paise. Rates have four
// decimal places in percent, so a factor of 1 (100%) is one million units.
export const RATE_ONE = 1_000_000n
const maxPaise = 10n ** 16n - 1n
export const maxAmount = formatMoney(maxPaise)

// Non-negative ratios only. Signed amounts round their magnitude first.
export function rounded(numerator: bigint, denominator: bigint) {
  return (numerator + denominator / 2n) / denominator
}

export function parseMoney(raw: string, { signed = false, name = 'Amount' } = {}) {
  const input = raw.trim()
  // Check comma positions before removing them. The last group is always
  // three digits, preceded by pairs and a one- or two-digit leading group.
  const match = input.length <= 64 && /^(-)?(?:₹ ?)?(\d+|\d{1,2}(?:,\d{2})*,\d{3})(?:\.(\d+))?$/.exec(input)
  if (!match) throw new ValidationError(`${name}: use digits, optional Indian commas and a decimal point, e.g. 1,23,456.78.`)
  if (match[1] && !signed) throw new ValidationError(`${name}: enter a non-negative amount.`)
  const fraction = (match[3] ?? '').padEnd(3, '0')
  const value = BigInt(match[2]!.replaceAll(',', '')) * 100n + rounded(BigInt(fraction.slice(0, 3)), 10n)
  if (value > maxPaise) throw new ValidationError(`${name}: the maximum magnitude after rounding is ${maxAmount}.`)
  return match[1] ? -value : value
}

export function parseRate(raw: string) {
  const input = raw.trim()
  const match = input.length <= 64 && /^(\d+)(?:\.(\d{1,4}))?$/.exec(input)
  if (match) {
    const value = BigInt(match[1]! + (match[2] ?? '').padEnd(4, '0'))
    if (value <= RATE_ONE) return value
  }
  throw new ValidationError('Enter a rate from 0 to 100 with at most four decimal places.')
}

export function formatRate(rate: bigint, suffix = '%') {
  const absolute = rate < 0n ? -rate : rate
  const fraction = (absolute % 10000n).toString().padStart(4, '0').replace(/0+$/, '')
  return `${rate < 0n ? '-' : ''}${absolute / 10000n}${fraction ? `.${fraction}` : ''}${suffix}`
}

export function plainRupees(value: bigint) {
  const absolute = value < 0n ? -value : value
  return `${value < 0n ? '-' : ''}${absolute / 100n}.${(absolute % 100n).toString().padStart(2, '0')}`
}

export function formatMoney(value: bigint) {
  const digits = plainRupees(value < 0n ? -value : value)
  // Include the decimal point and two paise digits in the final group.
  let grouped = digits.slice(-6)
  for (let end = digits.length - 6; end > 0; end -= 2) {
    grouped = `${digits.slice(Math.max(0, end - 2), end)},${grouped}`
  }
  return `${value < 0n ? '-' : ''}₹${grouped}`
}

const small = ['zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten',
  'eleven', 'twelve', 'thirteen', 'fourteen', 'fifteen', 'sixteen', 'seventeen', 'eighteen', 'nineteen']
const tens = ['', '', 'twenty', 'thirty', 'forty', 'fifty', 'sixty', 'seventy', 'eighty', 'ninety']
const scales = [[10_000_000, 'crore'], [100_000, 'lakh'], [1000, 'thousand'], [100, 'hundred']] as const

function words(n: number): string {
  for (const [size, name] of scales) {
    if (n < size) continue
    const head = `${words(Math.floor(n / size))} ${name}`
    return n % size ? head + (size === 100 ? ' and ' : ' ') + words(n % size) : head
  }
  if (n < 20) return small[n]!
  return tens[Math.floor(n / 10)]! + (n % 10 ? `-${small[n % 10]}` : '')
}

export function rupeesInWords(value: bigint) {
  const absolute = value < 0n ? -value : value
  if (absolute > maxPaise) throw new ValidationError(`Use an amount no larger in magnitude than ${maxAmount}.`)
  // Only the separate whole-rupee and paise integers fit exactly in Number.
  const rupees = Number(absolute / 100n), paise = Number(absolute % 100n)
  const units = []
  if (rupees || !paise) units.push(`${words(rupees)} ${rupees === 1 ? 'rupee' : 'rupees'}`)
  if (paise) units.push(`${words(paise)} ${paise === 1 ? 'paisa' : 'paise'}`)
  const phrase = (value < 0n ? 'minus ' : '') + units.join(' and ')
  return `${phrase[0]!.toUpperCase()}${phrase.slice(1)} only`
}

export function calculateGst(amount: string, percent: string, basis: 'inclusive' | 'exclusive', split: 'dual' | 'igst') {
  const price = parseMoney(amount), rate = parseRate(percent)
  const inclusive = basis === 'inclusive'
  const tax = rounded(price * rate, inclusive ? RATE_ONE + rate : RATE_ONE)
  const base = inclusive ? price - tax : price
  const igst = split === 'igst' ? tax : 0n
  const sgst = (tax - igst) / 2n
  return { base, rate, tax, total: base + tax, cgst: tax - igst - sgst, sgst, igst }
}
