// @vitest-environment jsdom
import { Canvas } from '@napi-rs/canvas'
import { PDFDocument } from 'pdf-lib'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { CancelledError, ValidationError } from '../lib/errors'
import { imagesToPdf } from '../lib/pdf-images'
import { replaceText } from '../worker/text-replace'
import setup from './text'
import { decodeFile, encodeFile } from './text-encoding'
import { wrapText } from './text-pdf'
import { runReplacement } from './text-replace'
import {
  cleanWhitespace, compareText, convertCase, extractLinks, inspectUnicode, invisibles,
  numerals, sortLines, uniqueLines, unwrap, wordReport,
} from './text-tools'
import type { Editor, Run } from './types'

afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

function editor(id: Editor['id']) {
  const options = document.createElement('div'), text = document.createElement('textarea')
  const controller = new AbortController()
  const op = setup({ id, options, text, signal: controller.signal, changed: vi.fn() })
  const ctx: Run = { text: '', files: [], signal: controller.signal, ops: {} as Run['ops'],
    progress: vi.fn(), note: vi.fn(), detail: vi.fn() }
  function input(value: string) {
    text.value = value
    text.dispatchEvent(new Event('input'))
  }
  return { options, text, controller, input, op, ctx, run: () => op.run({ ...ctx, text: text.value }) }
}

describe('writing and lines', () => {
  it('updates counts while typing and distinguishes graphemes, words and UTF-8 bytes', () => {
    vi.useFakeTimers()
    const counter = editor('word-count')
    counter.input('é 👩‍💻')
    vi.runOnlyPendingTimers()
    const live = counter.options.querySelector('[aria-live]')!.textContent
    expect(live).toContain('Words: 1')
    expect(live).toContain('Characters: 3')
    expect(live).toContain('Characters without whitespace: 2')
    expect(live).toContain('UTF-8 bytes: 15')
    counter.input('Hello world!\n\nNext sentence.')
    vi.runOnlyPendingTimers()
    expect(counter.options.textContent).toContain('Sentences: 2 · Lines: 3 · Paragraphs: 2')
    expect(wordReport('One two three', 60)).toContain('0 min 3 sec')
  })

  it('converts title and sentence case without breaking contractions', () => {
    expect(convertCase("élÈVE don't STOP", 'title')).toBe("Élève Don't Stop")
    expect(convertCase('ONE! “tWO”\nthree', 'sentence')).toBe('One! “Two”\nThree')
  })

  it('compares by line and reports whitespace-only and final newline changes', () => {
    expect(compareText('a\nb\nc', 'a\nd\nc', false, true)).toEqual({ added: 1, removed: 1, report: '- b\n+ d' })
    expect(compareText(' a ', 'a', true, false).report).toBe('No differences found.')
    expect(compareText('a\n', 'a', false, false).report).toContain('No newline at end')
  })

  it('keeps the first original spelling and a final line terminator when ordering', () => {
    expect(uniqueLines(' a \r\nB\r\nA\r\nb\r\n', true, true)).toBe(' a \nB\n')
    const lines = 'a10\na1\na2\n'
    expect(sortLines(lines, 'asc', false)).toBe('a1\na2\na10\n')
    expect(sortLines(lines, 'reverse', false)).toBe('a2\na1\na10\n')
    expect(sortLines(lines, 'shuffle', false).split('\n').sort()).toEqual(lines.split('\n').sort())
  })

  it('tidies repeated tabs and blank lines or unwraps into distinct paragraphs', () => {
    expect(cleanWhitespace('  a\t\tb  \n \n \nc\n', true, true, 'one')).toBe('a b\n\nc\n')
    const wrapped = ' A long ex-\n ample\n  text.\n \n Next. '
    expect(unwrap(wrapped, true, true)).toBe('A long example text.\n\nNext.')
    expect(unwrap(wrapped, false, false)).toBe('A long ex- ample text. Next.')
  })

  it('extracts unique contacts in order without adding surrounding punctuation', () => {
    const sample = 'A+b@example.org, (https://example.invalid/a_(b)). A+b@example.org www.example.invalid!'
    expect(extractLinks(sample, 'all')).toEqual(['A+b@example.org', 'https://example.invalid/a_(b)', 'www.example.invalid'])
    expect(extractLinks(sample, 'emails')).toEqual(['A+b@example.org'])
  })

  it('generates the requested paragraph and sentence counts without a text input', async () => {
    const generator = editor('lorem')
    const fields = generator.options.querySelectorAll('input')
    fields[0]!.value = '2'
    fields[1]!.value = '3'
    const [out] = await generator.run()
    const text = await (out!.bytes as Blob).text()
    expect(text).toMatch(/^Lorem ipsum /)
    expect(text.split('\n\n').map(p => p.match(/\./g)?.length)).toEqual([3, 3])
  })
})

