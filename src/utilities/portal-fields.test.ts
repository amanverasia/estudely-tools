// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest'
import applications from './applications'
import { sizeFields } from './portal-fields'
import { requirementsPreview } from './requirements-preview'

afterEach(() => { document.body.replaceChildren() })

function edit(input: HTMLInputElement | HTMLTextAreaElement, value: string) {
  input.value = value
  input.dispatchEvent(new Event('input', { bubbles: true }))
}
function action(root: Element, text: string) {
  return [...root.querySelectorAll('button')].find(b => b.textContent === text)!
}

it('initialises a saved unit and strict limit, permits a blank packet bound and blocks an empty intersection', () => {
  const size = sizeFields({ unit: 'both', strictMax: true, minKB: 20, maxKB: 50 }, 'packet')
  document.body.append(size.el)
  expect(size.el.textContent).toContain('20480–49999 bytes')
  edit(size.minKB, '49')
  expect(size.el.textContent).toContain('No overlap')
  expect(size.maxKB.checkValidity()).toBe(false)
  expect(() => size.read()).toThrow(/No overlap/)
  edit(size.maxKB, '')
  expect(size.maxKB.checkValidity()).toBe(true)
  expect(size.read()).toEqual({ unit: 'both', strictMax: true, minKB: 49, maxKB: undefined })
  expect(size.el.textContent).toContain('At least 50176 bytes')
})

it.each([['form-photo', '20480–51200 bytes'], ['signature', '10240–20480 bytes']] as const)(
  '%s takes a maximum-only search offer and resets the original size range without changing dimensions', (id, defaults) => {
    const controller = new AbortController()
    const options = document.createElement('form')
    document.body.append(options)
    applications({ id, options, signal: controller.signal, text: document.createElement('textarea'),
      sizeRequest: { maxKB: 5, strictMax: true }, changed: vi.fn() })
    const size = options.querySelector('.portal-limits')!
    const [min, max] = size.querySelectorAll<HTMLInputElement>('input[type=number]')
    expect(size.textContent).toContain('0–5119 bytes')
    expect(min!.value).toBe('0')
    expect(max!.value).toBe('5')
    const width = options.querySelector<HTMLInputElement>('input[type=number]')!
    edit(width, '250')
    size.querySelector<HTMLInputElement>('input[value=bytes]')!.click()
    edit(min!, '9')
    expect(max!.checkValidity()).toBe(false)
    action(options, 'Reset size settings').click()
    expect(document.activeElement).toBe(max)
    expect(min!.labels![0]!.textContent).toBe('Minimum KB')
    expect(max!.checkValidity()).toBe(true)
    expect(size.textContent).toContain(defaults)
    expect(width.value).toBe('250')
    controller.abort()
})

function draftEditor() {
  const controller = new AbortController()
  const options = document.createElement('form')
  document.body.append(options)
  const part = (minKB: number, maxKB: number) => {
    const group = document.createElement('fieldset')
    const size = sizeFields({ minKB, maxKB }, 'picture')
    const changed = vi.fn()
    group.addEventListener('input', changed)
    group.append(size.el)
    options.append(group)
    return { ...size, group, changed }
  }
  const parts = { photo: part(20, 50), signature: part(10, 20), certificates: part(0, 500) }
  const draft = requirementsPreview({ id: 'exam-pack', signal: controller.signal, options,
    text: document.createElement('textarea'), changed: vi.fn() }, parts)
  options.prepend(draft.el)
  const input = draft.el.querySelector('textarea')!
  const paste = (value: string) => {
    edit(input, value)
    action(draft.el, 'Preview requirements').click()
  }
  return { ...parts, draft, input, paste, controller, apply: () => action(draft.el, 'Apply reviewed requirements').click() }
}

it('reviews edits atomically, keeps a blank minimum in its original bytes and invalidates only changed parts', () => {
  const { photo, signature, certificates, draft, paste, apply, controller } = draftEditor()
  paste('Photo: under 50,600 bytes. Signature: 10–20 KB. Certificates: PDF maximum 500 decimal KB.')
  const [portrait, mark, documents] = draft.el.querySelectorAll('.packet-slot')
  expect(portrait!.textContent).toContain('20480–50599 bytes')
  expect(mark!.textContent).toContain('Check the unit')
  expect(documents!.textContent).toContain('0–500000 bytes')
  const both = mark!.querySelector<HTMLInputElement>('input[value=both]')!
  both.click()
  const low = mark!.querySelector<HTMLInputElement>('input[type=number]')!
  edit(low, '20')
  apply()
  expect(draft.el.querySelector('[role=alert]')!.textContent).toMatch(/No overlap/)
  expect(photo.changed).not.toHaveBeenCalled()
  expect(certificates.getSizeMode().unit).toBe('binary')
  edit(low, '10')
  expect(mark!.textContent).toContain('10240–20000 bytes')
  mark!.parentElement!.querySelector<HTMLInputElement>('input[type=checkbox]')!.click()
  apply()
  expect(photo.read()).toEqual({ unit: 'bytes', strictMax: true, minKB: 20480, maxKB: 50600 })
  expect(photo.maxKB.labels![0]!.textContent).toBe('Maximum bytes')
  expect(photo.changed).toHaveBeenCalledOnce()
  expect(signature.changed).not.toHaveBeenCalled()
  expect(certificates.getSizeMode().unit).toBe('decimal')
  expect(certificates.changed).toHaveBeenCalledOnce()
  controller.abort()
})

it('requires an explicit replacement for unrepresentable retained bytes and clears obsolete drafts without moving focus', () => {
  const { photo, input, draft, paste, apply, controller } = draftEditor()
  photo.setSizeMode({ unit: 'bytes', strictMax: false })
  edit(photo.minKB, '20481')
  edit(photo.maxKB, '50123')
  paste('Photo: maximum 50 KB.')
  apply()
  expect(draft.el.textContent).toContain('cannot be kept in whole KB')
  expect(photo.minKB.value).toBe('20481')
  photo.minKB.focus()
  edit(photo.minKB, '20480')
  expect(draft.el.querySelector('.packet-slot')).toBeNull()
  expect(() => draft.check()).toThrow(/Preview/)
  draft.reset()
  expect(document.activeElement).toBe(photo.minKB)
  expect(input.value).toBe('')
  expect(draft.check()).toBeUndefined()
  controller.abort()
})
