import { h } from '../dom'
import { translate } from '../i18n/translate'
import { userMessage, ValidationError } from '../lib/errors'
import { isImage, isPdf } from '../lib/file-kind'
import { displayName } from '../lib/names'
import type { OutSpec } from '../tools/types'
import { numberField, radioField, textField } from '../ui/fields'
import { packetPresets } from './application-presets'
import { checklist, type Entry } from './packet-checklist'
import { correct, type Fix, type FixChoices, fixActions } from './packet-fix'
import { assess, bytes, formats, measure, type Measurement, type Rule } from './packet-rules'
import { hint, row } from './pixels'
import { sizeFields } from './portal-fields'
import { type Run, type Setup, textOutput } from './types'

const examples: Rule[] = [
  { role: 'Photograph', required: true, formats: ['JPEG'], width: 413, height: 531, minKB: 20, maxKB: 50 },
  { role: 'Signature', required: true, formats: ['JPEG'], width: 300, height: 100, minKB: 10, maxKB: 20 },
  { role: 'Certificates', required: false, formats: ['PDF'], maxKB: 500 },
]
const maxSlots = 30

function optional(label: string, value?: number, min = 1, max = 100000, step = 1) {
  const field = numberField(label, { value: value ?? min, min, max, step })
  if (value === undefined) field.input.value = ''
  return { ...field, read: () => field.input.disabled || !field.input.value ? undefined : field.get() }
}

function roleFields(initial: Rule) {
  const name = textField('Document role', { value: initial.role })
  name.input.required = true
  name.input.maxLength = 80
  const required = h('input', { type: 'checkbox', checked: initial.required })
  const options = formats.map(format => {
    const input = h('input', { type: 'checkbox', checked: initial.formats.includes(format) })
    return { input, format, el: h('label', { class: 'choice' }, input, format) }
  })
  const choices = () => options.filter(o => o.input.checked).map(o => o.format)
  const width = optional('Image width (px)', initial.width), height = optional('Image height (px)', initial.height)
  const paperW = optional('Page width (mm)', initial.pageWidth, 0.1, 5080, 0.1)
  const paperH = optional('Page height (mm)', initial.pageHeight, 0.1, 5080, 0.1)
  const minPages = optional('Minimum pages', initial.minPages), maxPages = optional('Maximum pages', initial.maxPages)
  const size = sizeFields(initial, 'packet')
  const pixels = h('fieldset', { class: 'field' }, h('legend', {}, 'Images'), row(width, height))
  const pdf = h('fieldset', { class: 'field' }, h('legend', {}, 'PDF'), row(paperW, paperH), row(minPages, maxPages))
  const summary = h('summary')
  const rules = h('details', {}, summary, h('div', { class: 'packet-list' },
    h('fieldset', { class: 'field' }, h('legend', {}, 'Allowed formats'), h('div', { class: 'choices' }, ...options.map(o => o.el))),
    pixels, pdf, size.el))
  function update() {
    const allowed = choices()
    pixels.hidden = pixels.disabled = !allowed.some(f => f !== 'PDF')
    pdf.hidden = pdf.disabled = !allowed.includes('PDF')
    options[0]!.input.setCustomValidity(allowed.length ? '' : translate('Choose at least one allowed format.'))
    name.input.setCustomValidity(name.get().trim() ? '' : translate('Enter a document role.'))
    maxPages.input.setCustomValidity(minPages.input.value && maxPages.input.value && minPages.get() > maxPages.get() ?
      translate('Maximum pages must be at least the minimum.') : '')
    const pair = (a: typeof width, b: typeof height, unit: string) =>
      a.input.value || b.input.value ? `${a.input.value || 'any'} × ${b.input.value || 'any'} ${unit}` : ''
    const pages = minPages.input.value || maxPages.input.value ? `${minPages.input.value || '0'}–${maxPages.input.value || '∞'} pages` : ''
    const details = [allowed.join(' / '), !pixels.hidden && pair(width, height, 'px'), !pdf.hidden && pair(paperW, paperH, 'mm'),
      !pdf.hidden && pages, size.summary()].filter(Boolean)
    summary.replaceChildren('Edit rules · ', h('span', {}, details.join(' · ') || 'Choose a format'))
  }
  // The visitor can change interface language between an edit and submission.
  name.input.addEventListener('invalid', update)
  rules.addEventListener('invalid', () => { update(); rules.open = true }, true)
  function read(): Rule {
    const allowed = choices()
    if (!allowed.length || !name.get().trim()) throw new ValidationError('Give each document a role and at least one allowed format.')
    return {
      role: displayName(name.get().trim()), required: required.checked, formats: allowed,
      ...(!pixels.disabled ? { width: width.read(), height: height.read() } : {}),
      ...(!pdf.disabled ? { pageWidth: paperW.read(), pageHeight: paperH.read(), minPages: minPages.read(), maxPages: maxPages.read() } : {}),
      ...size.read(),
    }
  }
  return { name, required, rules, summary, read, update, choices }
}

