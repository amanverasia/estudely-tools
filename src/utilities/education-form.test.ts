// @vitest-environment jsdom
import { expect, it, vi } from 'vitest'
import setup from './education'
import type { Run } from './types'

function form(id: 'attendance' | 'eligibility') {
  const signal = new AbortController().signal
  const options = document.createElement('div'), detail = document.createElement('div')
  const changed = vi.fn()
  document.body.append(options)
  const operation = setup({ id, options, text: document.createElement('textarea'), signal, changed })
  const ctx: Run = { signal, text: '', files: [], ops: {} as Run['ops'], progress: vi.fn(), note: vi.fn(),
    detail: el => detail.replaceChildren(el) }
  const get = (label: string) => [...options.querySelectorAll('label')].find(el => el.textContent === label)!.control as HTMLInputElement
  const button = (text: string) => [...options.querySelectorAll('button')].find(el => el.textContent === text)!
  async function run() {
    const [result] = await operation.run(ctx)
    return (result!.bytes as Blob).text()
  }
  return { get, button, changed, run, detail, validate: operation.validate! }
}

it('blocks impossible class counts without quoting input, then recalculates from the edited values', async () => {
  const { get, validate, run, detail } = form('attendance')
  const attended = get('Classes attended')
  get('Classes held').value = '3'
  attended.value = 'ESDY-LEAK-7f3a9c'
  expect(validate()).toMatch(/whole number/)
  expect(validate()).not.toContain(attended.value)
  attended.value = '4'
  expect(validate()).toMatch(/cannot exceed/)
  attended.value = '3'
  get('Target (%)').value = '100'
  get('Planned absences').value = '1'
  expect(validate()).toBeUndefined()
  expect(await run()).toContain('100% is unreachable')
  expect(detail.textContent).toContain('After plan: 3 / 4 = 75.00%')
})

it('omits unchecked rules and keeps dynamic date controls keyboard-reachable and inert as text', async () => {
  const { get, button, validate, changed, run, detail } = form('eligibility')
  expect(validate()).toContain('Choose')
  get('Age').click()
  get('Date of birth').value = '2008-02-29'
  get('Age').click()
  get('Date requirements').click()
  expect(validate()).toBeUndefined()
  const event = get('Event name (optional)')
  event.value = '<img src="/ESDY-LEAK-7f3a9c">'
  get('Date to check').value = '2024-02-29'
  get('Latest allowed date').value = '2024-02-29'
  button('Add date rule').click()
  const second = document.activeElement as HTMLInputElement
  expect(second).not.toBe(event)
  expect(second.labels?.[0]?.textContent).toBe('Event name (optional)')
  second.value = 'Second'
  const report = await run()
  expect(report).toContain('1 passed · 0 failed · 1 missing')
  expect(report).not.toContain('2008-02-29')
  expect(detail.textContent).toContain(event.value)
  expect(detail.querySelector('img')).toBeNull()
  button('Remove date rule 1').click()
  expect(document.activeElement).toBe(second)
  expect(changed).toHaveBeenCalledTimes(2)
  expect(await run()).toContain('Date 1 · Second')
  expect(detail.textContent).not.toContain('ESDY-LEAK-7f3a9c')
})
