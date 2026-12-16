import { h } from '../../dom'
import { abortable } from '../../lib/abortable'
import { withBatchPdf } from '../../lib/batch-pdf'
import { CancelledError } from '../../lib/errors'
import { outName } from '../../lib/names'
import { ocrEngine, recognise, stopOcrEngine, type OcrLanguage } from '../../lib/ocr-engine'
import { countDropped, linesFromBlocks, MIN_CONFIDENCE, type TessBlock } from '../../lib/ocr-lines'
import { applyCorrections, findMatches, pageText, pagesToText } from '../../lib/ocr-text'
import { parsePageList } from '../../lib/pages'
import type { OcrPage } from '../../lib/pdf-ocr'
import { renderPageImage, warmRenderer } from '../../lib/render'
import { rotateImageBlob } from '../../lib/scan-image'
import { offlineState } from '../../offline'
import { radioField } from '../../ui/fields'
import { ocrLanguageField } from '../../ui/ocr-language'
import { pageSelect } from '../../ui/page-select'
import '../../ui/batch-thumbnails.css'
import type { ToolDef } from '../types'

// OCR (#22). Pages are rendered with pdf.js on the main thread (as PDF to
// images does), read by Tesseract in its own worker (src/lib/ocr-engine.ts),
// and the words are written back as an invisible
// text layer by the ops worker (src/lib/pdf-ocr.ts). The page itself is not changed.
//
// On top of that: the recognised words can also be saved as a .txt file,
// copied and searched in the results, corrected by the person before saving
// (a review dialog pauses the run; see showReview), and — when asked — a
// page that reads as doubtful is tried turned by a quarter/half turn and,
// if a turn clearly reads better, the page is turned upright in the result
// (via the existing rotatePages op) so the text layer lands correctly.

export interface OcrOptions { language?: OcrLanguage; existing: 'skip' | 'all'; pages: string; downloadText: boolean; review: 'save' | 'review'; orient: 'assume' | 'auto' }

const textLanguage = { eng: 'en', hin: 'hi', guj: 'gu' }
export const OCR_DPI = 300
export const WARN_OCR_PAGES = 20
// A page counts as "already has text" only with at least this many characters of it.
// A page number, Bates stamp, header or one-word caption on a scan does not.
export const MIN_TEXT_CHARS = 40
export const HONEST = 'The result is a searchable copy. It keeps the page pictures and adds the recognised words as invisible text you can search, select and copy. Recognition can be wrong, especially for handwriting, small or faint print, unusual fonts or poor scans, so check anything important.'
export const ALL_HAVE_TEXT = 'Every page to read already has text, so nothing was read. The original is offered unchanged.'
export const NO_TEXT = 'No text was recognised. The scan may be faint, skewed, handwritten or sideways. Check the OCR language and page orientation or try Deskew scans. No searchable text was added.'
const pageList = (idx: number[]) => {
  const shown = idx.slice(0, 10).map(i => i + 1).join(', ')
  return idx.length > 10 ? `${shown} and ${idx.length - 10} more` : shown
}
export const SKIPPED = (idx: number[]) => `${idx.length} ${idx.length === 1 ? 'page already had' : 'pages already had'} text and ${idx.length === 1 ? 'was' : 'were'} left as ${idx.length === 1 ? 'it was' : 'they were'} (${idx.length === 1 ? 'page' : 'pages'} ${pageList(idx)}).`
export const EMPTY_PAGES = (idx: number[]) => `No words were found on ${idx.length === 1 ? 'page' : 'pages'} ${pageList(idx)}. Check the OCR language and that the page is upright, or try the turned-page setting.`
export const STOPPED = (idx: number[]) => `Stopped early: ${idx.length === 1 ? 'page' : 'pages'} ${pageList(idx)} ${idx.length === 1 ? 'was' : 'were'} not read, so ${idx.length === 1 ? 'it has' : 'they have'} no added text.`
export const DROPPED = 'Some words the program was unsure about were left out, so a faint or damaged word may not be searchable.'

