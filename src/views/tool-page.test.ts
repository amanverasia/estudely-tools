// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import protect from '../tools/defs/protect'
import type { ToolMeta, WorkerFormTool } from '../tools/types'

const h = vi.hoisted(() => ({ dispose: vi.fn(), runSignal: null as AbortSignal | null, hang: false, loadError: null as Error | null, pages: 1, keepForm: false, forms: 0, signed: false, ops: [] as string[], failPages: 0 }))
const gates = vi.hoisted(() => ({ warm: undefined as Promise<void> | undefined, read: undefined as Promise<void> | undefined }))
const batch = vi.hoisted(() => ({ tool: undefined as WorkerFormTool | undefined }))

vi.mock('../job/ops-client', () => ({
  OpsClient: class {
    warm = async () => gates.warm
    run = async (op: string, args: unknown[] = []) => {
      h.ops.push(op)
      if (op === 'readPdf' && gates.read) await gates.read
      if ((op === 'pageCount' || op === 'readPdf') && h.failPages > 0) { h.failPages--; throw Object.assign(new Error('x'), { name: 'CorruptPdfError' }) }
      if (op === 'readPdf') return h.pages === 0 ? { pageCount: 0, safety: { signed: h.signed }, bytes: args[0] } : { pageCount: h.pages, safety: { signed: h.signed }, bytes: args[0] }
      return op === 'inspectPdf' ? { signed: h.signed } : op === 'stripInfo' ? new Uint8Array([7]) : h.pages }
    dispose = h.dispose
  },
}))
vi.mock('../tools/registry', async importOriginal => ({
  ...await importOriginal<typeof import('../tools/registry')>(),
  nextTools: () => [],
  loadTool: async () => {
    if (h.loadError) throw h.loadError
    if (batch.tool) return batch.tool
    return {
    keepForm: h.keepForm,
    form: () => { h.forms++; return { el: document.createElement('div'), read: () => ({}) } },
    run: (ctx: { signal: AbortSignal }) => {
      h.runSignal = ctx.signal
      if (h.hang) return new Promise(() => {})
      return Promise.resolve([1, 2].map(n => ({ name: `o${n}.pdf`, type: 'application/pdf', bytes: new Uint8Array(2) })))
    },
  }
  },
}))

import { toolPage } from './tool-page'
import { clearPending, setPending, takePending } from '../lib/handoff'

const meta: ToolMeta = { id: 'merge', title: 'Merge PDFs', blurb: 'b', group: 'Organise', accept: 'pdf', multiple: true, minFiles: 1, warm: ['pdf'], needsPageCount: false, batch: false }
let created: string[], revoked: string[]

beforeEach(() => {
  created = []; revoked = []; h.dispose.mockClear(); h.hang = false; h.runSignal = null; h.loadError = null; h.pages = 1; h.keepForm = false; h.forms = 0; h.signed = false; h.ops = []; h.failPages = 0
  let n = 0
  vi.stubGlobal('URL', { ...URL, createObjectURL: () => { const u = `blob:${++n}`; created.push(u); return u }, revokeObjectURL: (u: string) => { revoked.push(u) } })
})
afterEach(() => { gates.warm = gates.read = undefined; batch.tool = undefined; document.body.replaceChildren(); vi.unstubAllGlobals() })

async function mount() {
  const root = document.createElement('main'); document.body.append(root)
  const dispose = toolPage(root, meta)
  const input = root.querySelector<HTMLInputElement>('input[type="file"]')!
  Object.defineProperty(input, 'files', { value: [new File(['%PDF'], 'a.pdf', { type: 'application/pdf' })], configurable: true })
  input.dispatchEvent(new Event('change'))
  await vi.waitFor(() => expect(root.querySelector('button.primary')!.closest('.run-row')!.hasAttribute('hidden')).toBe(false))
  await vi.waitFor(() => expect(root.querySelector('.options')!.hasAttribute('hidden')).toBe(false))
  return { root, dispose }
}

const box = (root: HTMLElement, text: RegExp) => [...root.querySelectorAll<HTMLLabelElement>('.extras label')].find(l => text.test(l.textContent!))!

