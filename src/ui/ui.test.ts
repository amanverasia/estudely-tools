// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { localizeView } from '../i18n/view'
import { Task, type InputFile, type OutputFile } from '../job/task'
import { takePending } from '../lib/handoff'
import { dropzone } from './dropzone'
import { fileList } from './file-list'
import { results } from './results'
import { statusRegion } from './status'
import { pageGrid } from './page-grid'
import { pageSelect } from './page-select'
import { radioField } from './fields'
import { renderThumbnail } from '../lib/render'

vi.mock('../lib/render', () => ({
  openPdf: vi.fn(async () => ({ numPages: 3, loadingTask: { destroy: vi.fn() } })),
  renderThumbnail: vi.fn(async () => new Blob(['x'])),
}))

const file = (id: string, name: string): InputFile => ({ id, name, size: 10, type: 'application/pdf', bytes: new Uint8Array(1) })

beforeEach(() => {
  vi.stubGlobal('URL', { ...URL, createObjectURL: () => 'blob:t', revokeObjectURL: () => {} })
})
afterEach(() => { document.body.replaceChildren(); vi.unstubAllGlobals() })

describe('fileList', () => {
  it('a move past either end is a no-op and does not report a change', () => {
    const onChange = vi.fn()
    const task = new Task()
    task.inputs.push(...['a', 'b'].map(n => ({ id: n, name: n, size: 1, type: 'x', bytes: new Uint8Array() })))
    const list = fileList(task, { reorderable: true, onChange })
    list.el.querySelector<HTMLButtonElement>('button[data-act="up"]')!.click()
    ;[...list.el.querySelectorAll<HTMLButtonElement>('button[data-act="down"]')].pop()!.click()
    expect(onChange).not.toHaveBeenCalled()
    expect(task.inputs.map(f => f.id)).toEqual(['a', 'b'])
  })
  it('move buttons reorder inputs and keep focus on the moved row button', () => {
    const task = new Task()
    task.inputs = [file('a', 'a.pdf'), file('b', 'b.pdf')]
    const onChange = vi.fn()
    const fl = fileList(task, { reorderable: true, onChange })
    document.body.append(fl.el)
    fl.el.querySelector<HTMLButtonElement>('button[aria-label="Move a.pdf down"]')!.click()
    expect(task.inputs.map(f => f.id)).toEqual(['b', 'a'])
    expect(onChange).toHaveBeenCalled()
    expect(document.activeElement?.getAttribute('aria-label')).toBe('Move a.pdf down')
    fl.el.querySelector<HTMLButtonElement>('button[aria-label="Move a.pdf up"]')!.click()
    expect(task.inputs.map(f => f.id)).toEqual(['a', 'b'])
    expect(document.activeElement?.getAttribute('aria-label')).toBe('Move a.pdf up')
  })
  it('keeps duplicate picks distinct, including after intake, translation, a lock and repeated moves', async () => {
    const task = new Task()
    const first = file('a', 'Run 123.pdf')
    task.inputs = [first, file('b', first.name)]
    const onChange = vi.fn()
    const list = fileList(task, { reorderable: true, onChange })
    document.body.append(list.el)
    const row = list.el.firstElementChild!
    const down = row.querySelector<HTMLButtonElement>('[data-act=down]')!
    const view = localizeView(list.el)
    const lang = document.documentElement.lang
    try {
      document.documentElement.lang = 'gu'
      view.refresh()
      list.setLocked(true)
      await Promise.resolve()
      expect(down.disabled).toBe(true)
      expect(down.title).toBe('કામ ચાલુ હોય ત્યારે ઉપલબ્ધ નથી')
      first.pageCount = 1
      task.inputs.push({ ...file('c', 'new.pdf'), pageCount: 3 })
      list.render()
      expect(list.el.querySelector('button:enabled')).toBeNull()
      list.setLocked(false)
      down.click(); down.click(); down.click() // last move is now at the edge
      await Promise.resolve()
      expect(task.inputs.map(f => f.id)).toEqual(['b', 'c', 'a'])
      expect(onChange).toHaveBeenCalledTimes(2)
      expect(list.el.lastElementChild).toBe(row)
      expect(document.activeElement).toBe(down)
      expect(down.hasAttribute('title')).toBe(false)
      expect(down.getAttribute('aria-label')).toBe('Run 123.pdf નીચે ખસેડો')
      expect(row.querySelector('.meta')!.textContent).toContain('૧ પાનું')
      expect(list.el.children[1]!.querySelector('.meta')!.textContent).toContain('૩ પાનાં')
      document.documentElement.lang = 'en'
      view.refresh()
      expect(down.getAttribute('aria-label')).toBe('Move Run 123.pdf down')
      expect(row.querySelector('.meta')!.textContent).toBe('10 B · 1 page')
    } finally { view.dispose(); document.documentElement.lang = lang }
  })
  it('only claims internal drops, cancels stale drags and focuses adjacent Remove buttons', () => {
    const task = new Task()
    task.inputs = ['a', 'b', 'c'].map(id => file(id, id))
    const onChange = vi.fn()
    const list = fileList(task, { reorderable: true, onChange })
    document.body.append(list.el)
    const row = (id: string) => list.el.querySelector<HTMLLIElement>(`[data-id="${id}"]`)!
    const send = (el: Element, type: string, external = false) => {
      const event = new Event(type, { bubbles: true, cancelable: true })
      if (external) Object.defineProperty(event, 'dataTransfer', { value: { types: ['Files'] } })
      el.dispatchEvent(event)
      return event.defaultPrevented
    }
    const target = row('c').querySelector('.name')!
    send(row('a'), 'dragstart')
    send(row('a'), 'dragend')
    expect(send(target, 'drop')).toBe(false)
    send(row('a'), 'dragstart')
    expect(send(target, 'drop', true)).toBe(false)
    send(row('a'), 'dragstart')
    list.setLocked(true)
    expect(row('a').draggable).toBe(false)
    expect(send(target, 'drop', true)).toBe(false)
    list.setLocked(false)
    expect(send(target, 'drop')).toBe(false)
    expect(onChange).not.toHaveBeenCalled()
    send(row('a'), 'dragstart')
    expect(send(target, 'dragover')).toBe(true)
    expect(send(target, 'drop')).toBe(true)
    expect(task.inputs.map(f => f.id)).toEqual(['b', 'c', 'a'])
    expect(list.el.lastElementChild).toBe(row('a'))
    const remove = (id: string) => row(id).querySelector<HTMLButtonElement>('[data-act=remove]')!
    const middle = remove('c')
    remove('a').click()
    expect(document.activeElement).toBe(middle)
    remove('b').click()
    expect(document.activeElement).toBe(middle)
    expect(task.inputs.map(f => f.id)).toEqual(['c'])
    expect(onChange).toHaveBeenCalledTimes(3)
  })
  it('shows no move buttons when not reorderable', () => {
    const task = new Task(); task.inputs = [file('a', 'a.pdf')]
    const fl = fileList(task, { reorderable: false, onChange: () => {} })
    expect(fl.el.querySelectorAll('button')).toHaveLength(1)
  })
})

