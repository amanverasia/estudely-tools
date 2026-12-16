// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest'
import { clearPending, offerSelection, setPending, takeIntake } from '../lib/handoff'
import { mountShell } from '../shell'
import submission from '../tools/defs/submission'
import { searchTask } from '../tools/search'
import { sizeFields } from '../utilities/portal-fields'
import { homeView } from '../views/home'
import { applySizeRequest, sizeControls } from './size-request'
import { taskResults } from './task-search'

function query(input: HTMLInputElement, value: string) {
  input.value = value
  input.dispatchEvent(new Event('input', { bubbles: true }))
}

const photo = () => new File(['synthetic'], 'test.jpg', { type: 'image/jpeg' })
const pdf = () => new File(['%PDF'], 'test.pdf', { type: 'application/pdf' })
const releases: (() => void)[] = []
afterEach(() => {
  for (const release of releases.splice(0)) release()
  clearPending()
})

// The router isn't mounted in these tests. Stop jsdom navigating after all
// the local link and page handlers have run.
function click(link: HTMLAnchorElement, init?: MouseEventInit) {
  const detached = !link.isConnected
  if (detached) document.body.append(link)
  window.addEventListener('click', e => e.preventDefault(), { once: true })
  link.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, ...init }))
  if (detached) link.remove()
}

describe('search choice and handoff', () => {
  it('carries the latest Home selection once, and only on explicit same-tab activation', () => {
    const app = document.createElement('div')
    document.body.append(app)
    const shell = mountShell(app)
    const dispose = homeView(shell.main)
    releases.push(dispose)
    shell.placeLauncher()
    const picker = app.querySelector<HTMLInputElement>('.drop input')!
    const choose = (files: File[]) => {
      Object.defineProperty(picker, 'files', { value: files, configurable: true })
      picker.dispatchEvent(new Event('change'))
    }
    choose([photo()])
    const finder = app.querySelector<HTMLInputElement>('.finder input')!
    query(finder, 'compress photo to 35 KB')
    const action = app.querySelector<HTMLAnchorElement>('.size-offer a')!
    expect(action.getAttribute('href')).toBe('#/target-size')
    expect(action.textContent).toBe('Use these settings')
    expect(document.getElementById(action.getAttribute('aria-describedby')!)?.textContent)
      .toMatch(/Target image size.*At most 35 KB.*No minimum/)
    expect(takeIntake('target-size').sizeRequest).toBeUndefined()
    click(action, { ctrlKey: true })
    expect(takeIntake('target-size').files).toEqual([])
    click(app.querySelector<HTMLAnchorElement>('.tool-items a')!)
    const ordinary = takeIntake('target-size')
    expect(ordinary.files).toHaveLength(1)
    expect(ordinary.sizeRequest).toBeUndefined()
    const latest = [photo(), photo()]
    choose(latest)
    finder.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown' }))
    expect(document.activeElement).toBe(action)
    click(action)
    releases.pop()!()
    const intake = takeIntake('target-size')
    expect(intake.files[0]).toBe(latest[0])
    expect(intake.files[1]).toBe(latest[1])
    expect(intake.sizeRequest).toEqual({ maxKB: 35, strictMax: false })
    expect(takeIntake('target-size').sizeRequest).toBeUndefined()
  })

  it('consumes reviewed limits even with no matching file, and cannot leak them to later routes', () => {
    const file = pdf()
    releases.push(offerSelection(() => [file]))
    const offered = () => taskResults('signature 8–16 KB', 'palette').proposal!.querySelector('a')!
    click(offered())
    expect(takeIntake('signature')).toMatchObject({ files: [], sizeRequest: { minKB: 8, maxKB: 16 } })
    click(offered())
    expect(takeIntake('target-size')).toEqual({ files: [] })
    expect(takeIntake('signature').sizeRequest).toBeUndefined()
    click(offered())
    setPending([file])
    expect(takeIntake('submission').sizeRequest).toBeUndefined()
    click(offered())
    clearPending()
    expect(takeIntake('signature').sizeRequest).toBeUndefined()
  })

  it('retains mixed PDF order and ignores an action prevented by the leave dialog', () => {
    const image = photo(), doc = pdf()
    releases.push(offerSelection(() => [image, new File(['text'], 'test.txt'), doc]))
    const link = taskResults('PDF under 500 KB', 'palette').proposal!.querySelector('a')!
    link.addEventListener('click', e => e.preventDefault(), { capture: true, once: true })
    click(link)
    expect(takeIntake('submission').sizeRequest).toBeUndefined()
    click(link)
    const intake = takeIntake('submission')
    expect(intake.files).toEqual([image, doc])
    expect(intake.sizeRequest).toEqual({ maxKB: 500, strictMax: true })
  })

  it('passes only compatible originals and does not guess which image is a signature', () => {
    const first = photo(), last = photo()
    const files = [pdf(), first]
    releases.push(offerSelection(() => files))
    const request = (text: string) => click(taskResults(text, 'palette').proposal!.querySelector('a')!)
    request('signature 10–20 KB')
    expect(takeIntake('signature').files[0]).toBe(first)
    files.push(last)
    request('signature 10–20 KB')
    expect(takeIntake('signature')).toMatchObject({ files: [], sizeRequest: { minKB: 10, maxKB: 20 } })
    request('photo 50 KB')
    const images = takeIntake('target-size').files
    expect(images).toHaveLength(2)
    expect(images[0]).toBe(first)
    expect(images[1]).toBe(last)
  })
})

