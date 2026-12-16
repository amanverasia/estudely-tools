import { h } from '../dom'
import { ValidationError } from '../lib/errors'
import { radioField, textField } from '../ui/fields'
import { calculateGrowth, calculateLoan } from './finance-models'
import { calculateGst, formatMoney, formatRate, maxAmount, parseMoney, rupeesInWords } from './finance-money'
import { loanResults } from './finance-schedule'
import { type Setup, textOutput } from './types'
import './finance.css'

const hint = (text: string) => h('p', { class: 'blurb' }, text)
const row = (...items: HTMLElement[]) => h('div', { class: 'field-row' }, ...items)
const amountHint = 'Use digits or Indian commas. Amounts round to the nearest paisa, with halves rounded up.'
const rateHint = 'Rates: 0–100%, with up to four decimal places.'

// Text fields preserve decimal digits and punctuation for strict validation.
function numeric(label: string, value: string, mode: 'decimal' | 'numeric' = 'decimal') {
  const field = textField(label, { value })
  field.input.inputMode = mode
  return field
}

function copyParts(amount: string, words: string) {
  const status = h('span', { role: 'status', 'aria-live': 'polite' })
  const manual = h('textarea', { hidden: true, readonly: true, rows: 3, 'aria-label': 'Text to copy', spellcheck: 'false' })
  const group = h('div', { class: 'finance-copy' })
  let attempt = 0
  for (const [name, value] of [['amount', amount], ['words', words]] as const) {
    const button = h('button', { type: 'button' }, `Copy ${name}`)
    button.addEventListener('click', async () => {
      const current = ++attempt
      status.textContent = ''
      manual.hidden = true
      try {
        await navigator.clipboard.writeText(value)
        if (current === attempt) status.textContent = name === 'words' ? 'Words copied.' : 'Amount copied.'
      } catch {
        if (current !== attempt || !group.isConnected) return
        manual.value = value
        manual.hidden = false
        manual.focus()
        manual.select()
        status.textContent = 'Text selected. Copy with your device.'
      }
    })
    group.append(button)
  }
  group.append(status, manual)
  return group
}

const rupees: Setup = ({ options }) => {
  const amount = textField('Amount (₹)', { placeholder: '1,23,456.78',
    hint: 'Use digits or Indian commas. A leading minus sign is allowed, for example -₹12.50.' })
  options.append(amount.el,
    hint(`Leading zeros are ignored. Round to the nearest paisa, with halves away from zero. Zero has no sign. Maximum magnitude: ${maxAmount} after rounding.`))
  return {
    async run(ctx) {
      ctx.signal.throwIfAborted()
      const value = parseMoney(amount.get(), { signed: true })
      const grouped = formatMoney(value), words = rupeesInWords(value)
      ctx.detail(copyParts(grouped, words))
      return [textOutput(`${grouped}\n${words}`, 'rupees.txt')]
    },
  }
}

const gst: Setup = ({ options }) => {
  const price = numeric('Price (₹)', '')
  const rate = numeric('GST rate (%)', '18')
  const basis = radioField('Price basis', [['exclusive', 'Exclusive (add GST)'], ['inclusive', 'Inclusive (extract GST)']], 'exclusive')
  const split = radioField('Tax split', [['dual', 'CGST + SGST'], ['igst', 'IGST']], 'dual')
  const formula = {
    exclusive: 'GST = base × rate / 100. Total = base + GST.',
    inclusive: 'GST = total × rate / (100 + rate). Base = total − GST.',
  }
  const allocation = {
    dual: 'CGST and SGST share GST equally. CGST gets the extra paisa if the tax is odd.',
    igst: 'IGST is the full GST amount.',
  }
  const explain = () => [formula[basis.get()], 'GST rounds once to the nearest paisa, halves up.', allocation[split.get()]]
  const explanation = hint('')
  function update() {
    explanation.replaceChildren(...explain().flatMap((sentence, i) => [i ? ' ' : '', h('span', { 'data-i18n': true }, sentence)]))
  }
  basis.onChange(update)
  split.onChange(update)
  update()
  options.append(row(price.el, rate.el), hint(amountHint), hint(rateHint), row(basis.el, split.el),
    explanation, hint('Estimate only. The rate is an editable example. Check the applicable rate and tax split.'))
  return {
    async run(ctx) {
      ctx.signal.throwIfAborted()
      const result = calculateGst(price.get(), rate.get(), basis.get(), split.get())
      const lines = [
        `GST estimate · ${basis.get()} price · ${formatRate(result.rate)}`,
        `Taxable base: ${formatMoney(result.base)}`,
        `GST: ${formatMoney(result.tax)}`,
        ...(split.get() === 'dual'
          ? [`CGST: ${formatMoney(result.cgst)}`, `SGST: ${formatMoney(result.sgst)}`]
          : [`IGST: ${formatMoney(result.igst)}`]),
        `Total including GST: ${formatMoney(result.total)}`,
        '', explain().join(' '),
      ]
      return [textOutput(lines.join('\n'), 'gst.txt')]
    },
  }
}

