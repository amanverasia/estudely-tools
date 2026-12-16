// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest'
import { localizeView } from '../i18n/view'
import { userMessage } from '../lib/errors'
import { LEAK_MARKER } from '../test/fixtures'
import setup from './finance'
import type { Run } from './types'

afterEach(() => vi.unstubAllGlobals())

function tool(id: 'rupees' | 'gst' | 'finance') {
  const controller = new AbortController()
  const options = document.createElement('div'), result = document.createElement('div')
  document.body.append(options, result)
  const op = setup({ id, options, text: document.createElement('textarea'), signal: controller.signal, changed: vi.fn() })
  const ctx: Run = { signal: controller.signal, files: [], text: '', ops: {} as Run['ops'],
    note: vi.fn(), progress: vi.fn(), detail: el => result.append(el) }
  async function run() {
    result.replaceChildren()
    const files = await op.run(ctx)
    return { files, text: await (files[0]!.bytes as Blob).text() }
  }
  const input = (label: string, group?: string) => Array.from(options.querySelectorAll<HTMLInputElement>('input[type=text]'))
    .find(el => el.labels![0]!.textContent === label && (!group || el.closest('fieldset')?.querySelector('legend')?.textContent === group))!
  const choose = (value: string) => options.querySelector<HTMLInputElement>(`[value="${value}"]`)!.click()
  return { options, result, controller, run, input, choose }
}

it('only tries the clipboard on request and selects just the words if permission is denied', async () => {
  const writeText = vi.fn().mockRejectedValue(new Error(LEAK_MARKER))
  vi.stubGlobal('navigator', { clipboard: { writeText } })
  const t = tool('rupees')
  t.input('Amount (₹)').value = '000001.005'
  expect((await t.run()).text).toBe('₹1.01\nOne rupee and one paisa only')
  expect(writeText).not.toHaveBeenCalled()
  const copy = [...t.result.querySelectorAll('button')].find(button => button.textContent === 'Copy words')!
  copy.click()
  await vi.waitFor(() => expect(t.result.querySelector('textarea')!.hidden).toBe(false))
  const manual = t.result.querySelector('textarea')!
  expect(document.activeElement).toBe(manual)
  expect(manual.value.slice(manual.selectionStart, manual.selectionEnd)).toBe('One rupee and one paisa only')
  expect(t.result.textContent).not.toContain(LEAK_MARKER)
})

it('changes GST basis and split without stale formulae or rounded components', async () => {
  const t = tool('gst')
  t.input('Price (₹)').value = '10.00'
  t.input('GST rate (%)').value = '2.5'
  expect((await t.run()).text).toContain('CGST: ₹0.13\nSGST: ₹0.12')
  t.choose('inclusive')
  t.choose('igst')
  t.input('Price (₹)').value = '10.25'
  const { text } = await t.run()
  expect(text).toContain('Taxable base: ₹10.00\nGST: ₹0.25\nIGST: ₹0.25')
  expect(text).toContain('GST = total × rate / (100 + rate)')
  expect(text).not.toContain('CGST')
})

it('translates the active GST formula without copying the interface language into the report', async () => {
  const t = tool('gst')
  t.input('Price (₹)').value = '118'
  const view = localizeView(t.options)
  const original = document.documentElement.lang
  try {
    document.documentElement.lang = 'hi'
    view.refresh()
    expect(t.options.textContent).toContain('GST = मूल कीमत × दर')
    t.choose('inclusive')
    await Promise.resolve()
    expect(t.options.textContent).toContain('GST = कुल × दर')
    const { text } = await t.run()
    expect(text).toContain('Taxable base: ₹100.00')
    expect(text).toContain('GST = total × rate / (100 + rate)')
    document.documentElement.lang = 'gu'
    view.refresh()
    expect(t.options.textContent).toContain('GST = કુલ × દર')
    expect((await t.run()).text).toBe(text)
  } finally {
    view.dispose()
    document.documentElement.lang = original
  }
})

it('keeps loan A across modes but excludes inactive inputs and CSV options from projections', async () => {
  const t = tool('finance')
  t.input('Principal (₹)').value = '1000'
  t.input('Term (months)').value = '1'
  t.input('Annual interest (%)').value = '12'
  const one = await t.run()
  expect(one.files.map(file => file.name)).toEqual(['loan.txt'])
  expect(one.text).toContain('Total interest: ₹10.00')
  t.choose('compare')
  t.options.querySelector<HTMLInputElement>('input[type=checkbox]')!.click()
  const comparison = await t.run()
  expect(comparison.files.map(file => file.name)).toEqual(['loan-comparison.txt', 'loan-a.csv', 'loan-b.csv'])
  expect(comparison.text).toContain('The borrowed amounts differ.')
  expect(t.result.textContent).toContain('-2.5 points')
  expect(t.result.querySelectorAll('details table')).toHaveLength(2)
  const schedule = t.result.querySelector('details')!
  schedule.open = true
  await vi.waitFor(() => expect(schedule.querySelectorAll('tbody tr')).toHaveLength(1))
  expect([...schedule.querySelectorAll('tbody td')].map(el => el.textContent))
    .toEqual(['₹1,000.00', '₹1,010.00', '₹1,000.00', '₹10.00', '₹0.00'])
  expect(await (comparison.files[1]!.bytes as Blob).text()).toContain('1,1000.00,1010.00,1000.00,10.00,0.00')
  t.input('Principal (₹)', 'Loan B').value = LEAK_MARKER
  const error = await t.run().catch(userMessage)
  expect(error).toMatch(/^Loan B: Principal:/)
  expect(error).not.toContain(LEAK_MARKER)
  expect(t.result.childElementCount).toBe(0)
  t.choose('sip')
  t.input('Term (years)').value = '1'
  t.choose('begin')
  const sip = await t.run()
  expect(sip.files.map(file => file.name)).toEqual(['sip.txt'])
  expect(sip.text).toContain('Final value: ₹12,809.33')
  t.choose('compound')
  expect((await t.run()).text).toContain('Final value: ₹12,100.00')
  t.choose('emi')
  expect((await t.run()).text).toBe(one.text)
})

it('does not create schedules or reports for an aborted job', async () => {
  const t = tool('finance')
  t.controller.abort()
  await expect(t.run()).rejects.toMatchObject({ name: 'AbortError' })
  expect(t.result.childElementCount).toBe(0)
})
