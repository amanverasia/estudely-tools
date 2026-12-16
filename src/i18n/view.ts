import { translate, type Language } from './translate'

// Localize only the direct text of these UI slots. A label can wrap a control
// or a <bdi> containing a file name. Never read or replace its textContent.
const slots = [
  '.skip-link', '.topbar a', '.nav-offline span', '.open-tools span', '.footer a', '.privacy-row', '.privacy-row span', '.credit p',
  '.commands h2', '.commands h3', '.command-list a > strong', '.command-list a > span',
  '.inspection-title :is(h2,span)', '.inspection-report p',
  '.workspace-keep :is(p,label > span)', '.workspace-bar span', '.workspace :is(h2,p,small)', '.workspace-end span',
  '.workspace-review', '.workspace-pair figure', '.workspace-pair figure > div', '.workspace-files a[download]',
  'main > h1', 'main > p', 'main > p > a', '.breadcrumb', '.prompt-line',
  'main > .prose :is(h1,h2,p,li,a)', '.categories a', '#tools-title', '.group-label', '.search-count', '.tool-items .blurb',
  'a.chip', 'summary', 'button', '.drop strong span', '.drop-hint', '.paste-toggle span', '.drop-name', '.drop-name > span',
  '.drop-meta', '.suggest > p.msg', '.files .meta', '.result-file .meta', '.zip-error', '.use-in h3',
  '.results > h2', '.result-text > p', '.size-report > p', '.table-preview > h3', '.table-preview caption',
  '.results > .field', '.json-tree h3', '.json-pages span', '.csv-tools span', '.csv-message', '.education-report h3',
  '.media-loading', '.media-preview > p[aria-live]', '.finance-scroll :is(th,caption)', '.education-line > strong',
  '.packet-requirements > p', '.packet-actions > p', '.packet-review h3', '.packet-report > :is(h3,p)', '.packet-verdict',
  '.packet-check > span', '.packet-actions :is(label,legend)', '.packet-actions label > span', '.packet > p',
  '.ocr-review h2', '.ocr-find', '.ocr-words h3', '.ocr-review label', '.camera',
  'form :is(label,legend)', 'form label > span', '.options :is(.blurb, .field > strong, .prose)', '.options > p',
  '.page-grid .cap', '.reader-position', '.pdf-search-actions > span', '.workflow h2', '.workflow-head h3', '.workflow .sr-only',
  '.run-progress', '.workflow-progress', '.notice', '.hint', '[role="status"]', '[role="alert"]',
  '.photo-controls .sr-only', '.preview figcaption', '.offline-status', '[data-i18n]',
].join(',')
const attributes = ['aria-label', 'aria-valuetext', 'title', 'alt', 'placeholder']
const candidates = [slots, ...attributes.map(key => `[${key}]`)].join(',')
const data = [
  '[translate="no"]', '[contenteditable]', '.prose article', 'pre', 'code', 'bdi', 'mark', 'svg *',
  'option', '.name', '.pdf-excerpt', '.bookmark-list', '.editor-layer-list', '.ocr-words p[lang]',
  '.packet-file .choice:not(:first-child)', '.sheet-copies .hint',
].join(',')

function protectedContent(el: Element) {
  if (el.closest(data)) return true
  if (el.matches('article,[download]') && !el.matches('.workspace-files a[download]')) return true
  // In Fill forms even legends, checkbox labels and radio captions come from
  // the PDF. The outer frame and its signed-document checkboxes are still UI.
  return /^#\/?fill-forms(?:[/?#]|$)/i.test(location.hash) && !!el.closest('.options .field, .options > div > .hint:not(:first-child)')
}

// The ZIP retry handler may restore its previous, already localized caption
// as a fresh text node after a language change. Only these two captions qualify.
const zipCaptions = new Map(['Download all (.zip)', 'Download selected (.zip)'].flatMap(source =>
  (['hi', 'gu'] as const).map(lang => [translate(source, lang), source] as const)))

function workflowAction(source: string, lang: Language) {
  const move = /^Move (.+) (up|down)$/.exec(source)
  if (move) return `${translate(move[1]!, lang)}: ${translate(move[2] === 'up' ? 'Move up' : 'Move down', lang)}`
  const action = /^(Edit|Done editing|Remove) (.+)$/.exec(source)
  if (action) return `${translate(action[2]!, lang)}: ${translate(action[1] === 'Done editing' ? 'Done' : action[1]!, lang)}`
  if (source.endsWith(' settings')) return `${translate(source.slice(0, -9), lang)}: ${lang === 'hi' ? 'सेटिंग' : 'સેટિંગ'}`
}

