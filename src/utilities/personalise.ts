import { h } from '../dom'
import { userMessage, ValidationError } from '../lib/errors'
import { isPdf } from '../lib/file-kind'
import { MiB } from '../lib/file-limits'
import { radioField } from '../ui/fields'
import { read } from './files-data'
import { button, fieldEditor, previewStage } from './personalise-editor'
import { batchProblem, type Check, checkLine, fieldProblem, included, type List, pageProblem, parseList, printAdvice } from './personalise-model'
import { loadTemplate, measurements, preview, type Template } from './personalise-render'
import { exportRows } from './personalise-run'
import { hint, num, row, type Size } from './pixels'
import type { Setup } from './types'
import './personalise.css'

const chooseList = 'Select a CSV with headers.'
const checking = 'Checking rows…'
const loading = 'Preparing template…'
const setup: Setup = editor => {
  const { signal, options, changed } = editor
  const dpi = radioField('PDF background resolution', [['150', '150 dpi'], ['300', '300 dpi']], '150')
  const width = num('Image print width (mm)', 210, 20, 450, 0.1)
  const templateStatus = h('p', { role: 'status' })
  const csv = h('input', { type: 'file', class: 'sr-only', accept: '.csv,.tsv,text/csv,text/tab-separated-values' })
  const remove = button('Remove list')
  const csvStatus = h('p', { role: 'status' })
  const controls = fieldEditor(mapping => {
    if (mapping) corrections()
    review()
  }, () => stage.position(page, controls.current()))
  const stage = previewStage((x, y) => controls.move(x, y))
  const back = button('Previous row'), next = button('Next row'), problem = button('Next flagged row')
  const number = num('Preview row', 1, 1, 1)
  const count = h('span', { 'aria-live': 'polite' })
  const skip = h('input', { type: 'checkbox' })
  const cells = h('div', { class: 'personalise-cells' })
  const issues = h('div', { class: 'personalise-issues', 'aria-live': 'polite' })
  const nav = h('div', { class: 'personalise-stack' },
    h('div', { class: 'personalise-bar' }, number.el, count, back, next),
    h('div', { class: 'personalise-bar' }, h('label', { class: 'choice' }, skip, 'Skip this row'), problem), issues)
  const format = radioField('PDF output', [['individual', 'Individual PDFs'], ['combined', 'Combined PDF']], 'individual')
  const named = h('input', { type: 'checkbox', checked: true })
  const naming = h('div', {}, h('label', { class: 'choice' }, named, 'Include the first field in file names'),
    hint('File names start with the data row number. With multiple PDFs, choose Download all (.zip) in the results.'))
  const first = num('First row', 1, 1, 1), last = num('Last row', 1, 1, 1)
  const sample = button('Just this row'), all = button('All rows')
  const summary = h('p', { role: 'status', class: 'personalise-summary' })
  const batch = () => ({ first: first.get(), last: last.get(), named: named.checked, combined: format.get() === 'combined' })
  const output = h('div', { class: 'personalise-stack' }, format.el, naming, row(first, last),
    h('div', { class: 'personalise-bar' }, sample, all), summary, hint(printAdvice))
  const view = h('div', { class: 'personalise-stack' }, h('h2', { 'data-i18n': true }, 'Row preview'), nav, stage.el, cells)
  const work = h('div', { class: 'personalise-work', hidden: true }, controls.el, view)
  const root = h('div', { class: 'personalise personalise-stack' },
    hint('Select one unprotected, single-page PDF or a browser-readable image above. Use a blank design: the visible background appears on every page.'),
    hint('Template: 16 MiB, 16.7 megapixels, 20–450 mm per side. Backgrounds become JPEG images on white; text uses device fonts and is not selectable.'),
    dpi.el, width.el, templateStatus,
    h('div', { class: 'personalise-bar' }, h('label', { class: 'personalise-picker' }, csv, 'Select CSV'), remove),
    hint('UTF-8 CSV: 1 MiB, 24 columns, 100 data rows. Use unique headers. Map 1–6 single-line fields of 256 characters each. Limit: 32 MiB of PDFs per run.'),
    csvStatus, work, output)
  options.append(root)
  dpi.el.hidden = width.el.hidden = width.input.disabled = output.hidden = remove.hidden = true

  let file: File | undefined, template: Template | undefined
  let loadingTemplate: AbortController | undefined, reading: AbortController | undefined
  let list: List | undefined, measure: ReturnType<typeof measurements> | undefined
  let page: Size, at = 0, checks: Check[][] = [], flagged: number[] = []
  let timer: ReturnType<typeof setTimeout> | undefined
  let invalid: string | undefined

  function corrections() {
    cells.replaceChildren()
    if (!list || !template) return
    const row = list.rows[at]!
    const columns = new Set(controls.fields().map(f => f.column))
    for (const column of columns) {
      const input = h('textarea', { rows: 1, maxlength: 8192, spellcheck: 'false', autocapitalize: 'off',
        autocomplete: 'off', translate: 'no', dir: 'auto' })
      input.value = row.values[column]!
      input.addEventListener('input', () => { row.values[column] = input.value; review() })
      cells.append(h('label', { class: 'field' }, h('bdi', { translate: 'no' }, list.headers[column]), input))
    }
    skip.checked = row.skip
    back.disabled = at === 0
    next.disabled = at + 1 === list.rows.length
    number.input.value = String(at + 1)
    count.textContent = `${at + 1} / ${list.rows.length}`
  }

  function summarise() {
    naming.hidden = batch().combined
    flagged = []
    if (!list || invalid) {
      summary.textContent = invalid === checking ? checking : ''
    } else {
      let selected = 0
      const range = batch()
      list.rows.forEach((row, i) => {
        if (!included(range, row, i + 1)) return
        selected++
        if (checks[i]!.some(check => check.issue)) flagged.push(i)
      })
      summary.textContent = `${selected} selected · ${list.rows.length - selected} skipped · ${flagged.length} flagged` +
        (flagged.length ? ` · Rows: ${flagged.map(i => i + 1).join(', ')}` : '')
    }
    problem.disabled = !flagged.length
  }

  function showRow() {
    const row = checks[at] ?? []
    preview(stage.canvas, template!.thumb, page, row)
    stage.position(page, list && row.length ? controls.current() : undefined)
    issues.replaceChildren()
    row.forEach((check, i) => {
      if (check.issue) issues.append(h('p', {}, `#${i + 1} · `, h('span', { 'data-i18n': true }, check.issue)))
    })
  }

  // Draw the current row immediately. Slice the remaining preflight into
  // small turns so a long list cannot lock out another edit or Clear.
  function review() {
    clearTimeout(timer)
    checks = []
    invalid = undefined
    work.hidden = !template
    output.hidden = controls.el.hidden = nav.hidden = cells.hidden = !list || !template
    if (!template) { changed(); return }
    const current = list
    const fields = controls.fields()
    invalid = !width.input.disabled && !width.input.validity.valid ? 'Check the image print width.' : pageProblem(page)
    if (!invalid && current) invalid = controls.el.querySelector('input:invalid') ? 'Check the field settings.' : fieldProblem(fields, page)
    if (invalid || !current) {
      issues.replaceChildren()
      stage.el.hidden = !!invalid
      if (!invalid) {
        try { showRow() } catch (err) { invalid = userMessage(err) }
      }
      summarise(); changed()
      return
    }
    stage.el.hidden = false
    invalid = checking
    const check = (i: number) => {
      measure ??= measurements()
      return fields.map(f => checkLine(f, current.rows[i]!.values[f.column]!, page, measure!))
    }
    let i = 0
    function scan() {
      try {
        const until = performance.now() + 10
        if (!checks[at]) { checks[at] = check(at); showRow() }
        while (i < current!.rows.length) {
          checks[i] ??= check(i)
          i++
          if (performance.now() > until && i < current!.rows.length) {
            timer = setTimeout(scan, 0)
            break
          }
        }
        if (i === current!.rows.length) invalid = undefined
      } catch (err) { invalid = userMessage(err); stage.el.hidden = true }
      summarise(); changed()
    }
    scan()
  }

  function navigate(index: number) {
    if (!list || index < 0 || index >= list.rows.length || at === index) return
    at = index
    corrections()
    if (invalid) { review(); return }
    try { showRow() }
    catch (err) { invalid = userMessage(err); stage.el.hidden = true; changed() }
  }
  back.addEventListener('click', () => navigate(at - 1))
  next.addEventListener('click', () => navigate(at + 1))
  number.input.addEventListener('input', e => {
    e.stopPropagation()
    if (number.input.validity.valid) navigate(number.get() - 1)
  })
  number.input.addEventListener('change', () => { number.input.value = String(at + 1) })
  problem.addEventListener('click', () => navigate(flagged.find(i => i > at) ?? flagged[0]!))
  skip.addEventListener('input', () => { list!.rows[at]!.skip = skip.checked; summarise() })
  function range(start: number, end: number) {
    first.input.value = String(start)
    last.input.value = String(end)
    summarise(); changed()
  }
  sample.addEventListener('click', () => range(at + 1, at + 1))
  all.addEventListener('click', () => range(1, list!.rows.length))
  output.addEventListener('input', summarise)

  function clearList() {
    reading?.abort(); reading = undefined
    list = undefined; at = 0
    measure?.clear(); measure = undefined
    csv.value = ''; csvStatus.replaceChildren(); remove.hidden = true
    cells.replaceChildren(); controls.clear()
    review()
  }
  remove.addEventListener('click', () => { clearList(); csv.focus() })
  csv.addEventListener('change', async () => {
    const source = csv.files?.[0]
    if (!source) return
    clearList()
    const active = reading = new AbortController()
    csvStatus.textContent = 'Reading list…'
    remove.hidden = false
    changed()
    try {
      if (source.size > MiB) throw new ValidationError('Select a CSV of 1 MiB or less.')
      const bytes = await read(source, active.signal)
      active.signal.throwIfAborted()
      let value: string
      try { value = new TextDecoder('utf-8', { fatal: true }).decode(bytes) }
      catch { throw new ValidationError('Save the list as a UTF-8 CSV and try again.') }
      list = parseList(value)
      const n = list.rows.length
      csvStatus.replaceChildren(h('bdi', { translate: 'no' }, source.name), ` · ${n} data rows · ${list.headers.length} columns`)
      for (const field of [number, first, last]) field.input.max = String(n)
      first.input.value = '1'; last.input.value = String(n)
      if (template) controls.reset(page, list.headers)
      corrections()
    } catch (err) {
      if (active.signal.aborted) return
      csvStatus.textContent = userMessage(err)
    } finally {
      if (reading === active) { reading = undefined; review() }
    }
  })

  function sizeLabel() {
    const ppi = Math.round(template!.pixels.width * 25.4 / page.width)
    templateStatus.textContent = `${page.width.toFixed(2)} × ${page.height.toFixed(2)} mm · ${ppi} ppi` +
      (ppi < 120 ? ' · This image may look soft when printed.' : '')
  }
  width.input.addEventListener('input', () => {
    if (!template) return
    if (width.input.validity.valid) {
      const next = { width: width.get(), height: width.get() * template.pixels.height / template.pixels.width }
      if (list && !pageProblem(next)) controls.resize(next)
      page = next
      sizeLabel()
    }
    review()
  })
  function releaseTemplate() {
    clearTimeout(timer)
    if (template) template.thumb.width = 0
    template = undefined; checks = []
    stage.clear()
    templateStatus.textContent = ''
    work.hidden = output.hidden = true
  }
  // At most one native decode in flight, even when the next selection arrives
  // before a browser's uncancellable createImageBitmap() has returned.
  async function load() {
    if (!file || signal.aborted || loadingTemplate) return
    const active = loadingTemplate = new AbortController()
    templateStatus.textContent = loading
    try {
      const bg = await loadTemplate(file, Number(dpi.get()), active.signal)
      if (active.signal.aborted) { bg.thumb.width = 0; return }
      template = bg; page = bg.page
      if (!isPdf(file)) {
        width.el.hidden = width.input.disabled = false
        width.input.value = String(page.width)
      }
      sizeLabel()
      if (list && !controls.fields().length) controls.reset(page, list.headers)
      corrections()
    } catch (err) {
      if (!active.signal.aborted) templateStatus.textContent = userMessage(err)
    } finally {
      loadingTemplate = undefined
      if (active.signal.aborted) void load()
      else review()
    }
  }
  function replace() {
    releaseTemplate()
    loadingTemplate?.abort()
    dpi.el.hidden = !file || !isPdf(file)
    width.el.hidden = width.input.disabled = true
    void load()
    changed()
  }
  dpi.el.addEventListener('input', replace)
  signal.addEventListener('abort', () => {
    file = undefined; loadingTemplate?.abort(); reading?.abort(); reading = undefined
    releaseTemplate()
    list = undefined; measure?.clear(); measure = undefined
    csv.value = ''; csvStatus.replaceChildren(); cells.replaceChildren(); controls.clear(); root.replaceChildren()
  }, { once: true })
  function validate() {
    if (!template) return loadingTemplate ? loading : 'Select a readable template.'
    if (invalid) return invalid
    if (!list) return reading ? 'Reading list…' : chooseList
    return batchProblem(list.rows, checks, batch(), template.jpeg.size)
  }
  return {
    selection(files) {
      if (file === files[0]) return
      file = files[0]
      controls.clear()
      replace()
    },
    validate,
    async run(ctx) {
      const message = validate()
      if (message || !template || !list || !file || file !== ctx.files[0])
        throw new ValidationError(message ?? 'Select a readable template.')
      return exportRows(ctx, template.jpeg, page, list.rows, checks, batch())
    },
  }
}
export default setup
