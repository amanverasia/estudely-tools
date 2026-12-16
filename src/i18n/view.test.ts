// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it } from 'vitest'
import { h } from '../dom'
import { ocrLanguageField } from '../ui/ocr-language'
import { localizeView } from './view'
import { translate, type Language } from './translate'

let app: HTMLElement
let view: ReturnType<typeof localizeView>
beforeEach(() => {
  app = h('main')
  document.body.append(app)
  document.title = 'Merge PDFs — Estudely Tools'
  view = localizeView(app)
})
afterEach(() => {
  view.dispose()
  document.body.replaceChildren()
  document.documentElement.lang = 'en'
  history.replaceState(null, '', '/')
})
function change(lang: Language) {
  document.documentElement.lang = lang
  view.refresh()
}

it('localizes the kit requirement, replacement controls and live prefix but never the replacement name', async () => {
  const required = h('input', { type: 'checkbox', checked: true })
  const label = h('label', { class: 'choice' }, required, 'Require a certificate PDF')
  const status = h('p', { 'aria-live': 'polite' })
  const replace = h('label', { class: 'field' }, 'Replacement photo', h('input', { type: 'file' }))
  const restore = h('button', {}, 'Use original selection')
  app.append(h('form', {}, label, h('div', { class: 'packet-actions' }, replace, status, restore)))
  change('hi')
  expect(label.textContent).toBe('प्रमाणपत्र की PDF ज़रूरी है')
  expect(replace.textContent).toBe('नई फ़ोटो')
  const name = h('bdi', {}, 'Page 123')
  status.append('Using instead: ', name)
  await Promise.resolve()
  expect(status.textContent).toBe('इसके बदले इस्तेमाल हो रहा है: Page 123')
  change('gu')
  expect(label.textContent).toBe('પ્રમાણપત્રની PDF જરૂરી છે')
  expect(status.textContent).toBe('તેના બદલે વપરાય છે: Page 123')
  expect(restore.textContent).toBe('મૂળ પસંદગી વાપરો')
  expect(required.checked).toBe(true)
  change('en')
  expect(status.textContent).toBe('Using instead: Page 123')
  expect(status.lastChild).toBe(name)
})

it('keeps active controls, OCR selection, presets and async updates across switches', async () => {
  const language = ocrLanguageField()
  language.set('guj')
  const input = h('input', { value: 'Run', 'aria-label': 'Input text' })
  const status = h('p', { role: 'status' }, 'Preparing preview…')
  const preset = h('button', { type: 'button', 'aria-pressed': 'true' }, 'Study notes')
  app.append(h('form', {}, language.el, input, status, h('div', { class: 'workflow-actions' }, preset)))
  input.focus()
  input.setSelectionRange(1, 2)
  change('hi')
  expect(preset.textContent).toBe('पढ़ाई के नोट्स')
  expect(preset.getAttribute('aria-pressed')).toBe('true')
  expect(language.el.querySelector('legend')?.textContent).toBe('OCR की भाषा')
  expect(language.get()).toBe('guj')
  expect(document.title).toBe('PDF जोड़ें — Estudely Tools')
  status.textContent = 'Page 2 of 13'
  await Promise.resolve()
  expect(status.textContent).toBe('१३ में से पन्ना २')
  change('gu')
  expect(status.textContent).toBe('૧૩માંથી પાનું ૨')
  expect(document.activeElement).toBe(input)
  expect([input.value, input.selectionStart, input.selectionEnd]).toEqual(['Run', 1, 2])
  expect(language.get()).toBe('guj')
  change('en')
  expect(preset.textContent).toBe('Study notes')
  expect(status.textContent).toBe('Page 2 of 13')
  expect(document.title).toBe('Merge PDFs — Estudely Tools')
})

it('skips names, form data, metadata, excerpts and preview text even when identical to UI copy', () => {
  history.replaceState(null, '', '#Fill-Forms/?x')
  const remove = h('button', { 'data-act': 'remove', 'aria-label': 'Remove Page 123' }, 'Remove')
  const name = h('span', { class: 'name', title: 'Run' }, 'Run')
  const role = h('article', { 'aria-label': 'Run' }, h('bdi', {}, 'Run'))
  const data = [
    h('div', { class: 'options' }, h('fieldset', { class: 'field' }, h('legend', {}, 'Run'))),
    h('div', { class: 'prose' }, h('article', {}, h('h2', {}, 'Run'))),
    h('section', { translate: 'no' }, h('button', {}, 'Run')),
    h('details', { class: 'ocr-words' }, h('p', { lang: 'en' }, 'Run')),
    h('div', { class: 'sheet-copies' }, h('span', { class: 'hint' }, 'Run')),
    h('div', { class: 'pdf-excerpt' }, 'Run'), h('a', { download: 'Run' }, 'Run'),
    h('pre', {}, 'Run'), h('td', {}, 'Run'), role,
  ]
  app.append(h('form', {}, ...data), h('div', { class: 'files' }, name, remove))
  change('hi')
  expect(remove.getAttribute('aria-label')).toBe('Page 123 हटाएँ')
  expect(name.title).toBe('Run')
  expect(role.getAttribute('aria-label')).toBe('Run')
  for (const node of [name, ...data]) expect(node.textContent).toBe('Run')
  change('en')
  expect(remove.getAttribute('aria-label')).toBe('Remove Page 123')
})

it('covers a separately mounted review dialog and restores reattached and retried buttons', async () => {
  const history = h('button', { title: 'Clear recent tools in this tab' }, 'Clear history')
  const zip = h('button', { 'aria-live': 'polite' }, 'Download all (.zip)')
  app.append(history, h('div', { class: 'result-batch' }, zip))
  change('gu')
  const review = h('textarea', { 'aria-label': 'Recognised text, page 12' })
  review.value = 'Page 12'
  document.body.append(h('dialog', { class: 'ocr-review' }, review))
  const caption = zip.textContent
  zip.textContent = 'Preparing zip…'
  await Promise.resolve()
  expect(review.getAttribute('aria-label')).toBe('ઓળખેલું લખાણ, પાનું ૧૨')
  expect(review.value).toBe('Page 12')
  expect(caption).toBe(translate('Download all (.zip)', 'gu'))
  history.remove()
  change('en')
  zip.textContent = caption
  app.append(history)
  await Promise.resolve()
  expect(history.textContent).toBe('Clear history')
  expect(history.title).toBe('Clear recent tools in this tab')
  expect(zip.textContent).toBe('Download all (.zip)')
  expect(review.getAttribute('aria-label')).toBe('Recognised text, page 12')
})
