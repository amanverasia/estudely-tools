// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { clearPending, takePending } from '../lib/handoff'
import { TOOLS } from '../tools/registry'
import { catalog } from '../tools/catalog'
import type { Category } from '../tools/catalog'
import { mountShell } from '../shell'
import { homeView } from './home'
import { aboutView } from './about'

const pdf = (n = 'a.pdf') => new File(['%PDF'], n, { type: 'application/pdf' })
const png = (n = 'a.png') => new File(['x'], n, { type: 'image/png' })
let main: HTMLElement
let dispose: () => void

function mount(category?: Category) {
  const app = document.createElement('div'); document.body.append(app)
  const shell = mountShell(app)
  main = shell.main
  dispose = homeView(main, category)
  shell.placeLauncher()
}
function choose(files: File[], input = main.querySelector<HTMLInputElement>('.drop input[type="file"]')!) {
  Object.defineProperty(input, 'files', { value: files, configurable: true })
  input.dispatchEvent(new Event('change'))
}
function dropOnWindow(files: File[]) {
  const e = new Event('drop', { bubbles: true, cancelable: true })
  Object.defineProperty(e, 'dataTransfer', { value: { types: ['Files'], files } })
  document.body.dispatchEvent(e)
  return e
}
const suggestions = () => [...main.querySelectorAll('.suggest-list a')].map(a => a.textContent)

beforeEach(() => { clearPending(); mount() })
afterEach(() => { dispose(); document.body.replaceChildren(); clearPending() })

