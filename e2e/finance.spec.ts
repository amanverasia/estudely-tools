import { expect, test, type Page } from '@playwright/test'
import { choose, cspViolations, downloadResults, expectInjectionBlocked, LEAK_MARKER, readZip, run,
  runButton, status, watchNetwork } from './helpers'

const output = (page: Page) => page.getByRole('textbox', { name: 'Result text', exact: true })
const checks = new WeakMap<Page, () => Promise<void>>()

test.beforeEach(async ({ page, baseURL }) => {
  const net = watchNetwork(page), csp = await cspViolations(page)
  const logs: string[] = []
  page.on('console', message => logs.push(message.text()))
  await page.setViewportSize({ width: 320, height: 740 })
  checks.set(page, async () => {
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
    for (const request of net.requests) {
      expect(new URL(request.url).origin).toBe(new URL(baseURL!).origin)
      expect(['GET', 'HEAD']).toContain(request.method)
      expect(request.postData).toBeNull()
    }
    const traces = JSON.stringify([net.requests, net.pageUrls, page.url(), logs])
    for (const marker of [LEAK_MARKER, '0098765432', '1,234.56', '12,809.33', '31.69 less']) {
      expect(traces).not.toContain(marker)
    }
    await expectInjectionBlocked(net)
    expect(await csp.violations()).toEqual([])
    expect(csp.consoleProblems).toEqual([])
    expect(csp.pageErrors).toEqual([])
    expect(await page.evaluate(async () => [
      ...Object.keys(localStorage).filter(k => k !== 'theme'), ...Object.keys(sessionStorage),
      ...await caches.keys(), ...await navigator.serviceWorker.getRegistrations(),
      ...(typeof indexedDB.databases === 'function' ? await indexedDB.databases() : []),
    ])).toEqual([])
  })
})
test.afterEach(async ({ page }) => { await checks.get(page)?.() })

async function open(page: Page, id: string) {
  await page.goto(`/#/${id}`)
  await expect(runButton(page)).toBeEnabled()
  await expect(page.locator('.drop')).toHaveCount(0)
}

test('rupees: keyboard validation, rounding, separate copy actions and Clear @mobile', async ({ page }) => {
  await open(page, 'rupees')
  const copied = await page.evaluateHandle(() => {
    const values: string[] = []
    Object.defineProperty(navigator, 'clipboard', { value: { async writeText(value: string) { values.push(value) } } })
    return values
  })
  const amount = page.getByLabel('Amount (₹)')
  await amount.fill(LEAK_MARKER)
  await amount.press('Enter')
  await expect(status(page)).toHaveAttribute('data-state', 'error')
  await expect(status(page)).not.toContainText(LEAK_MARKER)
  await expect(page.locator('.results')).toHaveCount(0)
  await amount.fill('-0098765432.015')
  await amount.press('Enter')
  const words = 'Minus nine crore eighty-seven lakh sixty-five thousand four hundred and thirty-two rupees and two paise only'
  await expect(output(page)).toHaveValue(`-₹9,87,65,432.02\n${words}`)
  await expect(page.getByRole('heading', { name: 'Ready' })).toBeFocused()
  expect(await copied.jsonValue()).toEqual([])
  await page.getByRole('button', { name: 'Copy words' }).press('Enter')
  await expect(page.getByText('Words copied.')).toBeVisible()
  await page.getByRole('button', { name: 'Copy amount' }).press('Space')
  await expect(page.getByText('Amount copied.')).toBeVisible()
  expect(await copied.jsonValue()).toEqual([words, '-₹9,87,65,432.02'])
  page.once('dialog', dialog => void dialog.accept())
  await page.getByRole('button', { name: 'Clear', exact: true }).press('Enter')
  await expect(amount).toHaveValue('')
  await expect(page.locator('.results')).toHaveCount(0)
})

