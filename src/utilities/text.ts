import { h } from '../dom'
import { ValidationError } from '../lib/errors'
import { numberField, radioField, textField } from '../ui/fields'
import { encoding } from './text-encoding'
import { markdown } from './text-markdown'
import { textPdf } from './text-pdf'
import { runReplacement } from './text-replace'
import {
  cleanWhitespace, compareText, convertCase, extractLinks, inspectUnicode, invisibles, lorem,
  numerals, sortLines, uniqueLines, unwrap, wordReport,
} from './text-tools'
import { type Operation, type Run, type Setup, textOutput } from './types'

function checkbox(label: string, checked = false) {
  const input = h('input', { type: 'checkbox', checked })
  return { input, el: h('label', { class: 'choice' }, input, h('span', {}, label)) }
}

function plain(name: string, convert: (ctx: Run) => string | Promise<string>): Operation {
  return {
    async run(ctx) {
      if (!ctx.text) throw new ValidationError('Enter text or select a text file first.')
      const value = await convert(ctx)
      const out = textOutput(value, name)
      if (out.bytes instanceof Blob && out.bytes.size > 1024 * 1024) {
        ctx.detail(h('div', { class: 'field' }, 'Preview only. Download the complete result.',
          h('textarea', { readonly: true, rows: 8, 'aria-label': 'Result preview', spellcheck: 'false' }, value.slice(0, 4096))))
      }
      return [out]
    },
  }
}

const counter: Setup = ({ text, options, signal }) => {
  const speed = numberField('Reading speed (words per minute)', { value: 200, min: 1, max: 2000 })
  speed.input.required = true
  const live = h('p', { class: 'num', 'aria-live': 'polite', 'aria-atomic': 'true' })
  options.append(live, speed.el)
  let timer: number | undefined
  function refresh() {
    window.clearTimeout(timer)
    timer = window.setTimeout(() => {
      if (!speed.input.validity.valid) { live.textContent = 'Enter a reading speed from 1 to 2,000.'; return }
      live.textContent = text.value.length > 100_000 ? 'Run to count this longer text.'
        : wordReport(text.value, speed.get()).replaceAll('\n', ' · ')
    }, 125)
  }
  text.addEventListener('input', refresh, { signal })
  speed.input.addEventListener('input', refresh, { signal })
  signal.addEventListener('abort', () => window.clearTimeout(timer), { once: true })
  refresh()
  return { ...plain('word-count.txt', ctx => wordReport(ctx.text, speed.get())), selection: refresh }
}

const replace: Setup = ({ options }) => {
  const find = textField('Find')
  find.input.autocapitalize = 'off'
  find.input.required = true
  find.input.maxLength = 2000
  const replacement = h('textarea', { rows: 2, maxlength: 4096, autocomplete: 'off', autocapitalize: 'off', spellcheck: 'false' })
  const mode = radioField('Search mode', [['literal', 'Literal text'], ['regex', 'Regular expression (regex)']], 'literal',
    'Regex: enter a JavaScript pattern without slashes. Unicode and multiline are on. Use $1–$99 for groups, $& for the match and $$ for a dollar sign.')
  const ignoreCase = checkbox('Ignore case')
  const all = checkbox('Replace all', true)
  options.append(mode.el, find.el, h('label', { class: 'field' }, 'Replace with', replacement),
    h('div', { class: 'choices' }, all.el, ignoreCase.el))
  return plain('replaced.txt', async ctx => {
    const { result, count } = await runReplacement({
      text: ctx.text, find: find.get(), replacement: replacement.value, regex: mode.get() === 'regex',
      ignoreCase: ignoreCase.input.checked, all: all.input.checked,
    }, ctx.signal)
    ctx.detail(h('p', {}, `Replacements: ${count}`))
    return result
  })
}