describe('homeView', () => {
  it('has one plain-language heading and four shortcuts across collections', () => {
    expect(document.querySelectorAll('h1')).toHaveLength(1)
    const h1 = document.querySelector('h1')!
    h1.querySelectorAll('[aria-hidden="true"]').forEach(node => node.remove())
    expect(h1.textContent).toBe('your files. your tab. no accounts.')
    expect([...main.querySelectorAll('.tool-items a')].map(a => a.textContent)).toEqual([
      'Application photo', 'Merge PDFs', 'Image to text', 'Create ZIP',
    ])
  })
  it('lists the whole directory in labelled groups, each with its description as text', () => {
    dispose()
    mount('all')
    const chips = [...main.querySelectorAll<HTMLAnchorElement>('a.chip')]
    expect(chips).toHaveLength(catalog.length)
    expect(chips.map(c => c.getAttribute('href'))).toContain('#/rotate')
    const text = (c: HTMLElement) => document.getElementById(c.getAttribute('aria-describedby')!)!.textContent!
    expect(chips.every(c => text(c).length > 10)).toBe(true)
    expect([...main.querySelectorAll('.group-label')].map(g => g.textContent)).toEqual([
      'PDF / Organise', 'PDF / Convert', 'PDF / Edit', 'PDF / Secure', 'Images & audio', 'Applications & exams', 'Text', 'Files & archives', 'QR codes', 'Data, tables & finance',
    ])
  })
  it('suggests the single-file tools for one PDF', () => {
    choose([pdf()])
    expect(suggestions()).toContain('Rotate pages')
    expect(suggestions()).toHaveLength(TOOLS.filter(t => t.accept !== 'image' && t.minFiles === 1).length)
  })
  it('suggests multi-document tools for several PDFs and explains why', () => {
    choose([pdf('a.pdf'), pdf('b.pdf'), pdf('c.pdf')])
    expect(suggestions()).toEqual(['Merge these 3 PDFs', 'Organise pages', 'Submission-ready PDF', 'PDF workflows', 'Search across PDFs'])
    expect(main.querySelector('.suggest')!.textContent).toMatch(/These tools run on each/)
  })
  it('suggests images to PDF for images', () => {
    choose([png(), png('b.png')])
    expect(suggestions()).toEqual(['Make a PDF from 2 images', 'Photo to scan', 'Submission-ready PDF', 'PDF workflows'])
    expect(main.querySelector('.suggest a[href="#/exam-pack"]')).not.toBeNull()
    expect(main.querySelector('.suggest a[href="#/passport"]')).toBeNull()
  })
  it('keeps every kind of file when a generic tool is selected', () => {
    choose([pdf(), new File(['x'], 'notes.txt'), png()])
    main.querySelector<HTMLAnchorElement>('.suggest a[href="#/zip"]')!.click()
    expect(takePending().map(f => f.name)).toEqual(['a.pdf', 'notes.txt', 'a.png'])
  })
  it('suggests text and data tools for pasted rows, and forgets the text on clear', () => {
    choose([pdf('old.pdf')])
    const bar = main.querySelector('.prompt-drop')!
    main.querySelector<HTMLButtonElement>('.paste-toggle')!.click()
    const input = main.querySelector('textarea')!
    input.value = 'col,n\nalpha,12'
    input.dispatchEvent(new Event('input'))
    expect(bar.textContent).toContain('Text ready')
    expect(bar.textContent).not.toMatch(/old\.pdf|text\.txt/)
    expect(main.querySelector('.suggest a')!.getAttribute('href')).toBe('#/clean-csv')
    main.querySelector<HTMLAnchorElement>('.suggest a[href="#/word-count"]')!.click()
    expect(takePending()[0]?.type).toBe('text/plain')
    main.querySelector<HTMLButtonElement>('.clear-btn')!.click()
    expect(input.value).toBe('')
    expect(bar.textContent).not.toContain('Text ready')
    expect(main.querySelector('.suggest a')).toBeNull()
  })
  it('passes a mixed selection on in order, skipping only unsupported files', () => {
    choose([png(), new File(['x'], 'notes.txt'), pdf(), png('b.png')])
    expect(suggestions()).toEqual(['Submission-ready PDF', 'PDF workflows'])
    main.querySelector<HTMLAnchorElement>('.suggest a')!.click()
    expect(takePending().map(f => f.name)).toEqual(['a.png', 'a.pdf', 'b.png'])
  })
  it('reports skipped files by count, never by name', () => {
    choose([pdf(), new File(['x'], 'secret-notes.txt', { type: 'text/plain' })])
    const t = main.querySelector('.suggest')!.textContent!
    expect(t).toMatch(/1 file skipped/)
    expect(t).not.toMatch(/secret/)
  })
  it('clicking a suggestion hands the files over and keeps them past dispose', () => {
    const a = pdf()
    choose([a])
    ;[...main.querySelectorAll<HTMLAnchorElement>('.suggest-list a')].find(x => x.textContent === 'Rotate pages')!.click()
    dispose()
    expect(takePending()).toEqual([a])
  })
  it('Clear resets the selection and the handoff slot', () => {
    choose([pdf()])
    ;[...main.querySelectorAll('button')].find(b => b.textContent === 'Clear')!.click()
    expect(main.querySelector('.suggest')!.children).toHaveLength(0)
    expect(takePending()).toEqual([])
  })
  it('leaving without choosing a tool leaves nothing in the handoff slot', () => {
    choose([pdf()])
    dispose()
    expect(takePending()).toEqual([])
    mount() // keep afterEach symmetrical
  })
  it('a file dropped anywhere on the window is taken, and not navigated to', () => {
    const e = dropOnWindow([pdf()])
    expect(e.defaultPrevented).toBe(true)
    expect(suggestions()).toContain('Split PDF')
  })
  it('drops on the dropzone itself are handled once', () => {
    const el = main.querySelector('label.drop')!
    const e = new Event('drop', { bubbles: true, cancelable: true })
    Object.defineProperty(e, 'dataTransfer', { value: { types: ['Files'], files: [pdf('a.pdf'), pdf('b.pdf')] } })
    el.dispatchEvent(e)
    expect(suggestions()).toEqual(['Merge these 2 PDFs', 'Organise pages', 'Interleave PDFs', 'Compare PDFs', 'Submission-ready PDF', 'PDF workflows', 'Search across PDFs'])
  })
  it('removes the window drop handler on dispose', () => {
    dispose()
    const e = dropOnWindow([pdf()])
    expect(e.defaultPrevented).toBe(false)
    mount()
  })
})