describe('editable size controls', () => {
  it('sets portal unit, validity and first effective limit together, then allows editing and resetting', () => {
    const main = document.createElement('main')
    document.body.append(main)
    const fields = sizeFields({ minKB: 20, maxKB: 50 }, 'picture')
    const controls = sizeControls(fields.minKB, fields.maxKB, { maxKB: 12, strictMax: true }, fields)
    main.append(fields.el, controls.el)
    expect(fields.read()).toEqual({ minKB: 0, maxKB: 12, strictMax: true, unit: 'binary' })
    expect(fields.el.textContent).toContain('12287')
    const invalidate = vi.fn()
    main.addEventListener('input', invalidate)
    fields.maxKB.value = '71'
    fields.setSizeMode({ unit: 'decimal', strictMax: false })
    main.setAttribute('inert', '')
    expect(applySizeRequest({ maxKB: 15, strictMax: true })).toBe(false)
    expect(fields.maxKB.value).toBe('71')
    main.removeAttribute('inert')
    expect(applySizeRequest({ minKB: 10, maxKB: 18, strictMax: false })).toBe(true)
    expect(fields.read()).toEqual({ minKB: 10, maxKB: 18, strictMax: false, unit: 'binary' })
    expect(document.activeElement).toBe(fields.maxKB)
    expect(invalidate).toHaveBeenCalledTimes(1)
    controls.el.querySelector('button')!.click()
    expect(fields.read()).toEqual({ minKB: 20, maxKB: 50, strictMax: false, unit: 'binary' })
    expect(invalidate).toHaveBeenCalledTimes(2)
  })

  it('checks Submission at the last allowed byte, keeps custom edits and resets only size settings', () => {
    const main = document.createElement('main')
    document.body.append(main)
    const form = submission.form({ files: [], signal: new AbortController().signal,
      sizeRequest: searchTask('PDF under 500 KB').offer!.settings })
    main.append(form.el)
    const ceiling = () => {
      const step = form.read().steps.at(-1)!
      return step.kind === 'compress' ? step.options.target : undefined
    }
    expect(ceiling()).toBe(511999)
    const check = form.el.querySelector<HTMLInputElement>('.size-controls input')!
    check.click()
    expect(ceiling()).toBe(512000)
    applySizeRequest({ maxKB: 317, strictMax: true })
    const custom = form.el.querySelector<HTMLInputElement>('input[type=number]')!
    expect(custom.value).toBe('317')
    custom.value = '300'
    const fit = Array.from(form.el.querySelectorAll('label')).find(l => l.textContent === 'Fit all pages to A4')!
    fit.click()
    form.updateFiles!([{ id: '1', name: 'test.pdf', bytes: new Uint8Array(1), type: 'application/pdf', size: 1, pageCount: 2 }])
    expect(ceiling()).toBe(300 * 1024 - 1)
    form.el.querySelector<HTMLButtonElement>('.size-controls button')!.click()
    expect(ceiling()).toBe(512000)
    expect(check.checked).toBe(false)
    expect(form.read().steps[0]?.kind).toBe('resize')
  })
})