describe('statusRegion', () => {
  it('is a polite status region and toggles data-state', () => {
    const s = statusRegion()
    const p = s.el.querySelector('[role="status"]')!
    expect(p.getAttribute('aria-live')).toBe('polite')
    expect(p.getAttribute('data-state')).toBe('idle')
    s.busy('Working…', 1, 4); expect(p.getAttribute('data-state')).toBe('busy')
    expect(s.el.querySelector('progress')!.hidden).toBe(false)
    s.done('ok'); expect(p.getAttribute('data-state')).toBe('done'); expect(s.el.querySelector('progress')!.hidden).toBe(true)
    s.error('bad'); expect(p.getAttribute('data-state')).toBe('error'); expect(p.textContent).toBe('bad')
  })
})

describe('dropzone', () => {
  it('skips non-PDF files and reports a count without the name', () => {
    const status = { error: vi.fn() }
    const onFiles = vi.fn()
    const dz = dropzone({ accept: 'pdf', multiple: true, onFiles, status })
    expect(dz.el.textContent).toContain('Select files')
    const good = new File(['%PDF'], 'ok.pdf', { type: 'application/pdf' })
    const bad = new File(['hi'], 'secret-notes.txt', { type: 'text/plain' })
    Object.defineProperty(dz.input, 'files', { value: [good, bad], configurable: true })
    dz.input.dispatchEvent(new Event('change'))
    expect(onFiles).toHaveBeenCalledWith([good])
    expect(status.error).toHaveBeenCalledWith(expect.stringContaining('1 file skipped'))
    expect(status.error.mock.calls[0]![0]).not.toContain('secret')
  })
})