describe('home suggestions', () => {
  it('for one PDF leads with a short set and keeps the rest under "More tools"', () => {
    choose([pdf()])
    const lead = [...main.querySelectorAll('.suggest > .suggest-list a')].map(a => a.textContent)
    expect(lead).toEqual(['Split PDF', 'Compress PDF', 'Make searchable', 'Add password'])
    const more = main.querySelector('details.more-tools')!
    expect(more.querySelector('summary')!.textContent).toBe('More tools')
    expect(more.querySelectorAll('a')).toHaveLength(TOOLS.filter(t => t.accept !== 'image' && t.minFiles === 1).length - 4)
  })
  it('for several PDFs offers the single-file tools on the first file, by name', () => {
    choose([pdf('first.pdf'), pdf('second.pdf')])
    expect(main.querySelector('.suggest')!.textContent).toMatch(/just one file, first\.pdf/)
    const only = [...main.querySelectorAll<HTMLAnchorElement>('.first-only a')]
    expect(only.map(a => a.textContent)).toEqual(['Split PDF', 'Extract pages', 'PDF to images'])
    only[0]!.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, button: 0 }))
    expect(takePending().map(f => f.name)).toEqual(['first.pdf'])
    // The batch tools get every file.
    const each = [...main.querySelectorAll<HTMLAnchorElement>('.each-file a')]
    expect(each.map(a => a.textContent)).toEqual(TOOLS.filter(t => t.batch).map(t => t.title))
    each[0]!.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, button: 0 }))
    expect(takePending().map(f => f.name)).toEqual(['first.pdf', 'second.pdf'])
  })
  it('warns about a very large selection before any tool is chosen', () => {
    const big = new File(['x'], 'big.pdf', { type: 'application/pdf' })
    Object.defineProperty(big, 'size', { value: 300 * 1024 * 1024 })
    choose([big])
    expect(main.querySelector('.suggest .notice')!.textContent).toMatch(/300 MB/)
  })
  it('keeps image tools available when a mixed selection exceeds the PDF image limit', () => {
    const images = Array<File>(301).fill(png())
    choose([...images, pdf()])
    expect(main.querySelector('.suggest .notice')!.textContent).toMatch(/300 images/)
    expect(suggestions()).toEqual([])
    expect(main.querySelector('.suggest a[href="#/exam-pack"]')).not.toBeNull()
    choose([...images.slice(1), pdf()])
    expect(suggestions()).toContain('Submission-ready PDF')
    expect(main.querySelector('.suggest .notice')).toBeNull()
  })
})

