import { h } from '../../dom'
import { CancelledError, ValidationError } from '../../lib/errors'
import { missingGlyphWarning } from '../../lib/glyph-warning'
import { outName } from '../../lib/names'
import { pageNumberText, type DigitSet } from '../../lib/page-number-text'
import type { NumberPosition, PageNumberOptions } from '../../lib/pdf-stamp'
import type { TextImage } from '../../lib/pdf-stamp'
import { isWinAnsiText } from '../../lib/winansi'
import { numberField, radioField, textField } from '../../ui/fields'
import { pagesField } from '../../ui/pages-field'
import { formatRange } from '../../lib/pages'
import type { ToolDef } from '../types'

const def: ToolDef<PageNumberOptions> = {
  form({ files }) {
    const pages = pagesField('Pages to number', files[0]?.pageCount ?? 0)
    const pos = radioField<NumberPosition>('Position', [
      ['bottom-center', 'Bottom centre'], ['bottom-left', 'Bottom left'], ['bottom-right', 'Bottom right'],
      ['top-center', 'Top centre'], ['top-left', 'Top left'], ['top-right', 'Top right'],
    ], 'bottom-center')
    const format = radioField<PageNumberOptions['format']>('Format', [['n', '1'], ['n-of-total', '1 of N'], ['page-n', 'Page 1']], 'n')
    const start = numberField('Start at', { value: 1, min: 0, hint: 'The number printed on the first page that is numbered.' })
    const size = numberField('Size', { value: 10, min: 6, max: 36 })
    const margin = numberField('Distance from the edge', { value: 28, min: 8, max: 120, hint: 'In points (72 to an inch). Raise it to clear a footer.' })
    const digits = radioField<DigitSet>('Digits', [
      ['latin', '0 1 2 3 (Latin)'], ['devanagari', '० १ २ ३ (Devanagari)'], ['arabic-indic', '٠ ١ ٢ ٣ (Arabic-Indic)'],
      ['persian', '۰ ۱ ۲ ۳ (Persian)'], ['bengali', '০ ১ ২ ৩ (Bengali)'], ['thai', '๐ ๑ ๒ ๓ (Thai)'],
    ], 'latin', 'Other digits and words are drawn as a picture using your device’s fonts.')
    const pageWord = textField('Word for “Page”', { value: 'Page', hint: 'Used by the “Page 1” format. Any language.' })
    const ofWord = textField('Word for “of”', { value: 'of', hint: 'Used by the “1 of N” format, where N is the last number. Any language.' })
    return {
      el: (() => {
        // Only the words the chosen format uses are shown.
        const sync = () => { pageWord.el.hidden = format.get() !== 'page-n'; ofWord.el.hidden = format.get() !== 'n-of-total' }
        format.onChange(sync); sync()
        return h('div', {}, pages.el, pos.el, format.el, start.el, size.el, margin.el, digits.el, pageWord.el, ofWord.el)
      })(),
      read(count) {
        const st = start.get(), sz = size.get()
        if (!Number.isInteger(st) || st < 0) throw new ValidationError('Start must be a whole number, 0 or more.')
        if (!Number.isFinite(sz) || sz < 6 || sz > 36) throw new ValidationError('Size must be between 6 and 36.')
        const mg = margin.get()
        if (!Number.isFinite(mg) || mg < 8 || mg > 120) throw new ValidationError('Distance from the edge must be between 8 and 120.')
        return { position: pos.get(), format: format.get(), start: st, fontSize: sz, margin: mg, digits: digits.get(), pageWord: pageWord.get(), ofWord: ofWord.get(), pages: pages.read(count) }
      },
    }
  },
  async run({ files, ops, signal, progress, warn }, opts) {
    const f = files[0]!
    let o = opts
    const count = o.pages ? o.pages.length : f.pageCount ?? await ops.run('pageCount', [f.bytes], signal)
    const last = o.start + count - 1
    const texts = Array.from({ length: count }, (_, i) => pageNumberText(o.start + i, last, o))
    if (!o.textImages && !texts.every(isWinAnsiText)) {
      // Non-Latin digits or words: draw each distinct number with the browser's
      // text engine and embed it as a PNG (one per page, since every number differs).
      const { renderTextPng } = await import('../../lib/stamp-image')
      const done = new Map<string, TextImage>()
      const missing = new Set<string>()
      for (const [i, t] of texts.entries()) {
        if (signal.aborted) throw new CancelledError('cancelled')
        if (!done.has(t)) {
          let img: Awaited<ReturnType<typeof renderTextPng>>
          try { img = await renderTextPng(t, { fontSizePt: o.fontSize, color: 'ink', weight: 400 }) } catch (e) {
            if (e instanceof ValidationError) throw e
            throw new ValidationError('Your browser couldn’t draw this text as a picture. Try a different browser.')
          }
          for (const m of img.missing ?? []) missing.add(m)
          done.set(t, { png: img.png, widthPt: img.widthPt, heightPt: img.heightPt })
        }
        if (i % 20 === 0 || i === count - 1) progress(i + 1, count, 'Drawing page numbers')
      }
      const note = missingGlyphWarning([...missing], 'page numbers')
      if (note) warn(note)
      o = { ...o, textImages: texts.map(t => done.get(t)!) }
    }
    const bytes = await ops.run('addPageNumbers', [f.bytes, o], signal)
    if (o.pages) warn(`Numbered pages ${formatRange(o.pages).replace(/_/g, ', ')}, starting at ${o.start}.`)
    return [{ name: outName(f.name, 'numbered', 'pdf'), type: 'application/pdf', bytes }]
  },
}
export default def
