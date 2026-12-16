// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { OpsClient } from '../../job/ops-client'
import type { InputFile } from '../../job/task'
import { runBatch } from '../../job/workflow'
import type { OpName } from '../../worker/protocol'
import type { ToolCtx } from '../types'
import type { OcrOptions } from './ocr'

// pdf.js rendering and Tesseract need a real browser (covered by e2e/ocr.spec.ts);
// here both are fakes, so the tool's own logic is what is tested.
const m = vi.hoisted(() => ({
  pageTexts: [] as string[],
  recognise: vi.fn(),
  stopOcrEngine: vi.fn(),
  ocrEngine: vi.fn(),
  offlineState: vi.fn(),
  rotateImageBlob: vi.fn(),
  destroyed: 0,
}))
vi.mock('../../lib/render', () => ({
  warmRenderer: async () => {},
  openPdf: async () => ({
    numPages: m.pageTexts.length,
    getPage: async (n: number) => ({
      getTextContent: async () => ({ items: m.pageTexts[n - 1] ? [{ str: m.pageTexts[n - 1] }] : [{ str: ' ' }] }),
      getViewport: () => ({ width: 612, height: 792 }),
      cleanup: () => {},
    }),
    loadingTask: { destroy: async () => { m.destroyed++ } },
  }),
  renderPageImage: async () => ({ blob: new Blob(['x']), width: 2550, height: 3300 }),
}))
vi.mock('../../lib/ocr-engine', () => ({ ocrEngine: m.ocrEngine, recognise: m.recognise, stopOcrEngine: m.stopOcrEngine }))
vi.mock('../../lib/scan-image', () => ({ rotateImageBlob: m.rotateImageBlob }))
vi.mock('../../offline', () => ({ offlineState: m.offlineState }))

const { default: def, ALL_HAVE_TEXT, DROPPED, EMPTY_PAGES, HONEST, NO_TEXT, SKIPPED, STOPPED } = await import('./ocr')

const BLOCKS = [{ paragraphs: [{ lines: [{ bbox: { x0: 10, y0: 10, x1: 200, y1: 60 }, words: [{ text: 'Hello', bbox: { x0: 10, y0: 10, x1: 200, y1: 60 }, confidence: 90 }] }] }] }]
const BLOCKS3 = [{ paragraphs: [{ lines: [{ bbox: { x0: 10, y0: 10, x1: 400, y1: 60 }, words: [
  { text: 'Hello', bbox: { x0: 10, y0: 10, x1: 100, y1: 60 }, confidence: 90 },
  { text: 'turned', bbox: { x0: 110, y0: 10, x1: 250, y1: 60 }, confidence: 90 },
  { text: 'page', bbox: { x0: 260, y0: 10, x1: 400, y1: 60 }, confidence: 90 },
] }] }] }]
const LONG = 'This page already has real selectable text.'
const input = new Uint8Array([1, 2, 3])
const file: InputFile = { id: 'a', name: 'Scan.pdf', size: 3, type: 'application/pdf', bytes: input, pageCount: 3 }
const opts = (over: Partial<OcrOptions> = {}): OcrOptions =>
  ({ existing: 'skip', pages: 'all', downloadText: false, review: 'save', orient: 'assume', ...over })

function setup(ac = new AbortController()) {
  const calls: { op: OpName; args: unknown[] }[] = []
  const ops = { run: async (op: OpName, args: unknown[]) => { calls.push({ op, args }); return new Uint8Array([9]) } } as unknown as OpsClient
  const notes: string[] = []
  const labels: string[] = []
  const ctx: ToolCtx = { files: [file], ops, signal: ac.signal, progress: (_d, _t, l) => { if (l) labels.push(l) }, warn: n => { notes.push(n) } }
  return { ctx, calls, notes, labels, ac }
}

const dialogBtn = (text: string) =>
  [...document.querySelectorAll<HTMLButtonElement>('dialog.ocr-review button')].find(b => b.textContent === text)

beforeEach(() => {
  m.recognise.mockReset().mockResolvedValue(BLOCKS)
  m.ocrEngine.mockReset().mockResolvedValue({})
  m.stopOcrEngine.mockReset()
  m.offlineState.mockReset().mockResolvedValue({ kind: 'off' })
  m.rotateImageBlob.mockReset().mockImplementation(async (blob: Blob) => blob)
  m.destroyed = 0
})