describe('editing the home selection', () => {
  const add = () => main.querySelector<HTMLButtonElement>('.add-btn')!
  function addPicker() {
    add().click()
    return main.querySelector<HTMLInputElement>('.prompt-drop input[type="file"][hidden]')!
  }
  async function expand() {
    const details = main.querySelector<HTMLDetailsElement>('.drop-selection details')!
    const opened = new Promise(resolve => details.addEventListener('toggle', resolve, { once: true }))
    details.querySelector('summary')!.click()
    await opened
    return details
  }
  const action = (index: number, act: string) =>
    main.querySelectorAll<HTMLButtonElement>(`.drop-selection button[data-act="${act}"]`)[index]!
  const meta = () => main.querySelector('.drop-selection .drop-meta')!.textContent
  const announcement = () => main.querySelector('[role="status"][aria-live="polite"]')!.textContent

  it('appends in picker order and edits individual occurrences even when names or File objects repeat', async () => {
    const first = pdf('same.pdf'), second = pdf('same.pdf'), last = pdf('last.pdf')
    choose([first])
    expect(main.querySelector('.drop-selection details')).toBeNull()
    expect(add().hidden).toBe(false)
    choose([second, first, last], addPicker())
    expect(meta()).toBe('4 files selected · 16 B')
    expect(main.querySelector('.drop-selection li')).toBeNull()
    const details = await expand()
    expect(action(0, 'remove').getAttribute('aria-label')).not.toBe(action(1, 'remove').getAttribute('aria-label'))
    action(0, 'up').click()
    action(3, 'down').click()
    action(1, 'up').click()
    expect(document.activeElement).toBe(action(0, 'up'))
    expect(announcement()).toMatch(/position 1 of 4/)
    action(1, 'remove').click()
    expect(document.activeElement).toBe(action(1, 'remove'))
    expect(meta()).toBe('3 files selected · 12 B')
    expect(details.open).toBe(true)
    main.querySelector<HTMLAnchorElement>('.tools a[href="#/merge"]')!.click()
    const pending = takePending()
    expect(pending).toHaveLength(3)
    expect(pending[0]).toBe(second)
    expect(pending[1]).toBe(first)
    expect(pending[2]).toBe(last)
    action(2, 'remove').click()
    expect(document.activeElement).toBe(action(1, 'remove'))
    expect(suggestions()).toContain('Compare PDFs')
    action(1, 'remove').click()
    expect(meta()).toBe('1 file selected · 4 B')
    expect(main.querySelector('.drop-selection details')).toBeNull()
    expect(document.activeElement).toBe(main.querySelector('.clear-btn'))
    expect(suggestions()).toContain('Split PDF')
    main.querySelector<HTMLButtonElement>('.clear-btn')!.click()
    expect(add().hidden).toBe(true)
    expect(document.activeElement).toBe(main.querySelector('.drop input'))
  })

  it('recomputes warnings, matches and handoff order from metadata alone, including when adding to an open batch', async () => {
    const read = vi.fn()
    const big = Object.assign(new File(['x'], 'notes.txt'), { arrayBuffer: read, bytes: read, slice: read, stream: read, text: read })
    Object.defineProperty(big, 'size', { value: 300 * 1024 * 1024 })
    choose([pdf('a.pdf'), png()])
    await expand()
    choose([big, pdf('b.pdf')], addPicker())
    action(0, 'down').click()
    action(1, 'down').click()
    expect(main.querySelector('.suggest .notice')!.textContent).toContain('300 MB')
    expect(main.querySelector('.suggest')!.textContent).toContain('1 file skipped')
    main.querySelector<HTMLAnchorElement>('.suggest a[href="#/submission"]')!.click()
    expect(takePending().map(f => f.name)).toEqual(['a.png', 'a.pdf', 'b.pdf'])
    main.querySelector<HTMLAnchorElement>('.categories a[href="#/pdf"]')!.click()
    expect(takePending().map(f => f.name)).toEqual(['a.png', 'notes.txt', 'a.pdf', 'b.pdf'])
    action(1, 'remove').click()
    expect(meta()).toBe('3 files selected · 9 B')
    expect(main.querySelector('.suggest .notice')).toBeNull()
    expect(main.querySelector('.suggest')!.textContent).not.toContain('skipped')
    action(0, 'remove').click()
    action(0, 'down').click()
    expect(main.querySelector('.suggest')!.textContent).toContain('just one file, b.pdf')
    main.querySelector<HTMLAnchorElement>('.first-only a')!.click()
    expect(takePending().map(f => f.name)).toEqual(['b.pdf'])
    main.querySelector<HTMLAnchorElement>('.suggest a[href="#/zip"]')!.click()
    expect(takePending().map(f => f.name)).toEqual(['b.pdf', 'a.pdf'])
    expect(read).not.toHaveBeenCalled()
  })

  it('leaves an open batch intact on cancellation and never turns Replace or a drop into Add', async () => {
    choose([pdf(), png()])
    const details = await expand()
    addPicker().dispatchEvent(new Event('cancel'))
    choose([], addPicker())
    choose([])
    expect(details.open).toBe(true)
    expect(meta()).toBe('2 files selected · 5 B')
    choose([pdf('new.pdf')])
    expect(meta()).toBe('1 file selected · 4 B')
    addPicker().dispatchEvent(new Event('cancel'))
    dropOnWindow([png()])
    expect(meta()).toBe('1 file selected · 1 B')
    expect(main.querySelector('.suggest a[href="#/passport"]')).not.toBeNull()
  })

  it('keeps Add files out of pasted drafts and preserves the draft when the picker is cancelled', () => {
    expect(add().hidden).toBe(true)
    main.querySelector<HTMLButtonElement>('.paste-toggle')!.click()
    const input = main.querySelector('textarea')!
    input.value = '# Draft'
    input.dispatchEvent(new Event('input'))
    choose([])
    expect(add().hidden).toBe(true)
    expect(input.value).toBe('# Draft')
    expect(main.querySelector('.drop-name')!.textContent).toBe('Text ready')
    expect(main.querySelector('.suggest a')!.getAttribute('href')).toBe('#/markdown')
    choose([pdf()])
    expect(input.value).toBe('')
    expect(add().hidden).toBe(false)
  })
})

