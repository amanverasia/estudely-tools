import { h } from '../dom'

export const CREDIT_NAME = 'Aman Verasia'
export const CREATOR_URL = 'https://amanverasia.com/'
export const ESTUDELY_URL = 'https://estudely.com'
export const GITHUB_URL = 'https://github.com/amanverasia'

const ext = (href: string, text: string) => h('a', { href, target: '_blank', rel: 'noopener noreferrer', 'aria-label': `${text} (opens in a new tab)` }, text)

// Shared by the app footer and About, with safe links that preserve the current tool.
export function creditLine(): HTMLElement {
  return h('div', { class: 'credit' },
    h('p', {}, 'made by ', ext(CREATOR_URL, CREDIT_NAME), ' · ', ext(GITHUB_URL, 'GitHub')),
    h('nav', { class: 'estudely-links', 'aria-label': 'Estudely' },
      ext(ESTUDELY_URL, 'An Estudely tool'),
      h('span', { 'aria-hidden': 'true' }, '·'),
      ext(`${ESTUDELY_URL}/tools/`, 'All tools'),
      h('span', { 'aria-hidden': 'true' }, '·'),
      ext(`${ESTUDELY_URL}/about/`, 'About Estudely')))
}