describe('characters and original bytes', () => {
  it('transliterates mixed digits without rounding, changing punctuation or dropping zeroes', () => {
    const original = 'ID 00०૧૨३৪: -90071992547409931234.50'
    const gu = numerals(original, 'gu')
    expect(gu).toBe('ID ૦૦૦૧૨૩৪: -૯૦૦૭૧૯૯૨૫૪૭૪૦૯૯૩૧૨૩૪.૫૦')
    expect(numerals(numerals(gu, 'hi'), 'en')).toBe('ID 000123৪: -90071992547409931234.50')
  })

  it('inspects supplementary characters and reveals hidden formatting without executing bidi controls', () => {
    expect(inspectUnicode('🌱')).toContain('🌱\tU+1F331\tF0 9F 8C B1\tD83C DF31')
    const hidden = 'a\u00a0b\u200b\u202e\t\n'
    expect(invisibles(hidden, false, false).result).toBe('a[NBSP]b[ZERO WIDTH SPACE][U+202E][TAB][LF]\n')
    expect(invisibles(hidden, true, false).result).toBe('a b\t\n')
  })

  it('round-trips supplementary characters, CRLF, Hindi and Gujarati in both UTF-16 byte orders', () => {
    const text = 'નમસ્તે\r\nनमस्ते 🌱'
    for (const format of ['utf-16le', 'utf-16be', 'utf-8-bom', 'utf-8'] as const) {
      expect(decodeFile(encodeFile(text, format), 'auto')).toBe(text)
    }
    expect([...encodeFile('A', 'utf-16be')]).toEqual([0xfe, 0xff, 0, 65])
    expect(() => decodeFile(Uint8Array.of(0xff), 'utf-16le')).toThrow(ValidationError)
  })

  it('reads the selected file instead of mojibake, then respects edits to the text', async () => {
    const tool = editor('encoding')
    tool.ctx.files = [new File([encodeFile('नमस्ते\r\n🌱', 'utf-16le')], 'ESDY-LEAK-7f3a9c.txt')]
    tool.op.selection!(tool.ctx.files)
    tool.text.readOnly = true
    tool.input('�')
    tool.text.readOnly = false
    const convert = async () => new TextDecoder().decode((await tool.run())[0]!.bytes as Uint8Array)
    expect(await convert()).toBe('नमस्ते\r\n🌱')
    tool.input('edited')
    expect(await convert()).toBe('edited')
  })

  it('preserves Windows-1252 punctuation and rejects a lossy conversion', () => {
    const legacy = Uint8Array.of(0x93, 0x80, 0x94)
    expect(decodeFile(legacy, 'windows-1252')).toBe('“€”')
    expect(encodeFile('“€”', 'windows-1252')).toEqual(legacy)
    expect(() => encodeFile('નમસ્તે', 'windows-1252')).toThrow(ValidationError)
    expect(() => decodeFile(legacy, 'auto')).toThrow(ValidationError)
  })
})