describe('results', () => {
  const options = () => ({ source: 'split' as const, signal: new AbortController().signal })
  it('renders download links and a zip button for 2+ outputs', async () => {
    const outs: OutputFile[] = [1, 2].map(n => ({ name: `o${n}.pdf`, type: 'application/pdf', size: 3, blob: new Blob([new Uint8Array(3)]), url: `blob:${n}` }))
    const ac = new AbortController()
    const revoke = vi.spyOn(URL, 'revokeObjectURL')
    const r = results(outs, { source: 'split', signal: ac.signal })
    document.body.append(r.el)
    const links = r.el.querySelectorAll('a.download')
    expect(links).toHaveLength(2)
    links.forEach(a => expect(a.hasAttribute('download')).toBe(true))
    const zip = [...r.el.querySelectorAll('button')].find(b => b.textContent === 'Download all (.zip)')!
    expect(zip).toBeTruthy()
    const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {})
    zip.click()
    await vi.waitFor(() => expect(click).toHaveBeenCalledTimes(1))
    expect(revoke).not.toHaveBeenCalled()
    ac.abort()
    expect(revoke).toHaveBeenCalledWith('blob:t')
    click.mockRestore()
  })
  it('a zip that cannot be built is reported, with no file names, and the button works again', async () => {
    const bad = { name: 'secret.pdf', type: 'application/pdf', size: 3, blob: { arrayBuffer: () => Promise.reject(new RangeError('Array buffer allocation failed')) } as unknown as Blob, url: 'blob:1' }
    const outs: OutputFile[] = [bad, { ...bad, name: 'b.pdf', url: 'blob:2' }]
    const r = results(outs, options())
    const error = r.el.querySelector('.zip-error[aria-live="polite"]')!
    const zip = [...r.el.querySelectorAll('button')].find(b => b.textContent === 'Download all (.zip)')!
    zip.click()
    await vi.waitFor(() => expect(error.textContent).toMatch(/one by one/))
    expect(error.textContent).not.toMatch(/secret/)
    expect(zip.hasAttribute('aria-disabled')).toBe(false)
  })
  it('after the zip is built the button is relabelled and a second tap saves it at once', async () => {
    const outs: OutputFile[] = [1, 2].map(n => ({ name: `o${n}.pdf`, type: 'application/pdf', size: 3, blob: new Blob([new Uint8Array(3)]), url: `blob:${n}` }))
    const r = results(outs, options())
    const zip = [...r.el.querySelectorAll('button')].find(b => b.textContent === 'Download all (.zip)')!
    const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {})
    zip.click()
    await vi.waitFor(() => expect(zip.textContent).toBe('Save the zip'))
    zip.click() // no await in this path: it is the same turn as the tap
    expect(click).toHaveBeenCalledTimes(2)
    click.mockRestore()
  })
  it('offers "Use in another tool" links that carry the result, marked so leaving needs no question', () => {
    const out: OutputFile = { name: 'a.pdf', type: 'application/pdf', size: 1, blob: new Blob([new Uint8Array(1)]), url: 'blob:1' }
    const r = results([out], options())
    expect(r.el.querySelector('.use-in h3')!.textContent).toBe('Use in another tool')
    const a = r.el.querySelector<HTMLAnchorElement>('.use-in > ul a')!
    expect(a.getAttribute('href')).toBe('#/compress')
    expect(a.dataset.handoff).toBe('true')
    a.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, metaKey: true }))
    expect(takePending()).toEqual([])
    a.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }))
    expect(takePending().map(f => f.name)).toEqual(['a.pdf'])
  })
  it('has no zip button for a single output', () => {
    const withNote = results([{ name: 'a.pdf', type: 'application/pdf', size: 1, blob: new Blob([new Uint8Array(1)]), url: 'blob:1' }], { ...options(), notes: ['Page 1 was reduced.'] })
    expect(withNote.el.querySelector('p.notice')!.textContent).toBe('Page 1 was reduced.')
    expect(withNote.el.querySelector('.result-batch')).toBeNull()
    expect(withNote.el.querySelector('input[type=checkbox]')).toBeNull()
  })
})