// Interpolate opaque file names only at known file actions. Never run names
// through the string table or digit formatter, even for a name like "Run".
function fileAction(el: Element, key: string, source: string, lang: Language) {
  if (key !== 'aria-label' || lang === 'en') return
  const hi = lang === 'hi'
  if (el.matches('.result-file input') && source.startsWith('Select '))
    return `${source.slice(7)} ${hi ? 'चुनें' : 'પસંદ કરો'}`
  if (el.matches('.result-controls > button') && source.startsWith('Rename '))
    return `${source.slice(7)} ${hi ? 'का नाम बदलें' : 'નું નામ બદલો'}`
  if (el.closest('.workspace-files')) {
    const action = /^(Select|Download|Remove) ([\s\S]+) \(file (\d+)\)$/.exec(source)
    if (action) return `${action[2]} (${translate(`File ${action[3]}`, lang)}) ${translate(action[1]!, lang)}`
  }
  if (!el.matches('.files button[data-act], .drop-actions button[data-act]')) return
  const suffix = el.closest('.drop-actions') && / \(file \d+ of \d+\)$/.exec(source)?.[0]
  const label = suffix ? source.slice(0, -suffix.length) : source
  const move = /^Move ([\s\S]*) (up|down)$/.exec(label)
  let out: string
  if (move) out = `${move[1]} ${translate(move[2] === 'up' ? 'Move up' : 'Move down', lang)}`
  else if (label.startsWith('Remove ')) out = `${label.slice(7)} ${translate('Remove', lang)}`
  else return
  return suffix ? `${out} (${translate(suffix.slice(2, -1), lang)})` : out
}

// The existing components write directly to the DOM, including async state
// changes. A scoped observer updates just the affected slots, without remounting
// views, triggering input events or disturbing jobs, focus, URLs or selection.
export function localizeView(app: HTMLElement) {
  type Source = { english: string; displayed: string }
  const originals = new WeakMap<Node, Map<string, Source>>()
  let language: Language = 'en'
  function render(el: Element, node: Node, key: string, value: string) {
    const saved = originals.get(node)?.get(key)
    const source = saved?.displayed === value ? saved.english : value
    const english = !key && zipCaptions.has(source) && el.matches('.result-batch button[aria-live]') ? zipCaptions.get(source)! : source
    const action = language !== 'en' && key === 'aria-label' && el.closest('.workflow-steps') ? workflowAction(english, language) : undefined
    const displayed = action ?? fileAction(el, key, english, language) ?? translate(english, language)
    if (displayed === value) return
    if (!originals.has(node)) originals.set(node, new Map())
    originals.get(node)!.set(key, { english, displayed })
    if (key) el.setAttribute(key, displayed)
    else node.nodeValue = displayed
  }
  function update(el: Element) {
    if (protectedContent(el)) return
    if (el.matches(slots) || el === title) {
      for (const child of el.childNodes) {
        if (child.nodeType === Node.TEXT_NODE && child.nodeValue) render(el, child, '', child.nodeValue)
      }
    }
    for (const key of attributes) {
      if (key === 'title' && !el.matches('a,button,input,summary')) continue
      const value = el.getAttribute(key)
      if (value) render(el, el, key, value)
    }
  }
  function visit(root: Element) {
    if (root.matches('[translate="no"],.prose article,pre,bdi,code,svg')) return
    if (root.matches(candidates)) update(root)
    for (const el of root.querySelectorAll(candidates)) update(el)
  }
  const title = document.querySelector('head > title')
  const skip = document.querySelector('.skip-link')
  const observer = new MutationObserver(records => {
    const changed = new Set<Element>()
    for (const record of records) {
      const target = record.target
      if (!target.isConnected) continue
      if (target === document.body) {
        for (const child of record.addedNodes) {
          if (child instanceof Element && child.matches('dialog.ocr-review')) {
            observer.observe(child, options)
            visit(child)
          }
        }
      } else if (record.type === 'childList') {
        for (const node of record.addedNodes) {
          if (node instanceof Element) visit(node)
          else if (node.parentElement) changed.add(node.parentElement)
        }
      } else if (target instanceof Element) changed.add(target)
      else if (target.parentElement) changed.add(target.parentElement)
    }
    for (const el of changed) update(el)
    observer.takeRecords() // Only our own text/attribute writes in this turn.
  })
  const options = { childList: true, subtree: true, characterData: true, attributeFilter: attributes }
  let active = false
  function refresh() {
    language = document.documentElement.lang as Language
    if (!active && language === 'en') return
    if (!active) {
      active = true
      observer.observe(app, options)
      if (title) observer.observe(title, options)
      observer.observe(document.body, { childList: true }) // OCR review is a sibling of the app.
    }
    visit(app)
    for (const dialog of document.querySelectorAll('body > dialog.ocr-review')) {
      observer.observe(dialog, options)
      visit(dialog)
    }
    if (skip) update(skip)
    if (title) update(title)
    observer.takeRecords()
  }
  return { refresh, dispose: () => observer.disconnect() }
}