// Confidence sum over the words that pass the same bar linesFromBlocks uses;
// the score an orientation trial has to beat clearly.
function wordScore(blocks: TessBlock[] | null | undefined): { words: number; score: number } {
  let words = 0, score = 0
  for (const b of blocks ?? []) for (const p of b.paragraphs ?? []) for (const l of p.lines ?? []) {
    for (const w of l.words ?? []) {
      if (w.text.trim() && (w.confidence ?? 100) >= MIN_CONFIDENCE) { words++; score += w.confidence ?? 100 }
    }
  }
  return { words, score }
}

// Doubtful = reads as almost nothing, or what it reads is mostly unsure —
// the signs of a page that is turned (or upside-down).
const isDoubtful = (blocks: TessBlock[] | null | undefined): boolean => {
  const { words, score } = wordScore(blocks)
  return words < 3 || (words > 0 && score / words < 40)
}

async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text)
    return true
  } catch { return false }
}

/** The results panel: search (with <mark> highlights), copy, and the words by page. */
function textDetail(pages: OcrPage[], lang: string): HTMLElement {
  const texts = pages.map(p => pageText(p.lines))
  const bodies = texts.map(t => h('p', { lang }, t))
  const note = h('p', { class: 'hint', 'aria-live': 'polite' })
  const search = h('input', { type: 'search', autocomplete: 'off', spellcheck: 'false', 'aria-label': 'Find in the recognised words', placeholder: 'Find in the recognised words…' })
  const render = (q: string) => {
    let total = 0
    bodies.forEach((el, i) => {
      const text = texts[i]!
      if (!q.trim()) { el.replaceChildren(document.createTextNode(text)); return }
      const { matches } = findMatches([text], q)
      total += matches.length
      const nodes = document.createDocumentFragment()
      let pos = 0
      for (const m of matches) {
        if (m.start > pos) nodes.append(text.slice(pos, m.start))
        nodes.append(h('mark', {}, text.slice(m.start, m.end)))
        pos = m.end
      }
      if (pos < text.length) nodes.append(text.slice(pos))
      el.replaceChildren(nodes)
    })
    return total
  }
  search.addEventListener('input', () => {
    const q = search.value
    const total = render(q)
    note.textContent = !q.trim() ? '' : total ? `${total} ${total === 1 ? 'match' : 'matches'}` : 'No matches'
  })
  const copy = h('button', { type: 'button', class: 'ocr-copy' }, 'Copy the recognised text')
  copy.addEventListener('click', () => {
    void copyText(pagesToText(pages)).then(ok => {
      note.textContent = ok ? 'Copied.' : 'Select the text below and copy it manually.'
    })
  })
  return h('details', { class: 'ocr-words' }, h('summary', {}, 'Show recognised words'),
    h('div', { class: 'ocr-tools' },
      h('label', { class: 'ocr-find' }, 'Find ', search),
      copy, note),
    ...pages.map((pg, i) => h('div', {}, h('h3', {}, `Page ${pg.index + 1}`), bodies[i]!)))
}

/**
 * The correction step: a dialog (appended to the body, because the tool page
 * keeps its own form inert while a run is busy) with one editable box per
 * read page, a find box that walks through matches, and a copy button.
 * Resolves with the edited texts; Cancel (`signal`) rejects, "Stop and
 * keep what's done" (`finish`) settles with the text as it stands.
 * Escape cancels rather than accepting edits.
 */
