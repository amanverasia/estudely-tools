// @vitest-environment jsdom
import { expect, it } from 'vitest'
import type { InputFile } from '../job/task'
import { orderProblem } from '../job/pipeline'
import workflows from '../tools/defs/workflows'

const file: InputFile = { id: 'one', name: 'one.pdf', type: 'application/pdf', bytes: new Uint8Array(), size: 0, pageCount: 4 }
const marker = 'ESDY-LEAK-7f3a9c'

function setup() {
  const ac = new AbortController()
  const form = workflows.form({ files: [file], signal: ac.signal })
  const { el } = form
  document.body.append(el)
  const button = (name: string) => [...el.querySelectorAll('button')].find(b =>
    (b.getAttribute('aria-label') ?? b.textContent?.replace(/^\+ /, '')) === name)!
  return { ...form, ac, button }
}

it('keeps focus in the builder and prevents orders that invalidate OCR, bookmarks or encryption', () => {
  const { el, button } = setup()
  button('Study notes').click()
  button('Deskew scans').click()
  button('Resize pages').click()
  button('Add password').click()
  button('Watermark').click()
  const order = () => [...el.querySelectorAll('li')].map(row => row.dataset.step)
  expect(order()).toEqual(['deskew', 'ocr', 'resize', 'bookmarks', 'numbers', 'watermark', 'protect'])
  expect(document.activeElement).toBe(button('Done editing Watermark'))
  expect(button('Move Add password up').disabled).toBe(true)
  expect(button('Move Make searchable (OCR) up').disabled).toBe(true)
  expect(button('Move Add bookmarks up').disabled).toBe(true)
  expect(button('Move Watermark down').disabled).toBe(true)
  button('Move Watermark up').click()
  expect(order().slice(-3)).toEqual(['watermark', 'numbers', 'protect'])
  expect(document.activeElement).toBe(button('Move Watermark up'))
  button('Remove Watermark').click()
  expect(document.activeElement).toBe(button('Edit Page numbers'))
  expect(orderProblem(['deskew', 'ocr', 'resize', 'bookmarks', 'protect'])).toBeUndefined()
  expect(orderProblem(['bookmarks', 'deskew'])).toMatch(/after/)
  expect(orderProblem(['watermark', 'ocr'])).toMatch(/before/)
  expect(orderProblem(['compress', 'compress'])).toMatch(/once/)
  expect(el.querySelector('select, [style]')).toBeNull()
})

it('validates a custom outline before Run and reopens its settings on an invalid edit', () => {
  const { button, el, read, updateFiles } = setup()
  button('Start empty').click()
  button('Add bookmarks').click()
  el.querySelector<HTMLInputElement>('#workflow-bookmarks input[value="custom"]')!.click()
  const list = el.querySelector('textarea')!
  button('Done editing Add bookmarks').click()
  for (const value of ['', `1 Intro\n>> 2 ${marker}`, `5 ${marker}`, '> 1 Child', '1']) {
    list.value = value
    expect(() => read()).toThrow(/bookmark/i)
    expect(() => read()).not.toThrow(marker)
  }
  expect(button('Done editing Add bookmarks').getAttribute('aria-expanded')).toBe('true')
  list.value = '1 Introduction\n> 2 Discussion\n\n4 Conclusion'
  expect(read().steps[0]!.options).toEqual([
    { title: 'Introduction', level: 0, page: 1 },
    { title: 'Discussion', level: 1, page: 2 },
    { title: 'Conclusion', level: 0, page: 4 },
  ])
  updateFiles!([{ ...file, pageCount: 2 }])
  expect(() => read()).toThrow(/1 to 2/)
})

it('clears even revealed password fields on step removal, preset or file changes, and form teardown', () => {
  const { button, el, updateFiles, ac } = setup()
  const enter = () => {
    if (!button('Add password').disabled) button('Add password').click()
    const input = el.querySelector<HTMLInputElement>('#workflow-protect input[type=password]')!
    input.value = marker
    button('Show').click()
    expect(input.type).toBe('text')
    expect(el.outerHTML).not.toContain(marker)
    return input
  }
  let input = enter()
  button('Remove Add password').click()
  expect(input.value).toBe('')
  input = enter()
  button('Applications').click()
  expect(input.value).toBe('')
  input = enter()
  updateFiles!([file, file])
  expect(input.value).toBe('')
  input = enter()
  ac.abort()
  expect(input.value).toBe('')
})