const setup: Setup = editor => {
  const { options } = editor
  switch (editor.id) {
    case 'word-count': return counter(editor)
    case 'case': {
      const mode = radioField('Convert to', [
        ['upper', 'Uppercase'], ['lower', 'Lowercase'], ['sentence', 'Sentence case'], ['title', 'Title Case'],
      ], 'upper')
      options.append(mode.el)
      return plain('case.txt', ctx => convertCase(ctx.text, mode.get()))
    }
    case 'text-diff': {
      const second = h('textarea', { rows: 8, autocomplete: 'off', autocapitalize: 'off', spellcheck: 'false' })
      const trim = checkbox('Ignore leading and trailing whitespace')
      const changed = checkbox('Show changes only')
      options.append(h('label', { class: 'field' }, 'Revised text', second), h('div', { class: 'choices' }, trim.el, changed.el))
      return plain('differences.txt', ctx => {
        const diff = compareText(ctx.text, second.value, trim.input.checked, changed.input.checked)
        ctx.detail(h('p', {}, `Lines added (+): ${diff.added} · Lines removed (−): ${diff.removed}`))
        return diff.report
      })
    }
    case 'unique-lines': {
      const ignore = checkbox('Ignore case')
      const trim = checkbox('Ignore leading and trailing whitespace')
      options.append(h('div', { class: 'choices' }, ignore.el, trim.el))
      return plain('unique-lines.txt', ctx => uniqueLines(ctx.text, ignore.input.checked, trim.input.checked))
    }
    case 'sort-lines': {
      const order = radioField('Order', [
        ['asc', 'Natural A–Z'], ['desc', 'Natural Z–A'], ['reverse', 'Reverse input'], ['shuffle', 'Shuffle'],
      ], 'asc')
      const ignore = checkbox('Ignore case when sorting', true)
      options.append(order.el, ignore.el)
      return plain('sorted-lines.txt', ctx => sortLines(ctx.text, order.get(), ignore.input.checked))
    }
    case 'whitespace': {
      const trim = checkbox('Trim each line', true)
      const collapse = checkbox('Replace spaces and tabs with a single space', true)
      const blanks = radioField('Blank lines', [['one', 'Keep one in a row'], ['remove', 'Remove all'], ['keep', 'Keep all']], 'one')
      options.append(h('div', { class: 'choices' }, trim.el, collapse.el), blanks.el)
      return plain('cleaned.txt', ctx => cleanWhitespace(ctx.text, trim.input.checked, collapse.input.checked, blanks.get()))
    }
    case 'unwrap': {
      const paragraphs = checkbox('Keep paragraph breaks', true)
      const join = checkbox('Join hyphenated words across lines')
      options.append(h('div', { class: 'choices' }, paragraphs.el, join.el))
      return plain('unwrapped.txt', ctx => unwrap(ctx.text, paragraphs.input.checked, join.input.checked))
    }
    case 'replace': return replace(editor)
    case 'markdown': return markdown(editor)
    case 'text-pdf': return textPdf(editor)
    case 'unicode':
      options.append(h('p', {}, 'One row per code point, including combining marks and spaces. Limit: 25,000 characters.'))
      return plain('unicode.txt', ctx => inspectUnicode(ctx.text))
    case 'invisible': {
      const mode = radioField('Action', [['reveal', 'Reveal'], ['remove', 'Clean']], 'reveal',
        'Clean replaces special spaces with ordinary spaces and removes hidden formatting. It can change emoji and joined letters. Tabs and line breaks stay.')
      const spaces = checkbox('Also reveal ordinary spaces')
      const field = h('div', { class: 'field' }, spaces.el)
      mode.onChange(() => { field.hidden = mode.get() === 'remove' })
      options.append(mode.el, field)
      return plain('invisible-characters.txt', ctx => {
        const { result, count } = invisibles(ctx.text, mode.get() === 'remove', spaces.input.checked)
        ctx.detail(h('p', {}, `Characters ${mode.get() === 'remove' ? 'cleaned' : 'revealed'}: ${count}`))
        return result
      })
    }
    case 'encoding': return encoding(editor)
    case 'numerals': {
      const target = radioField('Convert digits to', [
        ['en', 'English (0123)'], ['hi', 'Devanagari (०१२३)'], ['gu', 'Gujarati (૦૧૨૩)'],
      ], 'en')
      options.append(target.el)
      return plain('numerals.txt', ctx => numerals(ctx.text, target.get()))
    }
    case 'extract-links': {
      const kind = radioField('Collect', [['all', 'Both'], ['emails', 'Email addresses'], ['links', 'Web links']], 'all',
        'Finds common email addresses and links starting with http://, https:// or www.')
      options.append(kind.el)
      return plain('extracted.txt', ctx => {
        const items = extractLinks(ctx.text, kind.get())
        if (!items.length) throw new ValidationError('No matching email addresses or web links were found.')
        ctx.detail(h('p', {}, `Unique matches: ${items.length}`))
        return items.join('\n')
      })
    }
    case 'lorem': {
      const count = numberField('Paragraphs', { value: 3, min: 1, max: 100 })
      const length = numberField('Sentences per paragraph', { value: 4, min: 1, max: 10 })
      count.input.required = length.input.required = true
      options.append(h('div', { class: 'field-row' }, count.el, length.el))
      return { run: async () => [textOutput(lorem(count.get(), length.get()), 'lorem-ipsum.txt')] }
    }
    default: throw new ValidationError('Choose a text tool.')
  }
}

export default setup
