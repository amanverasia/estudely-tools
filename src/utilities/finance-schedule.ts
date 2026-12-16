import { h } from '../dom'
import { type Loan, scheduleCsv } from './finance-models'
import { formatMoney, formatRate } from './finance-money'
import { type Run, textOutput } from './types'

function grid(title: string, columns: string[], body: HTMLElement, foot?: HTMLElement) {
  return h('div', { class: 'finance-scroll', role: 'region', tabindex: 0, 'aria-label': title },
    h('table', {}, h('caption', { class: 'sr-only' }, title),
      h('thead', {}, h('tr', {}, ...columns.map(name => h('th', { scope: 'col' }, name)))), body, foot))
}

const cell = (amount: bigint) => h('td', {}, formatMoney(amount))
const last = (loan: Loan) => loan.schedule.at(-1)!.payment

function schedule(title: string, loan: Loan) {
  const body = h('tbody')
  const totals = h('tfoot', {}, h('tr', {}, h('th', { scope: 'row' }, 'Total'), h('td', {}, '—'),
    cell(loan.repayments), cell(loan.principal), cell(loan.interest), cell(0n)))
  const count = loan.schedule.length
  const details = h('details', { class: 'finance-schedule' }, h('summary', {}, `${title} · ${count} ${count === 1 ? 'payment' : 'payments'}`),
    grid(title, ['Month', 'Opening', 'Instalment', 'Principal', 'Interest', 'Balance'], body, totals))
  // Avoid building up to 1,200 offscreen rows just to compare two totals.
  details.addEventListener('toggle', () => {
    for (const row of loan.schedule) {
      body.append(h('tr', {}, h('th', { scope: 'row' }, String(row.month)),
        ...[row.opening, row.payment, row.principal, row.interest, row.balance].map(cell)))
    }
  }, { once: true })
  return details
}

const metrics = [
  ['Principal', (loan: Loan) => loan.principal],
  ['Monthly EMI', (loan: Loan) => loan.emi],
  ['Last instalment', last],
  ['Total interest', (loan: Loan) => loan.interest],
  ['Total instalments', (loan: Loan) => loan.repayments],
  ['Upfront fees', (loan: Loan) => loan.fees],
  ['Interest + fees', (loan: Loan) => loan.cost],
  ['Total outlay', (loan: Loan) => loan.total],
] as const

function comparison(a: Loan, b: Loan) {
  const body = h('tbody', {},
    h('tr', {}, h('th', { scope: 'row' }, 'Annual rate'), h('td', {}, formatRate(a.rate)),
      h('td', {}, formatRate(b.rate)), h('td', {}, formatRate(b.rate - a.rate, ' points'))),
    h('tr', {}, h('th', { scope: 'row' }, 'Term (months)'), h('td', {}, String(a.months)),
      h('td', {}, String(b.months)), h('td', {}, String(b.months - a.months))))
  for (const [name, amount] of metrics) {
    body.append(h('tr', {}, h('th', { scope: 'row' }, name),
      cell(amount(a)), cell(amount(b)), cell(amount(b) - amount(a))))
  }
  return grid('Loan comparison', ['Measure', 'Loan A', 'Loan B', 'B − A'], body)
}

function summary(title: string, loan: Loan) {
  return [
    `${title} · ${formatRate(loan.rate)} per year · ${loan.months} ${loan.months === 1 ? 'month' : 'months'}`,
    ...metrics.map(([name, amount]) => `${name}: ${formatMoney(amount(loan))}`),
    `Instalments paid: ${loan.schedule.length}`,
  ]
}

export function loanResults(ctx: Run, a: Loan, b: Loan | undefined, csv: boolean) {
  const report = ['Hypothetical loan estimate · fixed rate, monthly reducing balance, fees paid upfront.']
  if (b) {
    const delta = b.cost - a.cost
    const difference = delta === 0n ? 'Both loans have the same interest plus fees.'
      : `Loan B costs ${formatMoney(delta < 0n ? -delta : delta)} ${delta < 0n ? 'less' : 'more'} in interest and fees.`
    const note = a.principal === b.principal ? difference : `${difference} The borrowed amounts differ.`
    ctx.detail(h('p', {}, note))
    ctx.detail(comparison(a, b))
    report.push(note)
  }
  report.push('', ...summary(b ? 'Loan A' : 'Loan', a))
  if (b) report.push('', ...summary('Loan B', b))
  const files = [textOutput(report.join('\n'), b ? 'loan-comparison.txt' : 'loan.txt')]
  function add(loan: Loan, title: string, name: string) {
    ctx.detail(schedule(title, loan))
    if (csv) files.push(textOutput(scheduleCsv(loan.schedule), name, 'text/csv'))
  }
  if (b) {
    add(a, 'Loan A repayment schedule', 'loan-a.csv')
    add(b, 'Loan B repayment schedule', 'loan-b.csv')
  } else add(a, 'Repayment schedule', 'repayment.csv')
  return files
}