afterEach(() => { document.body.innerHTML = '' })

describe('ocr tool', () => {
  it('form: skip-by-default radio group, honest copy, and the new choices', async () => {
    const f = def.form({ files: [file], signal: new AbortController().signal })
    expect(f.read()).toEqual({ language: 'eng', existing: 'skip', pages: 'all', orient: 'assume', downloadText: false, review: 'save' })
    await vi.waitFor(() => expect(m.ocrEngine).toHaveBeenCalledWith('eng'))
    expect(f.el.querySelectorAll('select')).toHaveLength(0)
    expect(f.el.querySelector<HTMLInputElement>('input[type="checkbox"]')!.checked).toBe(false)
    const text = f.el.textContent!
    expect(text).toContain(HONEST)
    expect(text).toContain('OCR language')
    expect(text).toContain('save this language in Offline copy')
    expect(text).toMatch(/can be wrong/)
    expect(text).toContain('Detect and turn them upright')
    expect(text).toContain('Let me correct it first')
    expect(text.toLowerCase()).not.toMatch(/upload|\d+\s*%|accura(te|cy) of|guarantee/)
  })

  it.each(['hin', 'guj'])('only warms saved %s, even when another language is selected first', async saved => {
    m.pageTexts = ['']
    m.offlineState.mockResolvedValue({ kind: 'ready', parts: ['pdf', saved], rows: [] })
    const { ctx, calls } = setup()
    const f = def.form(ctx)
    document.body.append(f.el)
    const choose = (lang: string) => f.el.querySelector<HTMLInputElement>(`input[value="${lang}"]`)!.click()
    await Promise.resolve()
    choose(saved === 'hin' ? 'guj' : 'hin')
    await Promise.resolve()
    expect(m.ocrEngine).not.toHaveBeenCalled()
    choose(saved)
    await vi.waitFor(() => expect(m.ocrEngine).toHaveBeenCalledWith(saved))
    await def.run(ctx, f.read())
    expect(calls[0]!.op).toBe('addTextLayer')
    expect(m.ocrEngine.mock.calls.every(([language]) => language === saved)).toBe(true)

    // An explicit run can still fetch an unsaved model when connected.
    choose('eng')
    await def.run(ctx, f.read())
    expect(m.ocrEngine.mock.calls.filter(([language]) => language === 'eng')).toHaveLength(1)
  })

  it('a late offline check cannot delay Run or warm a superseded language', async () => {
    m.pageTexts = ['']
    let finish!: () => void
    const pending = new Promise(resolve => { finish = () => resolve({ kind: 'off' }) })
    m.offlineState.mockReturnValue(pending)
    const { ctx } = setup()
    const f = def.form(ctx)
    document.body.append(f.el)
    f.el.querySelector<HTMLInputElement>('input[value="guj"]')!.click()
    await def.run(ctx, f.read())
    expect(m.ocrEngine.mock.calls).toEqual([['guj']])
    finish()
    await pending
    expect(m.ocrEngine).not.toHaveBeenCalledWith('eng')
  })

  it.each([
    { language: 'hin', label: 'Hindi', lang: 'hi', word: 'परीक्षा', edit: 'हिन्दी भाषा' },
    { language: 'guj', label: 'Gujarati', lang: 'gu', word: 'ગુજરાતી', edit: 'ગુજરાતી ભાષા' },
  ])('warms $label on selection and keeps review, copy, find, PDF words and UTF-8 TXT in sync', async ({ language, label, lang, word, edit }) => {
    m.pageTexts = ['']
    const bbox = { x0: 10, y0: 10, x1: 300, y1: 60 }
    m.recognise.mockResolvedValue([{ paragraphs: [{ lines: [{ bbox, words: [{ text: word, bbox, confidence: 95 }] }] }] }])
    const writeText = vi.fn().mockResolvedValue(undefined)
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true })
    const { ctx, calls } = setup()
    const f = def.form(ctx)
    document.body.append(f.el)
    const choice = f.el.querySelector<HTMLInputElement>(`input[value="${language}"]`)!
    expect(choice.closest('label')!.textContent).toBe(label)
    choice.click()
    await vi.waitFor(() => expect(m.ocrEngine).toHaveBeenLastCalledWith(language))
    f.el.querySelector<HTMLInputElement>('input[value="review"]')!.click()
    f.el.querySelector<HTMLInputElement>('input[type="checkbox"]')!.click()
    const shown: HTMLElement[] = []
    const result = def.run({ ...ctx, detail: el => { shown.push(el) } }, f.read())
    await vi.waitFor(() => expect(document.querySelector('dialog.ocr-review textarea')).toBeTruthy())
    expect(m.ocrEngine).toHaveBeenLastCalledWith(language)
    const ta = document.querySelector<HTMLTextAreaElement>('dialog.ocr-review textarea')!
    expect(ta.lang).toBe(lang)
    expect(ta.value).toBe(word)
    ta.value = edit
    dialogBtn('Copy the text so far')!.click()
    expect(writeText).toHaveBeenCalledWith(`Page 1\n${edit}`)
    dialogBtn('Save with this text')!.click()
    const out = await result
    const pages = calls.find(c => c.op === 'addTextLayer')!.args[1] as { lines: { words: { text: string }[] }[] }[]
    expect(pages[0]!.lines[0]!.words.map(w => w.text)).toEqual(edit.split(' '))
    expect(out[1]!.type).toBe('text/plain;charset=utf-8')
    expect(new TextDecoder('utf-8', { fatal: true }).decode(out[1]!.bytes as Uint8Array)).toBe(`Page 1\n${edit}`)
    const el = shown[0]!
    const find = el.querySelector<HTMLInputElement>('input[type="search"]')!
    find.value = edit
    find.dispatchEvent(new Event('input'))
    expect(el.querySelector(`p[lang="${lang}"] mark`)?.textContent).toBe(edit)
    el.querySelector<HTMLButtonElement>('.ocr-copy')!.click()
    expect(writeText).toHaveBeenCalledTimes(2)
    expect(writeText).toHaveBeenLastCalledWith(`Page 1\n${edit}`)
  })

  it('warns about long runs for big PDFs', () => {
    const f = def.form({ files: [{ ...file, pageCount: 50 }], signal: new AbortController().signal })
    expect(f.el.querySelector('p.notice')?.textContent).toMatch(/50 pages/)
  })

  it('Stop and keep: writes the text layer for the pages already read and says which were not', async () => {
    m.pageTexts = ['', '', '']
    const finish = new AbortController()
    m.recognise.mockImplementation(async () => { finish.abort(); return BLOCKS }) // asked to stop during page 1
    const { ctx, calls, notes } = setup()
    const [o] = await def.run({ ...ctx, finish: finish.signal }, opts())
    expect(m.recognise).toHaveBeenCalledTimes(1)
    const layer = calls.find(c => c.op === 'addTextLayer')!
    expect((layer.args[1] as unknown[]).length).toBe(1)
    expect(notes).toContain(STOPPED([1, 2]))
    expect(o!.name).toBe('Scan-ocr.pdf')
  })

  it('Stop and keep before any page was read gives the original back', async () => {
    m.pageTexts = ['', '']
    const finish = new AbortController(); finish.abort()
    const { ctx, calls, notes } = setup()
    const [o] = await def.run({ ...ctx, finish: finish.signal }, opts())
    expect(calls).toEqual([])
    expect(o!.bytes).toEqual(input)
    expect(notes).toEqual([STOPPED([0, 1])])
  })

  it('distinguishes a failed file, a partial PDF with a text export, and an unstarted file', async () => {
    m.pageTexts = ['', '', '']
    const finish = new AbortController()
    const { ctx, notes, ac } = setup()
    const files = [{ ...file, id: 'short', pageCount: 1, name: 'short.pdf' }, file, { ...file, id: 'later', name: 'later.pdf' }]
    const form = def.form({ files, signal: ac.signal })
    form.el.querySelector<HTMLInputElement>('input[type="text"]')!.value = '2-'
    form.el.querySelector<HTMLInputElement>('input[type="checkbox"]')!.checked = true
    m.recognise.mockImplementation(async () => { finish.abort(); return BLOCKS })
    const out = await runBatch(def, form, { ...ctx, files, finish: finish.signal })
    expect(notes).toEqual([
      `File 2: ${STOPPED([2])}`,
      expect.stringContaining('File 1: Page 2'),
      'Stopped early: 1 of 3 files was not started.',
    ])
    expect(out.map(o => o.name)).toEqual(['Scan-ocr.pdf', 'Scan-ocr.txt'])
    expect(await (out[1]!.bytes as Blob).text()).toBe('Page 2\nHello')
    expect(m.recognise).toHaveBeenCalledOnce()
    ac.abort()
  })

  it('a page with only a page number or stamp is still read (#51)', async () => {
    m.pageTexts = ['Page 1 of 9', 'Bates 000123', '.']
    const { ctx, notes } = setup()
    await def.run(ctx, opts())
    expect(m.recognise).toHaveBeenCalledTimes(3)
    expect(notes).toEqual([])
  })

  it('lists the skipped pages, capped at ten', async () => {
    m.pageTexts = Array.from({ length: 12 }, () => LONG)
    const { ctx, notes } = setup()
    await def.run(ctx, opts())
    expect(notes).toEqual([ALL_HAVE_TEXT])
    m.pageTexts = [...m.pageTexts, '']
    const b = setup()
    await def.run(b.ctx, opts())
    expect(b.notes[0]).toContain('pages 1, 2, 3, 4, 5, 6, 7, 8, 9, 10 and 2 more')
  })

  it('reads only the chosen pages', async () => {
    m.pageTexts = ['', '', '', '']
    const { ctx, calls } = setup()
    await def.run(ctx, opts({ pages: '2, 4' }))
    expect((calls[0]!.args[1] as { index: number }[]).map(p => p.index)).toEqual([1, 3])
  })

  it('rejects a bad page list in the form', () => {
    const f = def.form({ files: [file], signal: new AbortController().signal })
    const input = f.el.querySelector<HTMLInputElement>('input[type="text"]')!
    input.value = '9'
    expect(() => f.read()).toThrow()
    expect(f.read(10).pages).toBe('9')
  })

  it('says when some pages had no words, and when uncertain words were left out', async () => {
    m.pageTexts = ['', '']
    m.recognise.mockResolvedValueOnce(BLOCKS).mockResolvedValueOnce([{ paragraphs: [{ lines: [{ bbox: { x0: 0, y0: 0, x1: 9, y1: 9 }, words: [{ text: 'x', bbox: { x0: 0, y0: 0, x1: 9, y1: 9 }, confidence: 5 }] }] }] }])
    const { ctx, notes } = setup()
    await def.run(ctx, opts())
    expect(notes).toEqual([EMPTY_PAGES([1]), DROPPED])
    expect(notes[0]).toMatch(/upright/)
  })

  it('reads pages without text, skips pages with text, and writes the layer in the worker', async () => {
    m.pageTexts = ['', LONG, '']
    const { ctx, calls, notes, labels } = setup()
    const out = await def.run(ctx, opts())
    expect(m.ocrEngine).toHaveBeenCalledWith('eng') // callers predating the language field
    expect(m.recognise).toHaveBeenCalledTimes(2)
    // 2550 px across 8.5 in.
    expect(m.recognise.mock.calls[0]![2]).toBe(300)
    expect(calls.map(c => c.op)).toEqual(['addTextLayer'])
    const pages = calls[0]!.args[1] as { index: number; imageWidth: number; lines: unknown[] }[]
    expect(pages.map(p => p.index)).toEqual([0, 2])
    expect(pages[0]!.imageWidth).toBe(2550)
    expect(pages[0]!.lines).toHaveLength(1)
    expect(out[0]!.name).toBe('Scan-ocr.pdf')
    expect(notes).toEqual([SKIPPED([1])])
    expect(labels).toContain('Reading page 3 (3 of 3)…')
    expect(m.destroyed).toBe(1)
  })

  it('"Read them too" reads every page', async () => {
    m.pageTexts = [LONG, LONG, LONG]
    const { ctx } = setup()
    await def.run(ctx, opts({ existing: 'all' }))
    expect(m.recognise).toHaveBeenCalledTimes(3)
  })

  it('offers the original unchanged when every page already has text', async () => {
    m.pageTexts = [LONG, LONG]
    const { ctx, calls, notes } = setup()
    const out = await def.run(ctx, opts({ downloadText: true }))
    expect(calls).toEqual([])
    expect(out).toHaveLength(1)
    expect(out[0]!.name).toBe('Scan.pdf')
    expect(out[0]!.bytes).toEqual(input)
    expect(notes).toEqual([ALL_HAVE_TEXT])
  })

  it('says so when nothing was recognised', async () => {
    m.pageTexts = ['']
    m.recognise.mockResolvedValue([])
    const { ctx, notes } = setup()
    await def.run(ctx, opts())
    expect(notes).toEqual([NO_TEXT])
  })

  it('also saves the recognised text as a .txt file when asked', async () => {
    m.pageTexts = ['', '']
    const { ctx } = setup()
    const out = await def.run(ctx, opts({ downloadText: true }))
    expect(out.map(o => o.name)).toEqual(['Scan-ocr.pdf', 'Scan-ocr.txt'])
    expect(out[1]!.type).toContain('text/plain')
    const text = new TextDecoder().decode(out[1]!.bytes as Uint8Array)
    expect(text).toContain('Page 1')
    expect(text).toContain('Hello')
    expect(text).toContain('Page 2')
  })

  it('review: corrections are made before saving and land in the text layer and the .txt', async () => {
    m.pageTexts = ['', '']
    const { ctx, calls } = setup()
    const p = def.run(ctx, opts({ review: 'review', downloadText: true }))
    await vi.waitFor(() => expect(document.querySelector('dialog.ocr-review textarea')).toBeTruthy())
    const ta = document.querySelector<HTMLTextAreaElement>('dialog.ocr-review textarea')!
    expect(ta.value).toBe('Hello')
    ta.value = 'Corrected words here'
    dialogBtn('Save with this text')!.click()
    const out = await p
    expect(document.querySelector('dialog.ocr-review')).toBeNull()
    const pages = calls.find(c => c.op === 'addTextLayer')!.args[1] as { lines: { words: { text: string }[] }[] }[]
    expect(pages[0]!.lines[0]!.words.map(w => w.text)).toEqual(['Corrected', 'words', 'here'])
    const text = new TextDecoder().decode(out[1]!.bytes as Uint8Array)
    expect(text).toContain('Corrected words here')
    expect(text.split('Page 2')[0]).not.toContain('Hello')
  })

  it('review: discarding corrections saves the text as recognised', async () => {
    m.pageTexts = ['']
    const { ctx, calls } = setup()
    const p = def.run(ctx, opts({ review: 'review' }))
    await vi.waitFor(() => expect(document.querySelector('dialog.ocr-review textarea')).toBeTruthy())
    document.querySelector<HTMLTextAreaElement>('dialog.ocr-review textarea')!.value = 'My own words'
    dialogBtn('Discard my corrections')!.click()
    await p
    const pages = calls.find(c => c.op === 'addTextLayer')!.args[1] as { lines: { words: { text: string }[] }[] }[]
    expect(pages[0]!.lines[0]!.words.map(w => w.text)).toEqual(['Hello'])
  })

  it('review: the find box counts matches and Next selects one', async () => {
    m.pageTexts = ['', '']
    const { ctx } = setup()
    const p = def.run(ctx, opts({ review: 'review' }))
    await vi.waitFor(() => expect(document.querySelector('dialog.ocr-review textarea')).toBeTruthy())
    const find = document.querySelector<HTMLInputElement>('#ocr-review-find')!
    find.value = 'hell'
    find.dispatchEvent(new Event('input'))
    expect(document.querySelector('dialog.ocr-review')!.textContent).toContain('2 matches')
    dialogBtn('Next match')!.click()
    const ta = document.querySelector<HTMLTextAreaElement>('dialog.ocr-review textarea')!
    expect(ta.selectionStart).toBe(0)
    expect(ta.selectionEnd).toBe(4)
    dialogBtn('Save with this text')!.click()
    await p
  })

  it('review: Cancel rejects at once and removes the dialog', async () => {
    m.pageTexts = ['']
    const { ctx, calls, ac } = setup()
    const p = def.run(ctx, opts({ review: 'review' }))
    await vi.waitFor(() => expect(document.querySelector('dialog.ocr-review textarea')).toBeTruthy())
    expect(m.destroyed).toBe(1) // the PDF.js copy is already gone during review
    ac.abort()
    await expect(p).rejects.toMatchObject({ name: 'CancelledError' })
    expect(document.querySelector('dialog.ocr-review')).toBeNull()
    expect(calls).toEqual([])
  })

  it('results: search highlights matches and copy sends the text to the clipboard', async () => {
    m.pageTexts = ['', '']
    const writeText = vi.fn().mockResolvedValue(undefined)
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true })
    const { ctx } = setup()
    const shown: HTMLElement[] = []
    await def.run({ ...ctx, detail: el => { shown.push(el) } }, opts())
    const el = shown[0]!
    const find = el.querySelector<HTMLInputElement>('input[type="search"]')!
    find.value = 'hell'
    find.dispatchEvent(new Event('input'))
    expect(el.querySelector('mark')?.textContent).toBe('Hell')
    expect(el.textContent).toContain('2 matches')
    ;[...el.querySelectorAll('button')].find(b => b.textContent === 'Copy the recognised text')!.click()
    await vi.waitFor(() => expect(writeText).toHaveBeenCalled())
    expect(String(writeText.mock.calls[0]![0])).toContain('Hello')
  })

  it('orientation auto: a doubtful page is tried turned, and the winning turn is applied to the page', async () => {
    m.pageTexts = ['']
    m.recognise
      .mockResolvedValueOnce([]) // as displayed: nothing reads
      .mockResolvedValueOnce([]) // 180°: still nothing
      .mockResolvedValueOnce(BLOCKS3) // 90°: reads well
      .mockResolvedValueOnce(BLOCKS3) // 270°: same score, first winner stands
    const { ctx, calls } = setup()
    await def.run(ctx, opts({ orient: 'auto' }))
    expect(m.rotateImageBlob.mock.calls.map(c => c[1])).toEqual([180, 90, 270])
    expect(calls.map(c => c.op)).toEqual(['rotatePages', 'addTextLayer'])
    expect(calls[0]!.args[1]).toEqual([0])
    expect(calls[0]!.args[2]).toBe(90)
    const pages = calls[1]!.args[1] as { imageWidth: number; imageHeight: number; lines: { words: unknown[] }[] }[]
    // Turned a quarter: the recognised image is 3300×2550, not 2550×3300.
    expect([pages[0]!.imageWidth, pages[0]!.imageHeight]).toEqual([3300, 2550])
    expect(pages[0]!.lines[0]!.words).toHaveLength(3)
  })

  it('orientation assume (default): a doubtful page is not tried turned', async () => {
    m.pageTexts = ['']
    m.recognise.mockResolvedValue([])
    const { ctx, calls } = setup()
    await def.run(ctx, opts())
    expect(m.recognise).toHaveBeenCalledTimes(1)
    expect(m.rotateImageBlob).not.toHaveBeenCalled()
    expect(calls.map(c => c.op)).toEqual(['addTextLayer'])
  })

  it('Cancel rejects at once, without waiting for the page, and keeps the engine for the next run', async () => {
    m.pageTexts = ['', '']
    m.recognise.mockImplementation(() => new Promise(() => {})) // never finishes
    const { ctx, ac, calls } = setup()
    const p = def.run(ctx, opts())
    await vi.waitFor(() => expect(m.recognise).toHaveBeenCalled())
    ac.abort()
    await expect(p).rejects.toMatchObject({ name: 'CancelledError' })
    expect(m.stopOcrEngine).not.toHaveBeenCalled()
    expect(calls).toEqual([])
    expect(m.destroyed).toBe(1)
  })

  it('offers the recognised words by page as a disclosure in the results', async () => {
    m.pageTexts = ['', '']
    const { ctx } = setup()
    const shown: HTMLElement[] = []
    await def.run({ ...ctx, detail: el => { shown.push(el) } }, opts())
    expect(shown).toHaveLength(1)
    expect(shown[0]!.querySelector('summary')!.textContent).toBe('Show recognised words')
    expect(shown[0]!.textContent).toContain('Page 1')
    expect(shown[0]!.textContent).toContain('Hello')
  })

  it('leaving the tool stops the engine', async () => {
    def.dispose!()
    await vi.waitFor(() => expect(m.stopOcrEngine).toHaveBeenCalled())
  })

  it('passes engine load failures through', async () => {
    m.pageTexts = ['']
    m.ocrEngine.mockRejectedValue(Object.assign(new Error('x'), { name: 'OcrLoadError' }))
    const { ctx } = setup()
    await expect(def.run(ctx, opts())).rejects.toMatchObject({ name: 'OcrLoadError' })
  })
})