describe('handoff clicks', () => {
  const click = (a: Element, init: MouseEventInit = {}) => a.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, button: 0, ...init }))
  const chip = (text: string) => [...main.querySelectorAll<HTMLAnchorElement>('a.chip')].find(a => a.textContent === text)!
  it('a modified click on a suggestion does not leave the files in the slot', () => {
    choose([pdf()])
    click(chip('Rotate pages'), { ctrlKey: true })
    expect(takePending()).toEqual([])
    click(chip('Rotate pages'), { button: 1 })
    expect(takePending()).toEqual([])
  })
  it('a plain click carries the files', () => {
    choose([pdf()])
    click(chip('Rotate pages'))
    expect(takePending()).toHaveLength(1)
  })
  it('directory search carries the files to tools of the same kind only', () => {
    choose([pdf()])
    const search = main.querySelector<HTMLInputElement>('input[type=search]')!
    search.value = 'PDF'
    search.dispatchEvent(new Event('input'))
    const dirChip = [...main.querySelectorAll<HTMLAnchorElement>('.tools a.chip')]
    click(dirChip.find(a => a.textContent === 'Compress PDF')!)
    expect(takePending()).toHaveLength(1)
    choose([pdf()])
    click(dirChip.find(a => a.textContent === 'Images to PDF')!)
    expect(takePending()).toEqual([])
  })
  it('nothing is carried when no file was chosen', () => {
    click([...main.querySelectorAll<HTMLAnchorElement>('.tools a.chip')][0]!)
    expect(takePending()).toEqual([])
  })
})

describe('footer and header', () => {
  it('footer credit links open in a new tab safely, to the right places', () => {
    const links = [...document.querySelectorAll<HTMLAnchorElement>('footer a[target="_blank"]')]
    expect(links.map(a => a.getAttribute('href'))).toEqual(['https://amanverasia.com/', 'https://github.com/amanverasia', 'https://estudely.com', 'https://estudely.com/tools/', 'https://estudely.com/about/', '/third-party-notices.txt'])
    for (const a of links) expect(a.getAttribute('rel')).toBe('noopener noreferrer')
    expect(document.querySelector('footer .credit p')!.textContent).toBe('made by Aman Verasia · GitHub')
    expect([...document.querySelectorAll('footer a')].map(a => a.getAttribute('href'))).toContain('#/about')
  })
  it('does not link to estudely.com from the header', () => {
    expect(document.querySelector('header a[href*="estudely.com"]')).toBeNull()
    expect(document.querySelector('header h1')).toBeNull()
  })
  it('about has one h1 and the same credit line', () => {
    dispose(); dispose = () => {}
    aboutView(main)
    expect(document.querySelectorAll('h1')).toHaveLength(1)
    expect(main.querySelector('.credit')!.textContent).toBe(document.querySelector('footer .credit')!.textContent)
  })
})