describe('find and replace', () => {
  const request = { text: 'a.b A.B', find: '.', replacement: '$1', regex: false, all: true, ignoreCase: false }
  it('keeps literal dollars literal and expands numbered groups only in regex mode', () => {
    expect(replaceText(request)).toEqual({ result: 'a$1b A$1B', count: 2 })
    expect(replaceText({ ...request, find: '(a)\\.(b)', regex: true, ignoreCase: true, replacement: '$2$1' }))
      .toEqual({ result: 'ba BA', count: 2 })
    expect(replaceText({ ...request, regex: true, find: '^', all: false, replacement: '>' }))
      .toEqual({ result: '>a.b A.B', count: 1 })
  })

  it('returns fixed errors for invalid private patterns and bounds expansion', () => {
    expect(replaceText({ ...request, regex: true, find: '(ESDY-LEAK-7f3a9c' })).toEqual({ error: 'pattern' })
    expect(replaceText({ ...request, text: '.'.repeat(1100), replacement: 'x'.repeat(4096) })).toEqual({ error: 'large' })
  })

  it('terminates a non-responsive worker on timeout and cancellation', async () => {
    vi.useFakeTimers()
    const terminate = vi.fn()
    vi.stubGlobal('Worker', class { terminate = terminate; postMessage() {} })
    const ac = new AbortController()
    const delayed = runReplacement(request, ac.signal)
    vi.runOnlyPendingTimers()
    await expect(delayed).rejects.toThrow(/too long/)
    const cancelled = runReplacement(request, ac.signal)
    ac.abort()
    await expect(cancelled).rejects.toThrow(CancelledError)
    expect(terminate).toHaveBeenCalledTimes(2)
  })
})

it('renders live Markdown and exports static, inert HTML or the untouched source', async () => {
  vi.useFakeTimers()
  const tool = editor('markdown')
  const source = '# Heading\n\n**Bold** [link](javascript:alert(1)) ![alt](https://example.invalid/image)\n\n<img src=x onerror=alert(1)>\n\n<script>test()</script>'
  tool.input(source)
  vi.runOnlyPendingTimers()
  const article = tool.options.querySelector('article')!
  expect(article.querySelector('h1')?.textContent).toBe('Heading')
  expect(article.querySelector('strong')?.textContent).toBe('Bold')
  expect(article.textContent).toContain('link alt')
  expect(article.querySelector('a, img, script, [src], [href], [style], [onerror]')).toBeNull()
  const [out] = await tool.run()
  expect(out!.type).toBe('application/octet-stream')
  const html = await (out!.bytes as Blob).text()
  expect(html).toContain('&lt;script&gt;test()&lt;/script&gt;')
  expect(html).not.toMatch(/javascript:|https:|<img|<script/)
  tool.options.querySelector<HTMLInputElement>('input[value=md]')!.click()
  expect(await ((await tool.run())[0]!.bytes as Blob).text()).toBe(source)
})

describe('A4 text pages', () => {
  it('preserves blank lines and grapheme boundaries and rejects excess pages', () => {
    const fits = (line: string) => line.length <= 3
    expect(wrapText('a b\n\n🌱é🌱', fits, 6)).toEqual(['a b', '', '🌱', 'é', '🌱'])
    expect(() => wrapText('a\nb\nc', fits, 2)).toThrow(ValidationError)
  })

  it('builds a multipage A4 PDF from real canvas images', async () => {
    const canvas = new Canvas(1190, 1684)
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(canvas.getContext('2d') as unknown as CanvasRenderingContext2D)
    vi.spyOn(HTMLCanvasElement.prototype, 'toBlob').mockImplementation(done => {
      done(new Blob([new Uint8Array(canvas.toBuffer('image/jpeg'))], { type: 'image/jpeg' }))
    })
    const tool = editor('text-pdf')
    tool.input('Hello नमस्ते નમસ્તે\n'.repeat(50))
    tool.ctx.ops.run = vi.fn((_, args) => imagesToPdf(...args as Parameters<typeof imagesToPdf>)) as Run['ops']['run']
    const [out] = await tool.run()
    const pdf = await PDFDocument.load(out!.bytes as Uint8Array)
    expect(pdf.getPageCount()).toBe(2)
    expect(pdf.getPage(0).getSize()).toEqual({ width: 595.28, height: 841.89 })
  })
})