describe('pageGrid', () => {
  it('supports select mode with a known page count and revokes on abort', async () => {
    const revoke = vi.fn()
    vi.stubGlobal('URL', { ...URL, createObjectURL: () => 'blob:t', revokeObjectURL: revoke })
    const ac = new AbortController()
    const g = pageGrid({ ...file('a', 'a.pdf'), pageCount: 3 }, { mode: 'select', signal: ac.signal })
    document.body.append(g.el)
    const opts = g.el.querySelectorAll<HTMLElement>('[role="option"]')
    expect(opts).toHaveLength(3)
    opts[1]!.click()
    expect(g.selected()).toEqual([1])
    expect(opts[1]!.getAttribute('aria-selected')).toBe('true')
    await vi.waitFor(() => expect(g.el.querySelectorAll('img')).toHaveLength(3))
    ac.abort()
    expect(revoke).toHaveBeenCalledTimes(3)
  })
  it('lets keyboard users pass the whole picker in one tab or select non-adjacent pages', () => {
    const g = pageGrid({ ...file('a', 'a.pdf'), pageCount: 12 }, { mode: 'select', signal: new AbortController().signal })
    document.body.append(g.el)
    const options = [...g.el.querySelectorAll<HTMLElement>('[role="option"]')]
    const key = (key: string) => document.activeElement!.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }))
    options[0]!.focus()
    key('ArrowDown')
    key(' ')
    key('End')
    key('Enter')
    expect(g.selected()).toEqual([1, 11])
    expect(options.filter(option => option.tabIndex === 0)).toEqual([options[11]])
    key('Home')
    expect(document.activeElement).toBe(options[0])
    expect(g.selected()).toEqual([1, 11])
    g.destroy()
  })
  it('order mode moves pages with buttons', () => {
    const g = pageGrid({ ...file('a', 'a.pdf'), pageCount: 3 }, { mode: 'order', signal: new AbortController().signal })
    document.body.append(g.el)
    g.el.querySelector<HTMLButtonElement>('li[data-page="0"] button[data-act="later"]')!.click()
    expect(g.order()).toEqual([1, 0, 2])
  })
  it('order mode has one tab stop, moves between cards with the arrow keys, and disables the ends', () => {
    const g = pageGrid({ ...file('a', 'a.pdf'), pageCount: 4 }, { mode: 'order', signal: new AbortController().signal })
    document.body.append(g.el)
    const tabbable = () => [...g.el.querySelectorAll<HTMLButtonElement>('button')].filter(b => b.tabIndex === 0 && !b.disabled).map(b => b.getAttribute('aria-label'))
    expect(tabbable()).toEqual(['Move later: page 1']) // the first card's Move earlier is off
    expect(g.el.querySelector<HTMLButtonElement>('li[data-page="0"] button[data-act="earlier"]')!.disabled).toBe(true)
    expect(g.el.querySelector<HTMLButtonElement>('li[data-page="3"] button[data-act="later"]')!.disabled).toBe(true)
    const key = (el: Element, k: string) => el.dispatchEvent(new KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true }))
    const first = g.el.querySelector<HTMLButtonElement>('li[data-page="0"] button[data-act="later"]')!
    first.focus()
    key(first, 'ArrowDown')
    expect(document.activeElement!.getAttribute('aria-label')).toBe('Move earlier: page 2')
    expect(tabbable()).toEqual(['Move earlier: page 2', 'Move later: page 2'])
    key(document.activeElement!, 'End')
    expect(document.activeElement!.getAttribute('aria-label')).toBe('Move earlier: page 4')
    key(document.activeElement!, 'Home')
    expect(document.activeElement!.getAttribute('aria-label')).toBe('Move later: page 1')
  })
  it('order mode: moving a page to the end leaves focus on a button that still works', () => {
    const g = pageGrid({ ...file('a', 'a.pdf'), pageCount: 2 }, { mode: 'order', signal: new AbortController().signal })
    document.body.append(g.el)
    const later = g.el.querySelector<HTMLButtonElement>('li[data-page="0"] button[data-act="later"]')!
    later.focus(); later.click()
    expect(g.order()).toEqual([1, 0])
    expect(document.activeElement!.getAttribute('aria-label')).toBe('Move earlier: page 1')
  })
  it('order mode drag: dropping on the next card swaps them, downward drops take the target slot, a cancelled drag stays inert', () => {
    const drag = (g: ReturnType<typeof pageGrid>, from: number, to: number) => {
      const cell = (n: number) => g.el.querySelector<HTMLElement>(`li[data-page="${n}"]`)!
      const observer = new MutationObserver(() => {})
      observer.observe(g.el.querySelector('ul')!, { childList: true })
      cell(from).dispatchEvent(new Event('dragstart', { bubbles: true }))
      cell(to).dispatchEvent(new Event('drop', { bubbles: true, cancelable: true }))
      const changes = observer.takeRecords()
      observer.disconnect()
      expect(changes.flatMap(r => [...r.removedNodes])).toEqual([cell(from)])
      expect([...g.el.querySelectorAll('li')].map(li => Number(li.dataset.page))).toEqual(g.order())
    }
    const mk = () => { const g = pageGrid({ ...file('a', 'a.pdf'), pageCount: 4 }, { mode: 'order', signal: new AbortController().signal }); document.body.append(g.el); return g }
    let g = mk(); drag(g, 0, 1); expect(g.order()).toEqual([1, 0, 2, 3])
    g = mk()
    g.el.querySelector<HTMLButtonElement>('[data-page="1"] [data-act="earlier"]')!.focus()
    drag(g, 0, 3)
    expect(g.order()).toEqual([1, 2, 3, 0])
    expect(document.activeElement!.getAttribute('aria-label')).toBe('Move later: page 2')
    expect([...g.el.querySelectorAll('button:disabled')].map(b => b.getAttribute('aria-label'))).toEqual(['Move earlier: page 2', 'Move later: page 1'])
    g = mk(); drag(g, 3, 0); expect(g.order()).toEqual([3, 0, 1, 2])
    g = mk()
    g.el.querySelector<HTMLElement>('li[data-page="0"]')!.dispatchEvent(new Event('dragstart', { bubbles: true }))
    g.el.querySelector<HTMLElement>('li[data-page="0"]')!.dispatchEvent(new Event('dragend', { bubbles: true }))
    const drop = new Event('drop', { bubbles: true, cancelable: true })
    g.el.querySelector<HTMLElement>('li[data-page="2"]')!.dispatchEvent(drop)
    expect(drop.defaultPrevented).toBe(false)
    expect(g.order()).toEqual([0, 1, 2, 3])
  })
  it('has a cell for every page of a 500-page file (no cap) and renders only the visible ones', async () => {
    const seen: { cb: IntersectionObserverCallback; els: Element[] } = { cb: () => {}, els: [] }
    vi.stubGlobal('IntersectionObserver', class {
      constructor(cb: IntersectionObserverCallback) { seen.cb = cb }
      observe(el: Element) { seen.els.push(el) }
      unobserve() {}
      disconnect() {}
    })
    vi.mocked(renderThumbnail).mockClear()
    const ac = new AbortController()
    const g = pageGrid({ ...file('a', 'a.pdf'), pageCount: 500 }, { mode: 'select', signal: ac.signal })
    document.body.append(g.el)
    expect(g.el.querySelectorAll('li')).toHaveLength(500)
    expect(g.el.querySelector('.notice')).toBeNull()
    await new Promise(r => setTimeout(r, 10))
    expect(renderThumbnail).not.toHaveBeenCalled() // nothing visible yet
    const entry = (i: number, on: boolean) => ({ target: seen.els[i]!, isIntersecting: on }) as unknown as IntersectionObserverEntry
    seen.cb([entry(498, true), entry(499, true)], {} as IntersectionObserver)
    await vi.waitFor(() => expect(g.el.querySelectorAll('img')).toHaveLength(2))
    expect(vi.mocked(renderThumbnail).mock.calls.map(c => c[1])).toEqual([498, 499])
    expect(g.el.querySelector('li[data-page="499"] img')).not.toBeNull()
    expect(g.order()).toHaveLength(500)
    ac.abort()
  })
})