function showReview(pages: OcrPage[], lang: string, signal: AbortSignal, finish?: AbortSignal): Promise<string[]> {
  return new Promise<string[]>((resolve, reject) => {
    let settled = false
    const originals = pages.map(p => pageText(p.lines))
    const areas = pages.map(pg => {
      const ta = h('textarea', { lang, rows: '8', autocomplete: 'off', spellcheck: 'false', id: `ocr-review-page-${pg.index + 1}`, 'aria-label': `Recognised text, page ${pg.index + 1}` })
      ta.value = pageText(pg.lines)
      return ta
    })
    const note = h('p', { class: 'hint', 'aria-live': 'polite' })
    const searchNote = h('span', { class: 'hint', 'aria-live': 'polite' })
    const search = h('input', { type: 'search', id: 'ocr-review-find', autocomplete: 'off', spellcheck: 'false', placeholder: 'Find…' })
    let cursor = -1
    const searchNow = () => {
      cursor = -1
      const { total } = findMatches(areas.map(a => a.value), search.value)
      searchNote.textContent = !search.value.trim() ? '' : total ? `${total} ${total === 1 ? 'match' : 'matches'}` : 'No matches'
    }
    const nextMatch = () => {
      const { matches } = findMatches(areas.map(a => a.value), search.value)
      if (!matches.length) { searchNow(); return }
      cursor = (cursor + 1) % matches.length
      const m = matches[cursor]!
      const ta = areas[m.page]!
      ta.focus()
      ta.setSelectionRange(m.start, m.end)
      searchNote.textContent = `${cursor + 1} of ${matches.length}`
    }
    search.addEventListener('input', searchNow)
    for (const area of areas) area.addEventListener('input', searchNow)
    search.addEventListener('keydown', e => { if ((e as KeyboardEvent).key === 'Enter') { e.preventDefault(); nextMatch() } })
    const nextBtn = h('button', { type: 'button' }, 'Next match')
    nextBtn.addEventListener('click', nextMatch)
    const copyBtn = h('button', { type: 'button', class: 'ocr-copy' }, 'Copy the text so far')
    copyBtn.addEventListener('click', () => {
      const text = pages.map((pg, i) => `Page ${pg.index + 1}\n${areas[i]!.value}`).join('\n\n')
      void copyText(text).then(ok => {
        note.textContent = ok ? 'Copied.' : 'Copying did not work here; select the text and copy it yourself.'
      })
    })
    const values = () => areas.map(a => a.value)
    const cleanup = () => {
      signal.removeEventListener('abort', onAbort)
      finish?.removeEventListener('abort', onFinish)
      if (dialog.open) dialog.close?.()
      dialog.remove()
    }
    const settle = (vals: string[]) => {
      if (settled) return
      settled = true
      cleanup()
      resolve(vals)
    }
    const onAbort = () => {
      if (settled) return
      settled = true
      cleanup()
      reject(new CancelledError('cancelled'))
    }
    const onFinish = () => settle(values())
    const saveBtn = h('button', { type: 'button', class: 'primary' }, 'Save with this text')
    saveBtn.addEventListener('click', () => settle(values()))
    const discardBtn = h('button', { type: 'button' }, 'Discard my corrections')
    discardBtn.addEventListener('click', () => settle([...originals]))
    const cancel = h('button', { type: 'button', click: onAbort }, 'Cancel run')
    const dialog = h('dialog', { class: 'ocr-review', 'aria-label': 'Check and correct the recognised text' },
      h('h2', {}, 'Check the recognised text'),
      h('p', { class: 'hint' }, 'Your corrections change the searchable words and any text file you requested. Keep the line breaks where possible so the words line up with the scan. The page pictures stay the same.'),
      h('div', { class: 'ocr-tools' },
        h('label', { class: 'ocr-find', for: 'ocr-review-find' }, 'Find '), search, searchNote, nextBtn, copyBtn, note),
      ...pages.map((pg, i) => h('div', { class: 'field' }, h('label', { for: areas[i]!.id }, `Page ${pg.index + 1}`), areas[i]!)),
      h('div', { class: 'ocr-review-actions' }, cancel, discardBtn, saveBtn))
    dialog.addEventListener('cancel', onAbort)
    dialog.addEventListener('close', onAbort)
    signal.addEventListener('abort', onAbort, { once: true })
    finish?.addEventListener('abort', onFinish, { once: true })
    document.body.append(dialog)
    if (dialog.showModal) dialog.showModal()
    else dialog.open = true
    if (signal.aborted) onAbort()
    else if (finish?.aborted) onFinish()
    else areas[0]?.focus()
  })
}

