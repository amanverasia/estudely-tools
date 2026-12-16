import { h } from '../dom'
import { CancelledError, ValidationError } from '../lib/errors'
import { MiB } from '../lib/file-limits'
import { radioField } from '../ui/fields'
import { inputError, inputLimit, type JsonNode, type JsonReply, type JsonRequest } from './json-workbench-core'
import { jsonOutput } from './json-workbench-handoff'
import type { Setup } from './types'
import './json-workbench.css'

export async function runJson(request: JsonRequest, signal: AbortSignal) {
  if (signal.aborted) throw new CancelledError()
  if (request.text.length > inputLimit) throw new ValidationError(inputError)
  const worker = new Worker(new URL('../worker/json-workbench.worker.ts', import.meta.url), { type: 'module', name: 'json-workbench' })
  let abort: () => void
  try {
    const reply = await new Promise<JsonReply>((resolve, reject) => {
      abort = () => reject(new CancelledError())
      signal.addEventListener('abort', abort, { once: true })
      worker.onmessage = ({ data }: MessageEvent<JsonReply>) => resolve(data)
      const failed = (event: Event) => {
        event.preventDefault()
        reject(new ValidationError('The JSON worker could not finish. Reload the page and try again.'))
      }
      worker.onerror = failed
      worker.onmessageerror = failed
      worker.postMessage(request)
    })
    if ('error' in reply) throw new ValidationError(reply.error)
    return reply
  } finally {
    signal.removeEventListener('abort', abort!)
    worker.terminate()
  }
}

// One page of siblings at a time. Closing a branch releases its descendants.
const pageSize = 40
function branch({ key, token, children }: JsonNode, index?: number): HTMLElement {
  const label = key !== undefined ? `${key}: ` : index === undefined ? '' : `[${index}] `
  const prefix = h('bdi', { class: 'json-key' }, label)
  if (!children) {
    const value = h('bdi', {}, token)
    if (token.length <= 256) return h('div', { class: 'json-leaf' }, prefix, value)
    return h('details', {}, h('summary', {}, prefix, h('bdi', {}, token.slice(0, 120) + '…')), h('pre', { tabindex: 0 }, value))
  }
  const summary = h('summary', {}, prefix, token === '[' ? `Array (${children.length})` : `Object (${children.length})`)
  const contents = h('div', { class: 'json-children' })
  const details = h('details', { open: index === undefined }, summary, contents)
  let first = 0
  function show() {
    const end = Math.min(first + pageSize, children!.length)
    contents.replaceChildren()
    if (children!.length > pageSize) {
      const move = (by: number) => { first += by; show(); summary.focus() }
      contents.append(h('div', { class: 'json-pages' },
        h('button', { type: 'button', disabled: first === 0, click: () => move(-pageSize) }, 'Previous'),
        h('span', { 'aria-live': 'polite' }, `${first + 1}–${end} of ${children!.length}`),
        h('button', { type: 'button', disabled: end === children!.length, click: () => move(pageSize) }, 'Next')))
    }
    for (let i = first; i < end; i++) contents.append(branch(children![i]!, i))
    if (!end) contents.append(token === '[' ? '[]' : '{}')
  }
  details.addEventListener('toggle', () => {
    if (!details.open) contents.replaceChildren()
    else if (!contents.hasChildNodes()) show()
  })
  if (details.open) show()
  return details
}

// The shared text preview already provides Copy text below its 1 MiB cutoff.
function copyLarge(text: string) {
  const button = h('button', { type: 'button', 'aria-live': 'polite' }, 'Copy text')
  const box = h('textarea', { readonly: true, hidden: true, rows: 8, spellcheck: 'false', 'aria-label': 'Result text' })
  button.addEventListener('click', async () => {
    try { await navigator.clipboard.writeText(text); button.textContent = 'Copied' }
    catch {
      if (!button.isConnected) return
      box.value = text; box.hidden = false; box.select()
      button.textContent = 'Text selected — copy with your device'
    }
  })
  return h('div', { class: 'result-text' }, box, button)
}

const setup: Setup = ({ text, options }) => {
  text.placeholder = '[{"name":"A","score":12}]'
  const mode = radioField('Action', [['format', 'Format'], ['minify', 'Minify'], ['validate', 'Validate']], 'format',
    'Run checks the syntax and builds a tree. Validate keeps the original spacing. All modes keep number spellings and repeated keys.')
  const indent = radioField('Indentation', [['  ', '2 spaces'], ['    ', '4 spaces'], ['\t', 'Tab']], '  ')
  mode.onChange(() => { indent.el.hidden = mode.get() !== 'format' })
  options.append(mode.el, indent.el, h('p', { class: 'hint' },
    'Limits: 2,000,000 input characters, 50,000 values, 100 levels and 4,000,000 output characters.'))
  return {
    async run(ctx) {
      ctx.progress('Checking JSON…')
      const data = await runJson({ text: ctx.text, mode: mode.get(), indent: indent.get() }, ctx.signal)
      ctx.signal.throwIfAborted()
      const out = jsonOutput(data.result, data.csvReady)
      if (data.duplicates) ctx.note(`Repeated keys: ${data.duplicates}. All are preserved here. Other apps may keep only the last value.`)
      if (data.risky) ctx.note(`Numbers kept exactly as written: ${data.risky} may lose precision or their sign in other apps.`)
      ctx.detail(h('p', {}, `Valid JSON · ${data.count} ${data.count === 1 ? 'value' : 'values'}`))
      if (out.bytes.size > MiB) ctx.detail(copyLarge(data.result))
      ctx.detail(h('section', { class: 'json-tree', tabindex: 0, 'aria-label': 'JSON tree' }, h('h3', {}, 'JSON tree'), branch(data.root)))
      return [out]
    },
  }
}

export default setup