interface Slot {
  id: number
  el: HTMLFieldSetElement
  fields: ReturnType<typeof roleFields>
  choices: FixChoices
  file?: File
  copy?: { file: File; notes: string[]; original?: File }
  assign(file?: File): void
  showAssignment(rebuild: boolean): void
  choose(): void
  position(i: number): void
}

const setup: Setup = editor => {
  const slots: Slot[] = []
  const list = h('div', { class: 'packet-list' })
  const status = h('p', { 'aria-live': 'polite' })
  const add = h('button', { type: 'button' }, 'Add document role')
  const order = h('button', { type: 'button' }, 'Assign in file order')
  const measurements = new WeakMap<File, Measurement>()
  let nextId = 0
  let files: File[] = []
  let manual = false
  let request: { slot: Slot; fix: Fix } | undefined

  function extras() { return files.filter(f => !slots.some(s => s.file === f)) }
  function refresh(rebuild = false) {
    for (const [i, slot] of slots.entries()) {
      slot.position(i)
      slot.showAssignment(rebuild)
    }
    order.disabled = !files.length
    add.disabled = slots.length >= maxSlots
    const remaining = extras()
    status.textContent = files.length ? `${files.length - remaining.length} of ${files.length} files assigned. ` +
      (remaining.length ? `Extra: ${remaining.map(f => displayName(f.name)).join(', ')}. ` : '') +
      (manual ? 'Assignments stay with their roles when files move.' : 'Check the suggested assignments.') : ''
  }
  function create(initial: Rule) {
    const fields = roleFields(initial)
    const { name, required, rules, update } = fields
    const legend = h('legend')
    const summary = h('summary')
    const assignment = h('details', { class: 'packet-file' }, summary)
    const restore = h('button', { type: 'button' }, 'Use original instead')
    const copy = h('div', { class: 'packet-buttons', hidden: true })
    const up = h('button', { type: 'button' }, 'Move role up')
    const down = h('button', { type: 'button' }, 'Move role down')
    const remove = h('button', { type: 'button' }, 'Remove role')
    const el = h('fieldset', { class: 'field packet-slot' }, legend, name.el,
      h('div', { class: 'packet-buttons' }, h('label', { class: 'choice' }, required, 'Required'), up, down, remove),
      assignment, copy, rules)
    let radio: ReturnType<typeof radioField<string>> | undefined
    function position(i: number) {
      const role = displayName(name.get().trim())
      legend.textContent = `${i + 1} · ${role} · ${required.checked ? 'Required' : 'Optional'}`
      if (radio) radio.el.querySelector('legend')!.textContent = `Assign file to ${role}`
      up.disabled = i === 0
      down.disabled = i === slots.length - 1
      remove.disabled = slots.length === 1
    }
    function showAssignment(rebuild: boolean) {
      const index = slot.file && files.indexOf(slot.file)
      const value = index === undefined ? '' : String(index)
      summary.replaceChildren('Assign file · ', h('span', {}, slot.file ? `${index! + 1}. ${displayName(slot.file.name)}` : 'None'))
      copy.hidden = !slot.copy
      copy.replaceChildren(...(slot.copy ? [`Checking corrected copy: ${slot.copy.file.name}`, restore] : []))
      if (radio && !rebuild) { radio.set(value); return }
      radio = radioField<string>(`Assign file to ${name.get().trim()}`, [['', 'None'],
        ...files.map((f, i): [string, string] => [String(i), `${i + 1}. ${displayName(f.name)}`])], value)
      assignment.replaceChildren(summary, radio.el)
      radio.onChange(() => {
        const target = radio!.get()
        const file = target ? files[Number(target)] : undefined
        const previous = file && slots.find(s => s.file === file)
        if (previous && previous !== slot) previous.assign(slot.file)
        slot.assign(file)
        manual = true
        refresh()
        editor.changed()
      })
    }
    const slot: Slot = {
      id: ++nextId, el, fields, choices: {}, position, showAssignment,
      assign(file) {
        if (slot.file !== file) {
          slot.copy = undefined
          slot.choices = {}
        }
        slot.file = file
      },
      choose() {
        assignment.open = true
        assignment.querySelector<HTMLInputElement>('input:checked')?.focus()
      },
    }
    function move(direction: number) {
      const from = slots.indexOf(slot)
      const to = from + direction
      slots.splice(from, 1); slots.splice(to, 0, slot)
      manual = true
      list.replaceChildren(...slots.map(s => s.el))
      refresh()
      editor.changed()
      const focus = direction < 0 ? up : down
      if (focus.disabled) name.input.focus()
      else focus.focus()
    }
    up.addEventListener('click', () => move(-1))
    down.addEventListener('click', () => move(1))
    remove.addEventListener('click', () => {
      const index = slots.indexOf(slot)
      slots.splice(index, 1); el.remove()
      manual = true
      refresh(); editor.changed()
      slots[Math.min(index, slots.length - 1)]!.fields.name.input.focus()
    })
    restore.addEventListener('click', () => {
      slot.copy = undefined
      refresh(); editor.changed()
      summary.focus()
    })
    el.addEventListener('input', () => { update(); position(slots.indexOf(slot)) })
    update()
    slots.push(slot)
    list.append(el)
    return slot
  }
  for (const initial of examples) create(initial)
  editor.options.append(h('div', { class: 'packet' },
    hint('Edit the example roles to match your form. Each takes one file. Assigning a file already in use swaps the two assignments. Names and types only suggest roles; Run checks the bytes.'),
    hint('Leave a limit blank to skip it. Choose the file size unit for each role. Image dimensions follow orientation. PDF sizes use the visible page after rotation (±0.5 mm). Set equal page limits for an exact count.'),
    list, h('div', { class: 'packet-buttons' }, add, order), status))
  add.addEventListener('click', () => {
    const extra = extras()[0]
    const slot = create({ role: `Document ${slots.length + 1}`, required: true, formats: [...formats] })
    slot.assign(extra)
    slot.fields.rules.open = true
    refresh(); editor.changed()
    slot.fields.name.input.focus()
    slot.fields.name.input.select()
  })
  order.addEventListener('click', () => {
    manual = true
    slots.forEach((s, i) => s.assign(files[i]))
    refresh(); editor.changed()
  })

  function selection(next: File[]) {
    const added = next.filter(f => !files.includes(f))
    files = next
    if (!files.length) manual = false
    if (manual) {
      for (const slot of slots) if (!slot.file || !files.includes(slot.file)) slot.assign(added.shift())
    } else {
      // Reserve obvious matches before placing a wrong or unrecognised type.
      const pool = [...files]
      const suggested = slots.map(slot => {
        const allowed = slot.fields.choices()
        const i = pool.findIndex(file => isPdf(file) ? allowed.includes('PDF') : isImage(file) && allowed.some(f => f !== 'PDF'))
        return i === -1 ? undefined : pool.splice(i, 1)[0]
      })
      slots.forEach((slot, i) => slot.assign(suggested[i] ?? pool.shift()))
    }
    refresh(true)
  }
  editor.options.prepend(packetPresets(editor, () => slots.map(s => s.fields.read()), rules => {
    // A preset replaces the rules, not the originals. A corrected copy,
    // assignment or pending fix belongs to the old role and its settings.
    request = undefined
    manual = false
    slots.length = 0
    list.replaceChildren()
    for (const rule of rules) create(rule)
    selection(files)
  }))
  async function inspect(file: File, ctx: Run) {
    const result = measurements.get(file) ?? await measure(file, ctx)
    if (!result.problem) measurements.set(file, result)
    return result
  }
  function submit(slot: Slot, fix: Fix) {
    // Use the normal utility job (locking, cancellation, URL disposal, ZIP).
    // requestSubmit synchronously starts run or returns without running if invalid.
    request = { slot, fix }
    try { editor.options.closest('form')?.requestSubmit() }
    finally { request = undefined }
  }
  editor.signal.addEventListener('abort', () => { slots.length = 0; files = [] }, { once: true })
  return {
    selection,
    async run(ctx) {
      const action = request
      let pending: Slot['copy']
      const entries: Entry[] = []
      const outputs: OutSpec[] = []
      const rules = slots.map(slot => slot.fields.read())
      for (const [i, slot] of slots.entries()) {
        ctx.signal.throwIfAborted()
        const rule = rules[i]!
        const file = slot.file
        ctx.progress(`Checking document ${i + 1} of ${slots.length}…`, i, slots.length)
        const source = file && await inspect(file, ctx)
        if (action?.slot === slot && source && file) {
          const notes: string[] = []
          try {
            // Relabel exactly the file under review. Pixel and PDF edits use
            // the original with the remembered crop/page selection instead.
            const input = action.fix.kind === 'label' && slot.copy ? slot.copy.file : file
            const fixed = await correct({ ...ctx, note: msg => notes.push(msg) }, input,
              input === file ? source : await inspect(input, ctx), rule, action.fix, slot.id)
            const checked = await inspect(fixed, ctx)
            ctx.signal.throwIfAborted()
            if (checked.problem) throw new ValidationError('Could not read the corrected copy. Try a different format.')
            // A subset or reordered PDF cannot be compared by page number.
            const fix = action.fix
            const original = fix.kind === 'label' ? slot.copy?.original :
              fix.kind === 'PDF' ? (fix.pages ? undefined : file) : (source.pixels ? file : undefined)
            pending = { file: fixed, notes, original }
          } catch (error) {
            ctx.signal.throwIfAborted()
            ctx.note(`Document ${i + 1}: correction failed. ${userMessage(error)}`)
          }
        }
        const copy = action?.slot === slot && pending ? pending : slot.copy
        const entry: Entry = assess(rule, copy ? await inspect(copy.file, ctx) : source)
        entry.reviewFile = copy?.file ?? file
        entry.original = copy?.original
        if (copy && source) {
          entry.note = `Rechecked copy · Original: ${bytes(source.size)} → copy: ${bytes(copy.file.size)}.` +
            (source.signed ? ' The original is signed. Content changes invalidate its signature.' : '')
          for (const note of copy.notes) ctx.note(`Document ${i + 1}: ${note}`)
          outputs.push({ name: copy.file.name, type: copy.file.type, bytes: copy.file })
        }
        if (entry.verdict === 'Fail' || entry.verdict === 'Missing') {
          const buttons = h('div', { class: 'packet-buttons' },
            h('button', { type: 'button', click: slot.choose }, `Assign ${rule.role}`),
            h('button', { type: 'button', click: () => {
              slot.fields.rules.open = true
              slot.fields.summary.focus()
            } }, `Edit ${rule.role} rules`))
          entry.actions = h('div', { class: 'packet-actions' }, buttons,
            source ? fixActions(rule, source, entry.file!, slot.choices, fix => submit(slot, fix)) :
              hint('Select or assign the missing file, then run again.'))
        }
        entries.push(entry)
      }
      for (const file of extras()) {
        ctx.signal.throwIfAborted()
        ctx.progress('Checking extra files…')
        entries.push({ ...assess(undefined, await inspect(file, ctx)), reviewFile: file, note: 'Assign this file to a role or remove it from the selection.' })
      }
      ctx.signal.throwIfAborted()
      const report = checklist(ctx, entries)
      if (outputs.length) ctx.note('Downloads include the corrected copies and the checklist. Keep the other originals.')
      outputs.push(textOutput(report, 'packet-checklist.txt'))
      ctx.signal.throwIfAborted()
      if (action && pending) {
        // Commit only after the whole check: cancellation keeps the last copy.
        // Pin the matching originals so adding a missing file can't shift them.
        action.slot.copy = pending
        manual = true
        refresh()
      }
      return outputs
    },
  }
}
export default setup
