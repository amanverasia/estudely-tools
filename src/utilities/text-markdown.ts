import { lexer, type MarkedToken, type Token, type Tokens } from 'marked'
import { h } from '../dom'
import { ValidationError } from '../lib/errors'
import { radioField } from '../ui/fields'
import { type Setup, textOutput } from './types'

const headings = ['h1', 'h2', 'h3', 'h4', 'h5', 'h6'] as const
const tooComplex = 'Preview a shorter or simpler section. You can still save the original Markdown.'

// Build a static document from lexer tokens. Neither preview nor HTML export
// parses raw HTML, copies attributes or assigns link/image destinations.
export function renderMarkdown(text: string) {
  if (text.length > 50_000) throw new ValidationError(tooComplex)
  let budget = 8000
  function append(parent: HTMLElement, tokens: Token[], depth = 0) {
    if (depth > 40) throw new ValidationError(tooComplex)
    function nested(el: HTMLElement, children: Token[]) {
      append(el, children, depth + 1)
      return el
    }
    function row(cells: Tokens.TableCell[]) {
      const tr = h('tr')
      for (const cell of cells) {
        if (--budget < 0) throw new ValidationError(tooComplex)
        tr.append(nested(h(cell.header ? 'th' : 'td'), cell.tokens))
      }
      return tr
    }
    // No extensions are enabled, so these are Marked's built-in token types.
    for (const t of tokens as MarkedToken[]) {
      if (--budget < 0) throw new ValidationError(tooComplex)
      switch (t.type) {
        case 'heading': parent.append(nested(h(headings[t.depth - 1] ?? 'h6'), t.tokens)); break
        case 'hr': case 'br': parent.append(h(t.type)); break
        case 'paragraph': parent.append(nested(h('p'), t.tokens)); break
        case 'blockquote': case 'strong': case 'em': case 'del':
          parent.append(nested(h(t.type), t.tokens)); break
        case 'list': {
          const list = t.ordered ? h('ol', { start: t.start || 1 }) : h('ul')
          parent.append(nested(list, t.items))
          break
        }
        case 'list_item': parent.append(nested(h('li'), t.tokens)); break
        case 'checkbox': parent.append(t.checked ? '☑ ' : '☐ '); break
        case 'table': {
          const body = h('tbody')
          for (const cells of t.rows) body.append(row(cells))
          parent.append(h('table', {}, h('thead', {}, row(t.header)), body))
          break
        }
        case 'code': parent.append(h('pre', {}, h('code', {}, t.text))); break
        case 'codespan': parent.append(h('code', {}, t.text)); break
        case 'link': parent.append(nested(h('span'), t.tokens)); break
        case 'image': parent.append(t.text || '[Image]'); break
        case 'html': parent.append(h(t.block ? 'pre' : 'code', {}, t.raw)); break
        case 'text':
          if (t.tokens) append(parent, t.tokens, depth + 1)
          else parent.append(t.text)
          break
        case 'escape': parent.append(t.text); break
      }
    }
  }
  const article = h('article')
  try {
    append(article, lexer(text))
  } catch {
    throw new ValidationError(tooComplex)
  }
  return article
}

export const markdown: Setup = ({ options, text, signal }) => {
  const format = radioField('Save as', [['html', 'HTML'], ['md', 'Markdown']], 'html',
    'Preview and HTML show links and images as text. Raw HTML is displayed literally.')
  const preview = h('div', { class: 'prose' })
  options.append(format.el, h('section', { class: 'field', 'aria-label': 'Markdown preview' }, h('strong', {}, 'Preview'), preview))
  let timer: number | undefined
  function refresh() {
    window.clearTimeout(timer)
    timer = window.setTimeout(() => {
      try {
        preview.replaceChildren(text.value ? renderMarkdown(text.value) : 'Type Markdown above to see it here.')
      } catch {
        preview.textContent = tooComplex
      }
    }, 150)
  }
  text.addEventListener('input', refresh, { signal })
  signal.addEventListener('abort', () => window.clearTimeout(timer), { once: true })
  refresh()
  return {
    selection: refresh,
    async run(ctx) {
      if (!ctx.text) throw new ValidationError('Enter Markdown or select a text file first.')
      if (format.get() === 'md') return [textOutput(ctx.text, 'document.md', 'text/markdown')]
      const body = renderMarkdown(ctx.text).outerHTML
      const html = `<!doctype html>\n<meta charset="utf-8">\n<title>Document</title>\n${body}`
      return [textOutput(html, 'document.html', 'application/octet-stream')]
    },
  }
}