describe('pageSelect', () => {
  const mk = (pages: number, value?: string) => {
    const s = pageSelect({ ...file('a', 'a.pdf'), pageCount: pages }, { label: 'Pages', value, hint: 'h', signal: new AbortController().signal })
    document.body.append(s.el)
    return { s, input: s.el.querySelector<HTMLInputElement>('input[type="text"]')!, cell: (n: number) => s.el.querySelector<HTMLElement>(`li[data-page="${n}"]`)! }
  }
  it('clicking pages writes the list into the field, and typing a list selects the pages', () => {
    const { s, input, cell } = mk(6)
    cell(1).click(); cell(2).click(); cell(4).click()
    expect(input.value).toBe('2-3, 5')
    expect(s.get()).toBe('2-3, 5')
    expect(s.el.querySelector('[aria-live]')!.textContent).toBe('3 of 6 pages selected')
    input.value = '1, 6'; input.dispatchEvent(new Event('input'))
    expect([0, 1, 2, 3, 4, 5].filter(n => cell(n).getAttribute('aria-selected') === 'true')).toEqual([0, 5])
    input.value = '1,,'; input.dispatchEvent(new Event('input')) // half-typed: left alone
    expect(cell(0).getAttribute('aria-selected')).toBe('true')
  })
  it('emptying the selection leaves it empty', () => {
    const { input, cell } = mk(3, 'all')
    expect(cell(0).getAttribute('aria-selected')).toBe('true')
    cell(0).click(); expect(input.value).toBe('2-3')
    cell(1).click(); cell(2).click(); expect(input.value).toBe('')
  })
  it('a very long document gets only the field', () => {
    const { s } = mk(400)
    expect(s.el.querySelector('.page-grid')).toBeNull()
    expect(s.el.querySelector('input[type="text"]')).not.toBeNull()
  })
})

describe('radioField', () => {
  it('is a labelled fieldset of radios, one checked, no <select>', () => {
    const f = radioField('Colour', [['a', 'Alpha'], ['b', 'Beta']], 'b', 'hint text')
    expect(f.el.tagName).toBe('FIELDSET')
    expect(f.el.querySelector('legend')!.textContent).toBe('Colour')
    expect(f.el.querySelector('select')).toBeNull()
    expect(f.get()).toBe('b')
    const cb = vi.fn(); f.onChange(cb)
    const a = f.el.querySelector<HTMLInputElement>('input[value="a"]')!
    a.checked = true; a.dispatchEvent(new Event('change', { bubbles: true }))
    expect(f.get()).toBe('a'); expect(cb).toHaveBeenCalled()
    f.set('b'); expect(f.get()).toBe('b')
    expect(f.el.getAttribute('aria-describedby')).toBeTruthy()
  })
})