test('GST: add a fractional split tax, then recover the base as IGST @mobile', async ({ page }) => {
  await open(page, 'gst')
  const price = page.getByLabel('Price (₹)')
  await price.fill('1,234.56')
  await page.getByLabel('GST rate (%)').fill('7.5')
  await run(page)
  await expect(output(page)).toHaveValue(/GST: ₹92\.59\nCGST: ₹46\.30\nSGST: ₹46\.29\nTotal including GST: ₹1,327\.15/)
  await choose(page, 'Price basis', 'Inclusive (extract GST)')
  await expect(output(page)).toHaveCount(0)
  await choose(page, 'Tax split', 'IGST')
  await price.fill('1327.15')
  await price.press('Control+Enter')
  await expect(output(page)).toHaveValue(/Taxable base: ₹1,234\.56\nGST: ₹92\.59\nIGST: ₹92\.59\nTotal including GST: ₹1,327\.15/)
  await expect(output(page)).toHaveValue(/GST = total × rate \/ \(100 \+ rate\)/)
})

test('EMI: inspect the last payment, compare costs and export both schedules @mobile', async ({ page }) => {
  await open(page, 'finance')
  const a = page.getByRole('group', { name: 'Loan A' })
  await a.getByLabel('Principal (₹)').fill('1000')
  await a.getByLabel('Annual interest (%)').fill('12')
  await a.getByLabel('Upfront fees (₹)').fill('15.50')
  await run(page)
  await expect(output(page)).toHaveValue(/Monthly EMI: ₹88\.85\nLast instalment: ₹88\.84\nTotal interest: ₹66\.19/)
  await expect(page.locator('.results a.download')).toHaveCount(1)
  await page.locator('.finance-schedule summary').press('Enter')
  const table = page.getByRole('region', { name: 'Repayment schedule' })
  await expect(table.locator('tbody tr')).toHaveCount(12)
  await expect(table.locator('tbody tr').last().locator('td')).toHaveText(['₹87.96', '₹88.84', '₹87.96', '₹0.88', '₹0.00'])
  await table.focus()
  await expect(table).toBeFocused()
  await choose(page, 'Calculation', 'Compare loans')
  const b = page.getByRole('group', { name: 'Loan B' })
  await b.getByLabel('Principal (₹)').fill('1000')
  await b.getByLabel('Annual interest (%)').fill('0')
  await b.getByLabel('Term (months)').fill('3')
  await b.getByLabel('Upfront fees (₹)').fill('50')
  await page.getByLabel('Include repayment schedules as CSV').press('Space')
  await run(page)
  await expect(page.locator('.results')).toContainText('Loan B costs ₹31.69 less in interest and fees.')
  const comparison = page.getByRole('table', { name: 'Loan comparison' })
  await expect(comparison.getByRole('row', { name: /Interest \+ fees/ }).locator('td')).toHaveText(['₹81.69', '₹50.00', '-₹31.69'])
  await page.locator('.finance-schedule summary').last().press('Enter')
  await expect(page.getByRole('table', { name: 'Loan B repayment schedule' }).locator('tbody tr')).toHaveCount(3)
  const files = readZip((await downloadResults(page)).path)
  expect(new TextDecoder().decode(files['loan-a.csv'])).toContain('12,87.96,88.84,87.96,0.88,0.00')
  expect(new TextDecoder().decode(files['loan-b.csv'])).toContain('3,333.34,333.34,333.34,0.00,0.00')
})

test('growth: reject a bad term and distinguish SIP timing from a quarterly lump sum @mobile', async ({ page }) => {
  await open(page, 'finance')
  await choose(page, 'Calculation', 'SIP')
  const years = page.getByLabel('Term (years)')
  await years.fill('0')
  await run(page)
  await expect(status(page)).toContainText('whole number of years')
  await years.fill('1')
  await run(page)
  await expect(output(page)).toHaveValue(/Hypothetical SIP[\s\S]*Total contributed: ₹12,000\.00\nEstimated gain: ₹682\.50\nFinal value: ₹12,682\.50/)
  await choose(page, 'Contribution timing', 'Beginning of each period')
  await run(page)
  await expect(output(page)).toHaveValue(/Final value: ₹12,809\.33/)
  await choose(page, 'Calculation', 'Compound growth')
  await years.fill('1')
  await choose(page, 'Contribution and compounding frequency', 'Quarterly')
  await run(page)
  await expect(output(page)).toHaveValue(/Hypothetical compound growth[\s\S]*Total contributed: ₹10,000\.00\nEstimated gain: ₹1,038\.13\nFinal value: ₹11,038\.13/)
})