function loanFields(name: 'Loan A' | 'Loan B') {
  const principal = numeric('Principal (₹)', '1,00,000')
  const rate = numeric('Annual interest (%)', name === 'Loan A' ? '10' : '9.5')
  const months = numeric('Term (months)', '12', 'numeric')
  const fees = numeric('Upfront fees (₹)', name === 'Loan A' ? '0' : '500')
  const el = h('fieldset', { class: 'field finance-group' }, h('legend', {}, name),
    row(principal.el, rate.el, months.el, fees.el))
  function read() {
    try {
      return calculateLoan({ principal: principal.get(), annualRate: rate.get(), months: months.get(), fees: fees.get() })
    } catch (err) {
      if (err instanceof ValidationError) throw new ValidationError(`${name}: ${err.message}`)
      throw err
    }
  }
  return { el, read }
}

function investmentFields(sip: boolean) {
  const initial = numeric('Initial investment (₹)', '10,000')
  const contribution = numeric('Contribution per period (₹)', sip ? '1,000' : '0')
  const rate = numeric('Assumed annual return (%)', sip ? '12' : '10')
  const years = numeric('Term (years)', sip ? '10' : '2', 'numeric')
  const frequency = radioField('Contribution and compounding frequency', [
    ['monthly', 'Monthly'], ['quarterly', 'Quarterly'], ['half-yearly', 'Half-yearly'], ['yearly', 'Yearly'],
  ], sip ? 'monthly' : 'yearly')
  const timing = radioField('Contribution timing', [['end', 'End of each period'], ['begin', 'Beginning of each period']], 'end')
  const assumptions = 'The nominal annual return is divided by the number of periods per year. No fees, taxes, inflation or withdrawals. Actual returns can vary.'
  const el = h('div', { class: 'finance-panel' },
    row(...(sip ? [] : [initial.el]), contribution.el, rate.el, years.el),
    hint(`Choose 1–50 whole years. ${sip ? 'SIP starts at zero.' : 'The initial investment grows for the full term. Enter 0 for no regular contributions.'}`),
    frequency.el, timing.el, hint(assumptions),
    hint('Each period, add any beginning contribution, compound the balance, then add any end contribution. Growth rounds to paise only at the end.'))
  function report() {
    const result = calculateGrowth({
      initial: sip ? '0' : initial.get(), contribution: contribution.get(), annualRate: rate.get(),
      years: years.get(), frequency: frequency.get(), timing: timing.get(),
    })
    const lines = [
      `Hypothetical ${sip ? 'SIP' : 'compound growth'} · ${formatRate(result.rate)} per year`,
      `${result.periods} ${frequency.get()} ${result.periods === 1 ? 'period' : 'periods'} over ${result.years} ${result.years === 1 ? 'year' : 'years'}`,
      `Initial investment: ${formatMoney(result.initial)}`,
      `Per period (${timing.get() === 'begin' ? 'beginning' : 'end'}): ${formatMoney(result.contribution)}`,
      `Regular contributions: ${formatMoney(result.recurring)}`,
      `Total contributed: ${formatMoney(result.contributed)}`,
      `Estimated gain: ${formatMoney(result.gain)}`,
      `Final value: ${formatMoney(result.value)}`, '', assumptions,
    ]
    return textOutput(lines.join('\n'), sip ? 'sip.txt' : 'compound-growth.txt')
  }
  return { el, report }
}

const plans: Setup = ({ options }) => {
  const mode = radioField('Calculation', [
    ['emi', 'EMI'], ['compare', 'Compare loans'], ['sip', 'SIP'], ['compound', 'Compound growth'],
  ], 'emi')
  const first = loanFields('Loan A'), second = loanFields('Loan B')
  const sip = investmentFields(true), compound = investmentFields(false)
  const csv = h('input', { type: 'checkbox' })
  const save = h('label', { class: 'choice' }, csv, 'Include repayment schedules as CSV')
  const loans = hint('Choose 1–600 whole months. Fixed annual interest divided by 12 applies to the opening balance. Pay at month-end. Fees are paid upfront, outside the loan.')
  const rounding = hint('The monthly EMI and each interest charge round to the nearest paisa, halves up. The last instalment clears the balance and may differ or fall early.')
  const panel = h('div', { class: 'finance-panel' })
  function update() {
    const selected = mode.get()
    if (selected === 'sip' || selected === 'compound') {
      panel.replaceChildren(selected === 'sip' ? sip.el : compound.el)
    } else {
      panel.replaceChildren(first.el, ...(selected === 'compare' ? [second.el] : []), loans, rounding, save)
    }
  }
  mode.onChange(update)
  update()
  options.append(mode.el, hint(`Hypothetical estimates. Edit the examples to try your own figures. ${rateHint}`), panel, hint(amountHint))
  return {
    async run(ctx) {
      ctx.signal.throwIfAborted()
      const selected = mode.get()
      if (selected === 'sip') return [sip.report()]
      if (selected === 'compound') return [compound.report()]
      return loanResults(ctx, first.read(), selected === 'compare' ? second.read() : undefined, csv.checked)
    },
  }
}

const setup: Setup = editor => {
  switch (editor.id) {
    case 'rupees': return rupees(editor)
    case 'gst': return gst(editor)
    case 'finance': return plans(editor)
    default: throw new ValidationError('Choose a finance tool.')
  }
}
export default setup