describe('status after the files change', () => {
  const pdfFile = (n: string) => new File(['%PDF'], n, { type: 'application/pdf' })
  const pick = (root: HTMLElement, files: File[]) => {
    const input = root.querySelector<HTMLInputElement>('input[type="file"]')!
    Object.defineProperty(input, 'files', { value: files, configurable: true })
    input.dispatchEvent(new Event('change'))
  }
  const statusText = (root: HTMLElement) => root.querySelector('p.status')!.textContent
  it('says what is selected, and an old "Done" does not survive adding a file', async () => {
    const { root, dispose } = await mount()
    await vi.waitFor(() => expect(statusText(root)).toBe('1 PDF selected.'))
    root.querySelector<HTMLButtonElement>('button.primary')!.click()
    await vi.waitFor(() => expect(statusText(root)).toMatch(/^Done/))
    pick(root, [pdfFile('b.pdf')])
    await vi.waitFor(() => expect(statusText(root)).toBe('2 PDFs selected.'))
    expect(root.querySelector('.results')).toBeNull()
    dispose()
  })
  it('a file chosen after Clear replaces "Cleared"', async () => {
    const { root, dispose } = await mount()
    ;[...root.querySelectorAll('button')].find(b => b.textContent === 'Clear')!.click()
    expect(statusText(root)).toMatch(/^Cleared/)
    pick(root, [pdfFile('c.pdf')])
    await vi.waitFor(() => expect(statusText(root)).toBe('1 PDF selected.'))
    dispose()
  })
  it('a damaged PDF among good ones is reported, and says the others were kept', async () => {
    h.failPages = 1
    const root = document.createElement('main'); document.body.append(root)
    const dispose = toolPage(root, { ...meta, needsPageCount: true })
    await vi.waitFor(() => expect(root.querySelector('input[type="file"]')).not.toBeNull())
    await new Promise(r => setTimeout(r, 0))
    pick(root, [pdfFile('bad.pdf'), pdfFile('good.pdf')])
    await vi.waitFor(() => expect(statusText(root)).toMatch(/couldn't be read as a PDF.*The other files were kept/))
    expect(root.querySelector('p.status')!.getAttribute('data-state')).toBe('error')
    expect(root.querySelectorAll('ul.files li')).toHaveLength(1)
    pick(root, [pdfFile('next.pdf')]) // a later good drop replaces the error
    await vi.waitFor(() => expect(statusText(root)).toBe('2 PDFs selected.'))
    dispose()
  })
  it('checks the combined image count before buffering, without counting PDFs, and allows retry after removal', async () => {
    const root = document.createElement('main'); document.body.append(root)
    const dispose = toolPage(root, { ...meta, id: 'workflows', accept: 'mixed', needsPageCount: true })
    const image = new File(['x'], 'scan.jpg', { type: 'image/jpeg' })
    const read = vi.spyOn(image, 'arrayBuffer')
    const images = Array<File>(300).fill(image)
    pick(root, [...images, image])
    expect(statusText(root)).toContain('300 images')
    expect(read).not.toHaveBeenCalled()
    pick(root, [pdfFile('a.pdf'), ...images])
    await vi.waitFor(() => expect(root.querySelectorAll('ul.files li')).toHaveLength(301))
    expect(read).toHaveBeenCalledTimes(300)
    pick(root, [image])
    expect(statusText(root)).toContain('No files were added')
    expect(read).toHaveBeenCalledTimes(300)
    root.querySelector<HTMLButtonElement>('ul.files li:last-child [data-act=remove]')!.click()
    pick(root, [image])
    await vi.waitFor(() => expect(statusText(root)).toBe('301 files selected.'))
    expect(read).toHaveBeenCalledTimes(301)
    dispose()
  })
  it('files skipped because of their type are a note beside the list, not an error', async () => {
    const root = document.createElement('main'); document.body.append(root)
    const dispose = toolPage(root, meta)
    await vi.waitFor(() => expect(root.querySelector('input[type="file"]')).not.toBeNull())
    await new Promise(r => setTimeout(r, 0))
    pick(root, [new File(['x'], 'pic.png', { type: 'image/png' }), pdfFile('ok.pdf')])
    await vi.waitFor(() => expect(root.querySelectorAll('ul.files li')).toHaveLength(1))
    expect(root.querySelector('p.status')!.getAttribute('data-state')).not.toBe('error')
    expect(root.querySelector('.notice')!.textContent).toMatch(/1 file skipped/)
    dispose()
  })
})

describe('batch tools', () => {
  const pdfFile = (n: string) => new File(['%PDF'], n, { type: 'application/pdf' })
  const fileOut = (value: number) => [{ name: 'same.pdf', type: 'application/pdf', bytes: new Uint8Array([value]) }]

  async function mountBatch(id: ToolMeta['id'] = 'compress') {
    setPending([pdfFile('same.pdf'), pdfFile('same.pdf'), pdfFile('same.pdf')])
    const root = document.createElement('main'); document.body.append(root)
    const dispose = toolPage(root, { ...meta, id, multiple: false, batch: true })
    const button = (name: string) => [...root.querySelectorAll('button')].find(b => b.textContent === name)!
    const links = () => [...root.querySelectorAll<HTMLAnchorElement>('.results a.download')]
    const retry = () => button('Retry failed items')
    await vi.waitFor(() => expect(root.querySelectorAll('ul.files li')).toHaveLength(3))
    return { root, button, links, retry, dispose }
  }

  const failFirst = () => {
    let attempts = 0
    return {
      form: () => ({ el: document.createElement('input'), read: () => ({}) }),
      run: vi.fn(async () => {
        if (++attempts === 1) throw new Error('ESDY-LEAK-7f3a9c')
        return fileOut(attempts)
      }),
    }
  }

  it('reserves edited names, preserves the checked subset and replaces the ZIP when a previously missing first file succeeds', async () => {
    const tool = batch.tool = failFirst()
    const { root, button, links, retry, dispose } = await mountBatch()
    const download = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {})
    button('Run').click()
    await vi.waitFor(() => expect(links()).toHaveLength(2))
    expect(root.textContent).not.toContain('ESDY-LEAK')
    root.querySelectorAll<HTMLButtonElement>('.result-controls button[aria-label^="Rename "]')[1]!.click()
    root.querySelector<HTMLInputElement>('.result-rename input')!.value = 'kept'
    button('Apply').click()
    const checks = () => [...root.querySelectorAll<HTMLInputElement>('.result-file input[type=checkbox]')]
    checks()[0]!.click()
    button('Download selected (.zip)').click()
    await vi.waitFor(() => expect(download).toHaveBeenCalledOnce())
    const old = [...created]
    retry().click()
    await vi.waitFor(() => expect(links()).toHaveLength(3))
    expect(links().map(a => a.download)).toEqual(['same-2.pdf', 'same.pdf', 'kept.pdf'])
    expect(checks().map(c => c.checked)).toEqual([true, false, true])
    expect(root.querySelector('.result-batch')!.textContent).toContain('2 of 3 selected')
    expect(revoked.sort()).toEqual(old.sort())
    expect(download).toHaveBeenCalledOnce()
    expect(tool.run).toHaveBeenCalledTimes(4)
    expect(retry().hidden).toBe(true)
    button('Download selected (.zip)').click()
    await vi.waitFor(() => expect(download).toHaveBeenCalledTimes(2))
    dispose()
    expect(revoked.sort()).toEqual(created.sort())
    download.mockRestore()
  })

  it.each(['options', 'extras', 'files'])('changing %s invalidates the old retry', async which => {
    const tool = batch.tool = failFirst()
    const { root, button, links, retry, dispose } = await mountBatch()
    button('Run').click()
    await vi.waitFor(() => expect(links()).toHaveLength(2))
    expect(retry().hidden).toBe(false)
    if (which === 'files') root.querySelector<HTMLButtonElement>('ul.files button[data-act=remove]')!.click()
    else if (which === 'extras') box(root, /document information/).querySelector('input')!.click()
    else {
      const setting = root.querySelector<HTMLInputElement>('.options input')!
      setting.value = 'changed'
      setting.dispatchEvent(new Event('input', { bubbles: true }))
    }
    expect(retry().hidden).toBe(true)
    retry().click()
    expect(tool.run).toHaveBeenCalledTimes(3)
    expect(links()).toHaveLength(which === 'files' ? 0 : 2)
    dispose()
  })

  it('cancels a retry back to the previous results, then clears during a retry without confirming or reviving late work', async () => {
    const tool = batch.tool = { ...failFirst(), dispose: vi.fn() }
    const { root, button, links, retry, dispose } = await mountBatch()
    button('Run').click()
    await vi.waitFor(() => expect(links()).toHaveLength(2))
    const before = links().map(a => a.href)
    let release!: () => void
    const gate = new Promise<void>(resolve => { release = resolve })
    tool.run.mockImplementation(async () => { await gate; return fileOut(4) })
    retry().click()
    button('Cancel').click()
    expect(links().map(a => a.href)).toEqual(before)
    expect(root.querySelector('p.status')!.textContent).toMatch(/Cancelled/)
    expect(retry().disabled).toBe(false)
    retry().click()
    const confirm = vi.fn()
    vi.stubGlobal('confirm', confirm)
    window.dispatchEvent(new Event('tools-clear-workspace'))
    expect(confirm).not.toHaveBeenCalled()
    expect(tool.dispose).toHaveBeenCalledOnce()
    expect(h.dispose).toHaveBeenCalledOnce()
    release()
    await new Promise(r => setTimeout(r, 0))
    expect(tool.run).toHaveBeenCalledTimes(5)
    expect(root.querySelector('p.status')!.textContent).toMatch(/Cleared/)
    expect(root.querySelectorAll('ul.files li, a.download')).toHaveLength(0)
    expect(revoked.sort()).toEqual(created.sort())
    expect(retry().hidden).toBe(true)
    dispose()
  })

  it('requires re-entry even for a revealed password and an optional owner password, with fresh validation on each attempt', async () => {
    const tool = failFirst()
    batch.tool = { ...tool, form: protect.form }
    const { root, button, retry, links, dispose } = await mountBatch('protect')
    const fields = [...root.querySelectorAll<HTMLInputElement>('.options input[type=password]')]
    function enter(index: number, value: string) {
      fields[index]!.value = value
      fields[index]!.dispatchEvent(new Event('input', { bubbles: true }))
    }
    button('Show').click()
    enter(0, 'first'); enter(1, 'first'); enter(2, 'owner')
    button('Run').click()
    await vi.waitFor(() => expect(links()).toHaveLength(2))
    expect(fields.map(f => f.value)).toEqual(['', '', ''])
    retry().click()
    expect(document.activeElement).toBe(fields[0])
    enter(0, 'second'); enter(1, 'second')
    retry().click()
    expect(document.activeElement).toBe(fields[2])
    expect(tool.run).toHaveBeenCalledTimes(3)
    enter(2, 'new owner')
    retry().click()
    await vi.waitFor(() => expect(links()).toHaveLength(3))
    expect(fields.map(f => f.value)).toEqual(['', '', ''])
    expect(tool.run).toHaveBeenCalledTimes(4)
    dispose()
  })

  it('offers retry after a complete failure, and Clear drops that state too', async () => {
    const tool = batch.tool = failFirst()
    tool.run.mockRejectedValue(new Error('ESDY-LEAK-7f3a9c'))
    const { root, button, retry, dispose } = await mountBatch()
    button('Run').click()
    await vi.waitFor(() => expect(root.querySelector('p.status')!.getAttribute('data-state')).toBe('error'))
    expect(root.textContent).not.toContain('ESDY-LEAK')
    retry().click()
    await vi.waitFor(() => expect(tool.run).toHaveBeenCalledTimes(6))
    button('Clear').click()
    expect(retry().hidden).toBe(true)
    expect(root.querySelector('p.status')!.textContent).toMatch(/Cleared/)
    dispose()
  })
  it('run once per file with the same options and return every result', async () => {
    setPending([pdfFile('a.pdf'), pdfFile('b.pdf'), pdfFile('c.pdf')])
    const root = document.createElement('main'); document.body.append(root)
    const dispose = toolPage(root, { ...meta, id: 'compress', multiple: false, batch: true })
    await vi.waitFor(() => expect(root.querySelectorAll('ul.files li')).toHaveLength(3))
    root.querySelector<HTMLButtonElement>('button.primary')!.click()
    await vi.waitFor(() => expect(root.querySelector('.results')).not.toBeNull())
    // the mock tool returns two outputs per call
    expect(root.querySelectorAll('.results a.download')).toHaveLength(6)
    dispose()
  })
  it('a single-file tool still keeps only the newest of several', async () => {
    setPending([pdfFile('a.pdf'), pdfFile('b.pdf')])
    const root = document.createElement('main'); document.body.append(root)
    const dispose = toolPage(root, { ...meta, id: 'split', multiple: false, batch: false })
    await vi.waitFor(() => expect(root.querySelectorAll('ul.files li')).toHaveLength(1))
    dispose()
  })
})

describe('extras', () => {
  it('a signed file needs a ticked box before Run does anything', async () => {
    h.signed = true
    const { root, dispose } = await mount()
    const label = box(root, /signature will no longer be valid/)
    expect(label.hidden).toBe(false)
    root.querySelector<HTMLButtonElement>('button.primary')!.click()
    await vi.waitFor(() => expect(root.querySelector('p.status')!.textContent).toMatch(/digitally signed/))
    expect(h.runSignal).toBeNull()
    label.querySelector('input')!.click()
    root.querySelector<HTMLButtonElement>('button.primary')!.click()
    await vi.waitFor(() => expect(root.querySelector('.results')).not.toBeNull())
    dispose()
  })
  it('no signed file, no confirm box', async () => {
    const { root, dispose } = await mount()
    expect(box(root, /signature will no longer be valid/).hidden).toBe(true)
    dispose()
  })
  it('"remove document information" runs stripInfo on each PDF result only when ticked', async () => {
    const { root, dispose } = await mount()
    root.querySelector<HTMLButtonElement>('button.primary')!.click()
    await vi.waitFor(() => expect(root.querySelector('.results')).not.toBeNull())
    expect(h.ops).not.toContain('stripInfo')
    box(root, /document information/).querySelector('input')!.click()
    root.querySelector<HTMLButtonElement>('button.primary')!.click()
    await vi.waitFor(() => expect(h.ops.filter(o => o === 'stripInfo')).toHaveLength(2))
    dispose()
  })
})

describe('toolPage', () => {
  it('a file dropped outside the dashed box is taken instead of opened by the browser', async () => {
    const { root, dispose } = await mount()
    const e = new Event('drop', { bubbles: true, cancelable: true })
    Object.defineProperty(e, 'dataTransfer', { value: { types: ['Files'], files: [new File(['%PDF'], 'b.pdf', { type: 'application/pdf' })] } })
    root.querySelector('h1')!.dispatchEvent(e)
    expect(e.defaultPrevented).toBe(true)
    await vi.waitFor(() => expect(root.querySelectorAll('ul.files li')).toHaveLength(2))
    dispose()
    const after = new Event('drop', { bubbles: true, cancelable: true })
    Object.defineProperty(after, 'dataTransfer', { value: { types: ['Files'], files: [] } })
    document.body.dispatchEvent(after)
    expect(after.defaultPrevented).toBe(false) // the listeners go away with the page
  })
  it('dispose revokes output and zip URLs and disposes the ops client', async () => {
    const { root, dispose } = await mount()
    root.querySelector<HTMLButtonElement>('button.primary')!.click()
    await vi.waitFor(() => expect(root.querySelector('.results')).not.toBeNull())
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {})
    ;[...root.querySelectorAll('button')].find(b => b.textContent === 'Download all (.zip)')!.click()
    await vi.waitFor(() => expect(created).toHaveLength(3))
    dispose()
    expect(revoked.sort()).toEqual([...created].sort())
    expect(h.dispose).toHaveBeenCalled()
    expect(root.childNodes).toHaveLength(0)
  })
  it('locks the options while a run is in progress and releases them afterwards', async () => {
    h.hang = true
    const { root } = await mount()
    const options = root.querySelector('.options')!
    root.querySelector<HTMLButtonElement>('button.primary')!.click()
    await vi.waitFor(() => expect(options.hasAttribute('inert')).toBe(true))
    ;[...root.querySelectorAll('button')].find(b => b.textContent === 'Cancel')!.click()
    expect(options.hasAttribute('inert')).toBe(false)
  })
  it('a run aborted by Cancel does not overwrite the status when it settles late', async () => {
    h.hang = true
    const { root } = await mount()
    root.querySelector<HTMLButtonElement>('button.primary')!.click()
    await vi.waitFor(() => expect(h.runSignal).not.toBeNull())
    ;[...root.querySelectorAll('button')].find(b => b.textContent === 'Cancel')!.click()
    const status = root.querySelector('[role="status"], [aria-live]')!
    const before = status.textContent
    await new Promise(r => setTimeout(r, 10))
    expect(before).toBe('Cancelled.')
    expect(status.textContent).toBe('Cancelled.')
  })
  it('an unreadable file shows a message instead of an unhandled rejection', async () => {
    const root = document.createElement('main'); document.body.append(root)
    const dispose = toolPage(root, meta)
    const f = new File(['%PDF'], 'a.pdf', { type: 'application/pdf' })
    Object.defineProperty(f, 'arrayBuffer', { value: () => Promise.reject(new Error('NotReadableError /home/x/secret.pdf')) })
    const input = root.querySelector<HTMLInputElement>('input[type="file"]')!
    Object.defineProperty(input, 'files', { value: [f], configurable: true })
    input.dispatchEvent(new Event('change'))
    await vi.waitFor(() => expect(root.textContent).toMatch(/Something went wrong/))
    expect(root.textContent).not.toMatch(/secret\.pdf/)
    dispose()
  })
  it('dispose aborts an in-flight run', async () => {
    h.hang = true
    const { root, dispose } = await mount()
    root.querySelector<HTMLButtonElement>('button.primary')!.click()
    await vi.waitFor(() => expect(h.runSignal).not.toBeNull())
    expect(h.runSignal!.aborted).toBe(false)
    dispose()
    expect(h.runSignal!.aborted).toBe(true)
  })
  it('says the files did not load (not "not built") when the tool module cannot be fetched', async () => {
    h.loadError = new TypeError('Failed to fetch dynamically imported module')
    const root = document.createElement('main'); document.body.append(root)
    const dispose = toolPage(root, meta)
    await vi.waitFor(() => expect(root.querySelector('p.status')!.textContent).toMatch(/didn’t load/))
    expect(root.querySelector('p.status')!.textContent).not.toMatch(/not built/i)
    dispose()
  })
  it('keeps the home-page files across a failed load and uses them on Try again', async () => {
    h.loadError = new TypeError('Failed to fetch dynamically imported module')
    setPending([new File(['%PDF'], 'kept.pdf', { type: 'application/pdf' })])
    const root = document.createElement('main'); document.body.append(root)
    const dispose = toolPage(root, meta)
    await vi.waitFor(() => expect(root.querySelector('p.status')!.textContent).toMatch(/didn’t load/))
    const retry = [...root.querySelectorAll('button')].find(b => b.textContent === 'Try again')!
    expect(retry.hidden).toBe(false)
    expect(root.querySelectorAll('ul.files li')).toHaveLength(0)
    h.loadError = null
    retry.click()
    await vi.waitFor(() => expect(root.querySelectorAll('ul.files li')).toHaveLength(1))
    expect(retry.hidden).toBe(true)
    dispose()
  })
  it('a second add while the first file is still being read is ignored, and the first file stays', async () => {
    const root = document.createElement('main'); document.body.append(root)
    const dispose = toolPage(root, { ...meta, id: 'split', multiple: false, needsPageCount: true })
    await vi.waitFor(() => expect(root.querySelector('input[type="file"]')).not.toBeNull())
    await new Promise(r => setTimeout(r, 0))
    const input = root.querySelector<HTMLInputElement>('input[type="file"]')!
    const pick = (name: string) => { Object.defineProperty(input, 'files', { value: [new File(['%PDF'], name, { type: 'application/pdf' })], configurable: true }); input.dispatchEvent(new Event('change')) }
    pick('first.pdf'); pick('second.pdf') // no await between: the second arrives mid-read
    await vi.waitFor(() => expect(root.querySelectorAll('ul.files li')).toHaveLength(1))
    expect(root.querySelector('ul.files')!.textContent).toContain('first.pdf')
    dispose()
  })
  it('reports unsaved work to the leave check, and stops once the page is gone', async () => {
    const { isDirty } = await import('../lib/dirty')
    const { root, dispose } = await mount()
    expect(isDirty()).toBe(true)
    dispose()
    expect(isDirty()).toBe(false)
    expect(root.childNodes).toHaveLength(0)
  })
  it('Clear asks first when there are results', async () => {
    const { root, dispose } = await mount()
    root.querySelector<HTMLButtonElement>('button.primary')!.click()
    await vi.waitFor(() => expect(root.querySelector('.results')).not.toBeNull())
    const clearBtn = [...root.querySelectorAll('button')].find(b => b.textContent === 'Clear')!
    const confirm = vi.fn().mockReturnValue(false)
    vi.stubGlobal('confirm', confirm)
    clearBtn.click()
    expect(confirm).toHaveBeenCalled()
    expect(root.querySelector('.results')).not.toBeNull()
    confirm.mockReturnValue(true)
    clearBtn.click()
    expect(root.querySelector('.results')).toBeNull()
    dispose()
  })
  it('keeps "Tool not built." for a tool with no definition', async () => {
    h.loadError = new Error('tool not built')
    const root = document.createElement('main'); document.body.append(root)
    const dispose = toolPage(root, meta)
    await vi.waitFor(() => expect(root.querySelector('p.status')!.textContent).toBe('Tool not built.'))
    dispose()
  })

  describe('home-page handoff', () => {
    const names = (root: HTMLElement) => [...root.querySelectorAll('ul.files li .name')].map(n => n.textContent)
    afterEach(() => clearPending())

    it('loads files handed over from the home page through the normal add path', async () => {
      let warmed!: () => void
      gates.warm = new Promise(resolve => { warmed = resolve })
      setPending([new File(['%PDF'], 'home.pdf', { type: 'application/pdf' })])
      const root = document.createElement('main'); document.body.append(root)
      const dispose = toolPage(root, meta)
      const picker = root.querySelector<HTMLInputElement>('.drop input')!
      expect(picker.disabled).toBe(true)
      expect((await import('../lib/dirty')).isDirty()).toBe(true)
      warmed()
      await vi.waitFor(() => expect(root.querySelectorAll('ul.files li')).toHaveLength(1))
      expect(picker.disabled).toBe(false)
      expect(names(root)[0]).toContain('home.pdf')
      expect(takePending()).toEqual([])
      dispose()
    })
    it('uses only the first file on a single-file tool and applies the page-count check', async () => {
      setPending([new File(['%PDF'], 'one.pdf', { type: 'application/pdf' }), new File(['%PDF'], 'two.pdf', { type: 'application/pdf' })])
      const root = document.createElement('main'); document.body.append(root)
      const dispose = toolPage(root, { ...meta, id: 'split', multiple: false, needsPageCount: true })
      await vi.waitFor(() => expect(root.querySelectorAll('ul.files li')).toHaveLength(1))
      expect(names(root)[0]).toContain('one.pdf')
      dispose()
    })
    it('refuses a zero-page PDF on a tool that edits in place', async () => {
      h.pages = 0
      setPending([new File(['%PDF'], 'empty.pdf', { type: 'application/pdf' })])
      const root = document.createElement('main'); document.body.append(root)
      const dispose = toolPage(root, { ...meta, id: 'watermark', multiple: false, needsPageCount: true })
      await vi.waitFor(() => expect(root.querySelector('p.status')!.textContent).toMatch(/no pages/))
      expect(root.querySelectorAll('ul.files li')).toHaveLength(0)
      dispose()
    })
    it('ignores files of the wrong kind with a note that names nothing', async () => {
      setPending([new File(['x'], 'secret.png', { type: 'image/png' })])
      const root = document.createElement('main'); document.body.append(root)
      const dispose = toolPage(root, meta)
      await vi.waitFor(() => expect(root.querySelector('p.status')!.textContent).toMatch(/don’t fit this tool/))
      expect(root.querySelectorAll('ul.files li')).toHaveLength(0)
      expect(root.querySelector<HTMLInputElement>('.drop input')!.disabled).toBe(false)
      expect(root.textContent).not.toMatch(/secret/)
      dispose()
    })
    it('clears the slot even if the page is left before the tool is ready', () => {
      setPending([new File(['%PDF'], 'a.pdf', { type: 'application/pdf' })])
      const root = document.createElement('main'); document.body.append(root)
      const dispose = toolPage(root, meta)
      dispose()
      expect(takePending()).toEqual([])
      expect(root.querySelectorAll('ul.files li')).toHaveLength(0)
    })
  })

  describe('input changes', () => {
    const slowFile = (name: string) => {
      let release!: () => void
      const gate = new Promise<void>(r => { release = r })
      const f = new File(['%PDF'], name, { type: 'application/pdf' })
      Object.defineProperty(f, 'arrayBuffer', { value: async () => { await gate; return new TextEncoder().encode('%PDF').buffer } })
      return { f, release }
    }
    const pick = (root: HTMLElement, f: File) => {
      const input = root.querySelector<HTMLInputElement>('input[type="file"]')!
      Object.defineProperty(input, 'files', { value: [f], configurable: true })
      input.dispatchEvent(new Event('change'))
    }
    const btn = (root: HTMLElement, text: string) => [...root.querySelectorAll('button')].find(b => b.textContent === text)!
    const runRowHidden = (root: HTMLElement) => root.querySelector('.run-row')!.hasAttribute('hidden')

    it('only retires the previous form and downloads after a replacement passes intake', async () => {
      const root = document.createElement('main'); document.body.append(root)
      const dispose = toolPage(root, { ...meta, id: 'metadata', multiple: false, needsPageCount: true })
      pick(root, new File(['%PDF'], 'first.pdf'))
      await vi.waitFor(() => expect(runRowHidden(root)).toBe(false))
      const form = root.querySelector('.options')!.firstElementChild
      btn(root, 'Run').click()
      await vi.waitFor(() => expect(created).toHaveLength(2))
      const kept = root.querySelector('.results a.download')
      h.failPages = 1
      pick(root, new File(['bad'], 'broken.pdf'))
      await vi.waitFor(() => expect(root.querySelector('p.status')!.textContent).toMatch(/couldn't be read/))
      const { f, release } = slowFile('cancelled.pdf')
      pick(root, f)
      btn(root, 'Cancel reading').click()
      await vi.waitFor(() => expect(btn(root, 'Run').disabled).toBe(false))
      release()
      expect(root.querySelector('.files .name')!.textContent).toBe('first.pdf')
      expect(root.querySelector('.options')!.firstElementChild).toBe(form)
      expect(root.querySelector('.results a.download')).toBe(kept)
      expect(revoked).toEqual([])
      pick(root, new File(['%PDF'], 'replacement.pdf'))
      await vi.waitFor(() => expect(root.querySelector('.files .name')!.textContent).toBe('replacement.pdf'))
      expect(root.querySelector('.options')!.firstElementChild).not.toBe(form)
      expect(root.querySelector('.results')).toBeNull()
      expect(revoked).toEqual(created)
      dispose()
    })

    it('warm-up cannot open a form on a PDF still being checked by the worker', async () => {
      let warmed!: () => void, checked!: () => void
      gates.warm = new Promise(resolve => { warmed = resolve })
      gates.read = new Promise(resolve => { checked = resolve })
      const root = document.createElement('main'); document.body.append(root)
      const dispose = toolPage(root, { ...meta, id: 'extract', multiple: false, needsPageCount: true })
      pick(root, new File(['%PDF'], 'early.pdf', { type: 'application/pdf' }))
      await vi.waitFor(() => expect(h.ops).toContain('readPdf'))
      warmed()
      await vi.waitFor(() => expect(root.querySelector('p.status')!.getAttribute('data-state')).not.toBe('loading'))
      expect(runRowHidden(root)).toBe(true)
      expect(h.forms).toBe(0)
      checked()
      await vi.waitFor(() => expect(root.querySelector('ul.files')!.textContent).toContain('1 page'))
      expect(h.forms).toBe(1)
      expect(runRowHidden(root)).toBe(false)
      dispose()
    })

    it('waits for tool startup even when file intake finishes first', async () => {
      let warmed!: () => void
      gates.warm = new Promise(resolve => { warmed = resolve })
      const root = document.createElement('main'); document.body.append(root)
      const dispose = toolPage(root, { ...meta, id: 'extract', multiple: false, needsPageCount: true })
      pick(root, new File(['%PDF'], 'early.pdf', { type: 'application/pdf' }))
      await vi.waitFor(() => expect(root.querySelector('ul.files')!.textContent).toContain('1 page'))
      expect(runRowHidden(root)).toBe(true)
      expect(h.forms).toBe(0)
      warmed()
      await vi.waitFor(() => expect(runRowHidden(root)).toBe(false))
      expect(h.forms).toBe(1)
      dispose()
    })

    it('allows cancelling a first file check during warm-up, then opens the next PDF', async () => {
      let stopWarm!: (err: Error) => void, checked!: () => void
      gates.warm = new Promise((_, reject) => { stopWarm = reject })
      gates.read = new Promise(resolve => { checked = resolve })
      const root = document.createElement('main'); document.body.append(root)
      const dispose = toolPage(root, { ...meta, id: 'extract', multiple: false, needsPageCount: true })
      pick(root, new File(['%PDF'], 'early.pdf'))
      await vi.waitFor(() => expect(h.ops).toContain('readPdf'))
      expect(btn(root, 'Cancel reading').hidden).toBe(false)
      btn(root, 'Cancel reading').click()
      // OpsClient terminates the shared worker, including the startup job.
      stopWarm(Object.assign(new Error(), { name: 'CancelledError' }))
      checked()
      await vi.waitFor(() => expect(root.querySelector('p.status')!.textContent).toBe('Reading cancelled.'))
      expect(h.forms).toBe(0)
      pick(root, new File(['%PDF'], 'next.pdf'))
      await vi.waitFor(() => expect(runRowHidden(root)).toBe(false))
      expect(root.querySelector('ul.files .name')!.textContent).toBe('next.pdf')
      expect(h.forms).toBe(1)
      dispose()
    })

    it('a file still being read when Clear is pressed does not reappear (B1)', async () => {
      const root = document.createElement('main'); document.body.append(root)
      const dispose = toolPage(root, meta)
      const { f, release } = slowFile('slow.pdf')
      pick(root, f)
      btn(root, 'Clear').click()
      release()
      await new Promise(r => setTimeout(r, 20))
      expect(root.querySelectorAll('ul.files li')).toHaveLength(0)
      expect(runRowHidden(root)).toBe(true)
      expect(root.querySelector('p.status')!.textContent).toMatch(/Cleared/)
      dispose()
    })

    it('Run stays disabled while a newly added file is still being read', async () => {
      const { root, dispose } = await mount()
      const { f, release } = slowFile('b.pdf')
      pick(root, f)
      await vi.waitFor(() => expect(btn(root, 'Run').disabled).toBe(true))
      release()
      await vi.waitFor(() => expect(btn(root, 'Run').disabled).toBe(false))
      dispose()
    })

    it('cancels a pending selection without losing the earlier files or waiting for a late read', async () => {
      const { root, dispose } = await mount()
      const { f, release } = slowFile('late.pdf')
      pick(root, f)
      expect(btn(root, 'Cancel reading').hidden).toBe(false)
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }))
      await vi.waitFor(() => expect(btn(root, 'Run').disabled).toBe(false))
      expect(root.querySelector('p.status')!.textContent).toBe('Reading cancelled. 1 PDF selected.')
      expect(btn(root, 'Cancel reading').hidden).toBe(true)
      pick(root, new File(['%PDF'], 'next.pdf', { type: 'application/pdf' }))
      release()
      await vi.waitFor(() => expect(root.querySelectorAll('ul.files li')).toHaveLength(2))
      expect([...root.querySelectorAll('ul.files .name')].map(el => el.textContent)).toEqual(['a.pdf', 'next.pdf'])
      dispose()
    })

    it('disables the dropzone, Remove and Move while running and restores them after Cancel (B2)', async () => {
      h.hang = true
      const { root, dispose } = await mount()
      const input = root.querySelector<HTMLInputElement>('input[type="file"]')!
      btn(root, 'Run').click()
      await vi.waitFor(() => expect(h.runSignal).not.toBeNull())
      expect(input.disabled).toBe(true)
      const acts = [...root.querySelectorAll<HTMLButtonElement>('ul.files button')]
      expect(acts.length).toBeGreaterThan(0)
      expect(acts.every(b => b.disabled)).toBe(true)
      expect(root.querySelector('.drop')!.textContent).toMatch(/while/i)
      btn(root, 'Cancel').click()
      await vi.waitFor(() => expect(btn(root, 'Run').disabled).toBe(false))
      expect(input.disabled).toBe(false)
      expect([...root.querySelectorAll<HTMLButtonElement>('ul.files button')].every(b => !b.disabled)).toBe(true)
      dispose()
    })

    it('keeps the form across add/remove when the tool opts in, and rebuilds it otherwise (#35)', async () => {
      for (const keep of [true, false]) {
        h.keepForm = keep; h.forms = 0
        const { root, dispose } = await mount()
        const before = h.forms
        pick(root, new File(['%PDF'], 'b.pdf', { type: 'application/pdf' }))
        await vi.waitFor(() => expect(root.querySelectorAll('ul.files li')).toHaveLength(2))
        expect(h.forms === before).toBe(keep)
        dispose()
      }
    })
    it('rejects a zero-page PDF on add for tools that need a page count (B3)', async () => {
      h.pages = 0
      const root = document.createElement('main'); document.body.append(root)
      const dispose = toolPage(root, { ...meta, id: 'split', needsPageCount: true })
      pick(root, new File(['%PDF'], 'empty.pdf', { type: 'application/pdf' }))
      await vi.waitFor(() => expect(root.querySelector('p.status')!.textContent).toMatch(/no pages/i))
      expect(root.querySelectorAll('ul.files li')).toHaveLength(0)
      expect(runRowHidden(root)).toBe(true)
      dispose()
    })
  })
})
