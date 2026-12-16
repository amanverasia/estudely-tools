// @vitest-environment jsdom
import { expect, it, vi } from 'vitest'
import { OpsClient } from '../job/ops-client'
import setup from './chains'
import { defaults } from './chains-model'
import { pdfStep } from './chains-pdf'
import { reviewColumns, reviewText } from './chains-review'
import type { Run } from './types'

function editor() {
  const options = document.createElement('div')
  const abort = new AbortController()
  document.body.append(options)
  const operation = setup({ id: 'chains', options, signal: abort.signal, text: document.createElement('textarea'), changed: vi.fn() })
  const button = (label: string) => [...options.querySelectorAll('button')]
    .find(b => (b.getAttribute('aria-label') ?? b.textContent) === label)!
  return { options, button, operation, abort }
}

it('retains settings when moving a step, validates the new order, and limits available additions to compatible slots', () => {
  const { options, button, operation, abort } = editor()
  operation.selection?.([new File([], 'example.png')])
  expect(operation.validate?.()).toBeUndefined()
  button('Edit Resize images').click()
  const side = options.querySelector<HTMLInputElement>('[data-step="resize-image"] input')!
  side.value = '0'
  side.dispatchEvent(new Event('input', { bubbles: true }))
  expect(operation.validate?.()).toMatch(/Step 1.*Longest side/)
  expect(button('Export recipe').disabled).toBe(true)
  side.value = '64'
  side.dispatchEvent(new Event('input', { bubbles: true }))
  button('Move Resize images down').click()
  expect(document.activeElement).toBe(button('Move Resize images down'))
  expect(operation.validate?.()).toBeUndefined()
  expect(side.value).toBe('64')
  button('Move Resize images down').click()
  expect(operation.validate?.()).toMatch(/before converting/)
  button('Start empty').click()
  expect(operation.validate?.()).toMatch(/Add at least one/)
  expect(button('+ Unwrap lines').disabled).toBe(true)
  button('+ Create ZIP').click()
  button('+ Rename files').click()
  expect([...options.querySelectorAll<HTMLElement>('[data-step]')].map(el => el.dataset.step)).toEqual(['rename', 'zip'])
  abort.abort()
})

it('leaves an invalid column choice editable, then uses the corrected numeric series without changing recipe defaults', async () => {
  const step = defaults('chart')
  if (step.kind !== 'chart') throw new Error('Expected chart.')
  const waiting = reviewColumns([['Name', 'Score'], ['A', '4'], ['B', '12']], step.options, new AbortController().signal)
  const dialog = document.querySelector('dialog')!
  const value = dialog.querySelectorAll('input')[1]!
  const next = dialog.querySelector<HTMLButtonElement>('button.primary')!
  value.value = '1'
  next.click()
  expect(dialog.querySelector('[role="alert"]')!.textContent).toContain('numbers')
  value.value = '2'
  next.click()
  await expect(waiting).resolves.toMatchObject({ value: 2, points: [{ label: 'A', value: 4 }, { label: 'B', value: 12 }] })
  expect(step.options.value).toBe(0)
  expect(document.querySelector('dialog')).toBeNull()
})

it('cleans up a review when aborted and treats Escape as cancellation', async () => {
  for (const pressEscape of [false, true]) {
    const controller = new AbortController()
    const waiting = reviewText('ESDY-LEAK-7f3a9c', controller.signal)
    if (pressEscape) document.querySelector('dialog')!.dispatchEvent(new Event('cancel'))
    else controller.abort()
    await expect(waiting).rejects.toMatchObject({ name: 'CancelledError' })
    expect(document.querySelector('dialog')).toBeNull()
    expect(document.body.textContent).not.toContain('ESDY-LEAK-7f3a9c')
  }
})

it('pauses before modifying a signed source and never starts processing when consent is declined', async () => {
  const ops = new OpsClient()
  const bytes = Uint8Array.of(1)
  const inspect = vi.spyOn(ops, 'run').mockResolvedValue({
    bytes, pageCount: 1, safety: { signed: true, hasScripts: true, hasForm: false, internalLinks: 0, hasOutline: false,
      hasAttachments: false, hasTags: false, hasLayers: false, hasXfa: false, hasPageLabels: false },
  })
  const ctx: Run = { ops, files: [], text: '', progress: vi.fn(), note: vi.fn(), detail: vi.fn(), signal: new AbortController().signal }
  const step = defaults('compress')
  if (step.kind !== 'compress') throw new Error('Expected compression.')
  const waiting = pdfStep(ctx, [{ name: 'ESDY-LEAK-7f3a9c.pdf', type: 'application/pdf', bytes }], step)
  await vi.waitFor(() => expect(document.querySelector('dialog')).not.toBeNull())
  const dialog = document.querySelector('dialog')!
  expect(dialog.textContent).toMatch(/invalidate signatures/)
  expect(dialog.textContent).toContain('launch actions')
  expect(dialog.textContent).not.toContain('ESDY-LEAK-7f3a9c')
  dialog.querySelector<HTMLButtonElement>('button:not(.primary)')!.click()
  await expect(waiting).rejects.toMatchObject({ name: 'CancelledError' })
  expect(inspect).toHaveBeenCalledTimes(1)
  expect(inspect.mock.calls[0]![0]).toBe('readPdf')
})
