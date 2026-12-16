import { parsePageList } from '../lib/pages'
import { textField } from './fields'

// "Pages" for tools that act on some pages of one PDF. Default "all". read() returns the 0-based
// indices in page order, or undefined for every page, and throws a ValidationError for a bad list.
export function pagesField(label: string, total: number) {
  const f = textField(label, { value: 'all', hint: `This PDF has ${total} ${total === 1 ? 'page' : 'pages'}. Use all, or a list such as 1-3, 5, 8-.` })
  const read = (count = total): number[] | undefined => {
    if (f.get().trim().toLowerCase() === 'all') return undefined
    return [...parsePageList(f.get(), count)].sort((a, b) => a - b)
  }
  return { ...f, read }
}