// Cancel leaves the engine running: the page being read finishes in the background and a later
// run reuses it, which also works offline without a saved copy of the app.
// Leaving the tool stops it.
const def: ToolDef<OcrOptions> = {
  canFinishEarly: true,
  dispose: stopOcrEngine,
  form({ files, signal }) {
    // Start pdf.js and the OCR engine while the user reads the options, so a
    // run can also work if the connection drops after this point.
    void warmRenderer().catch(() => {})
    const language = ocrLanguageField()
    const warm = () => {
      const model = language.get()
      // Tesseract queues language changes. A stalled download of an unsaved
      // model would block even a saved one, so leave that download to Run.
      void offlineState().then(state => {
        if (signal.aborted || language.get() !== model) return
        if (state.kind === 'off' || state.kind === 'unsupported' || (state.kind === 'ready' && state.parts.includes(model))) {
          return ocrEngine(model)
        }
      }).catch(() => { /* reported by run() */ })
    }
    language.onChange(warm)
    warm()
    const existing = radioField<OcrOptions['existing']>('Pages that already have text', [['skip', 'Skip them'], ['all', 'Read them too']], 'skip',
      `Pages with ${MIN_TEXT_CHARS} or more characters of selectable text usually need no OCR; reading them again can add duplicate search results.`)
    const total = files[0]?.pageCount ?? 0
    const pages = pageSelect(files[0]!, { label: 'Pages to read', value: 'all', hint: 'Click pages above, or type all or a list like 1-3, 5.', signal, bounded: true })
    const orient = radioField<OcrOptions['orient']>('Turned pages', [['assume', 'Assume pages are upright'], ['auto', 'Detect and turn them upright']], 'assume',
      'Detecting tries a doubtful page turned three more ways, so it takes longer on those pages. A page found turned is set upright in the result.')
    const download = h('input', { type: 'checkbox' })
    const downloadText = h('div', { class: 'field' },
      h('label', { class: 'choice' }, download, h('span', {}, 'Also save the recognised text as a .txt file')))
    const review = radioField<OcrOptions['review']>('Check the text', [['save', 'Save straight away'], ['review', 'Let me correct it first']], 'save',
      'Correcting pauses before saving and shows the recognised text page by page, so mistakes can be fixed in the searchable copy.')
    const warn = h('p', { class: 'notice', hidden: true, 'aria-live': 'polite' })
    const update = () => {
      let n = 0
      try { n = parsePageList(pages.get(), total).length } catch { /* shown by read() */ }
      warn.hidden = n <= WARN_OCR_PAGES
      warn.textContent = n > WARN_OCR_PAGES ? `${n} pages will be read. Reading each page takes a few seconds or more, so this can take a while; use Pages to read fewer.` : ''
    }
    pages.input.addEventListener('input', update)
    update()
    return {
      el: h('div', {}, language.el, existing.el, pages.el, orient.el, downloadText, review.el, h('p', { class: 'hint' }, HONEST), warn),
      read(count = total) {
        parsePageList(pages.get(), count)
        pages.hide?.()
        return { language: language.get(), existing: existing.get(), pages: pages.get(), orient: orient.get(), downloadText: download.checked, review: review.get() }
      },
    }
  },

  async run({ files, ops, signal, finish, progress, warn, detail }, opts) {
    const f = files[0]!
    if (signal.aborted) throw new CancelledError()
    const language = opts.language ?? 'eng'
    let pages: OcrPage[] = []
    const skipped: number[] = []
    const rotations: { index: number; by: 90 | 180 | 270 }[] = []
    let dropped = 0
    const { total, unread } = await withBatchPdf(f.bytes, signal, async doc => {
      if (signal.aborted) throw new CancelledError()
      const chosen = parsePageList(opts.pages ?? 'all', doc.numPages)
      const total = chosen.length
      progress(0, total, 'Loading text recognition…')
      const engine = await abortable(ocrEngine(language), signal)
      let stoppedAt = -1 // index into `chosen` of the first page not read, when the person stopped early
      for (const [n, i] of chosen.entries()) {
        if (signal.aborted) throw new CancelledError('cancelled')
        if (finish?.aborted) { stoppedAt = n; break }
        const label = `Reading page ${i + 1}${total > 1 ? ` (${n + 1} of ${total})` : ''}`
        progress(n, total, `${label}…`)
        const page = await doc.getPage(i + 1)
        if (opts.existing === 'skip') {
          const tc = await page.getTextContent()
          const chars = tc.items.reduce((sum, it) => sum + ('str' in it ? it.str.trim().length : 0), 0)
          if (chars >= MIN_TEXT_CHARS) { page.cleanup(); skipped.push(i); continue }
        }
        if (signal.aborted) throw new CancelledError()
        const img = await renderPageImage(doc, i, { dpi: OCR_DPI, format: 'image/png' }, signal)
        const widthIn = page.getViewport({ scale: 1 }).width / 72
        const dpi = Math.max(70, Math.round(img.width / widthIn))
        // The status line is read out as it changes, so it is updated in 10 % steps; the bar tracks pages.
        let step = -1
        const recognisePage = (blob: Blob) => {
          if (signal.aborted) throw new CancelledError()
          return abortable(recognise(engine, blob, dpi, p => {
            const s = Math.floor(p * 10)
            if (!signal.aborted && s !== step) { step = s; progress(n, total, `${label} (${s * 10}%)…`) }
          }), signal)
        }
        let blocks = await recognisePage(img.blob)
        let rotation = 0
        if (opts.orient === 'auto' && isDoubtful(blocks)) {
          const baseScore = wordScore(blocks).score
          let best: { deg: number; blocks: typeof blocks; score: number } | null = null
          for (const deg of [180, 90, 270]) {
            if (signal.aborted) throw new CancelledError('cancelled')
            progress(n, total, `${label} (checking if the page is turned)…`)
            const tried = await recognisePage(await rotateImageBlob(img.blob, deg))
            const score = wordScore(tried).score
            if (!best || score > best.score) best = { deg, blocks: tried, score }
          }
          // Only a clearly better turn is believed, so faint print is not turned by mistake.
          const winner = best && best.score > baseScore * 2 ? best : null
          if (winner?.blocks) {
            blocks = winner.blocks
            rotation = winner.deg
          }
        }
        const lines = linesFromBlocks(blocks)
        dropped += countDropped(blocks)
        if (rotation) rotations.push({ index: i, by: rotation as 90 | 180 | 270 })
        const sideways = rotation % 180 !== 0
        pages.push({ index: i, imageWidth: sideways ? img.height : img.width, imageHeight: sideways ? img.width : img.height, lines })
      }
      return { total, unread: stoppedAt < 0 ? [] : chosen.slice(stoppedAt) }
    })
    if (signal.aborted) throw new CancelledError()
    if (unread.length) warn(STOPPED(unread))
    if (!pages.length) {
      if (!unread.length) warn(ALL_HAVE_TEXT)
      return [{ name: outName(f.name, '', 'pdf'), type: 'application/pdf', bytes: f.bytes.slice() }]
    }
    if (opts.review === 'review' && !finish?.aborted) {
      progress(total, total, 'Check the recognised text before saving…')
      const edited = await showReview(pages, textLanguage[language], signal, finish)
      pages = pages.map((p, k) => applyCorrections(p, edited[k]!))
    }
    const finalWords = pages.reduce((sum, p) => sum + p.lines.reduce((a, l) => a + l.words.length, 0), 0)
    const empty = pages.filter(p => !p.lines.length).map(p => p.index)
    // Turn any sideways pages upright first, so the text layer (written
    // against the page as displayed) lines up with the turned page.
    let bytes: Uint8Array = f.bytes
    for (const by of [90, 180, 270] as const) {
      const idx = rotations.filter(r => r.by === by).map(r => r.index)
      if (idx.length) bytes = await ops.run('rotatePages', [bytes, idx, by], signal)
    }
    progress(total, total, 'Adding the text layer…')
    const out = await ops.run('addTextLayer', [bytes, pages], signal)
    if (finalWords && detail) {
      // The recognised words, page by page, so a wrong or missing word can be spotted without opening the file.
      detail(textDetail(pages, textLanguage[language]))
    }
    if (skipped.length) warn(SKIPPED(skipped))
    if (rotations.length) warn(`Turned ${rotations.length === 1 ? 'page' : 'pages'} ${pageList(rotations.map(r => r.index))}. Check the orientation before saving.`)
    if (!finalWords) warn(NO_TEXT)
    else if (empty.length) warn(EMPTY_PAGES(empty))
    if (dropped) warn(DROPPED)
    const outs = [{ name: outName(f.name, 'ocr', 'pdf'), type: 'application/pdf', bytes: out }]
    if (opts.downloadText && finalWords) {
      outs.push({ name: outName(f.name, 'ocr', 'txt'), type: 'text/plain;charset=utf-8', bytes: new TextEncoder().encode(pagesToText(pages)) })
    }
    return outs
  },
}
export default def
