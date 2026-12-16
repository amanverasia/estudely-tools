import { h } from '../dom'
import { CancelledError, ValidationError } from '../lib/errors'
import type { ImageInput } from '../lib/pdf-images'
import { numberField, radioField } from '../ui/fields'
import type { Setup } from './types'

const width = 595, height = 842, margin = 48, pagesMax = 25

export function wrapText(text: string, fits: (line: string) => boolean, maxLines: number) {
  const lines: string[] = []
  const graphemes = new Intl.Segmenter(undefined, { granularity: 'grapheme' })
  function push(line: string) {
    if (lines.length >= maxLines) throw new ValidationError('This would need more than 25 pages. Try a smaller font or less text.')
    lines.push(line.trimEnd())
  }
  for (const paragraph of text.replace(/\r\n?/g, '\n').replace(/\n$/, '').split('\n')) {
    const start = lines.length
    let line = ''
    for (const [word] of paragraph.replace(/\t/g, '    ').matchAll(/\s+|\S+/gu)) {
      if (fits(line + word)) { line += word; continue }
      if (line) { push(line); line = '' }
      if (!word.trim()) continue
      if (fits(word)) { line = word; continue }
      // Split long unspaced text only between graphemes, never inside a
      // combining sequence. Measure whole runs so scripts can shape together.
      const units = Array.from(graphemes.segment(word), part => part.segment)
      for (let at = 0; at < units.length;) {
        let lo = at + 1, hi = Math.min(units.length, at + 512)
        while (lo < hi) {
          const mid = Math.ceil((lo + hi) / 2)
          if (fits(units.slice(at, mid).join(''))) lo = mid
          else hi = mid - 1
        }
        line = units.slice(at, lo).join('')
        at = lo
        if (at < units.length) push(line)
      }
    }
    if (line || lines.length === start) push(line)
  }
  return lines
}

export const textPdf: Setup = ({ options }) => {
  const size = numberField('Font size (pt)', { value: 12, min: 9, max: 24 })
  size.input.required = true
  const family = radioField('Font', [['sans-serif', 'Sans serif'], ['serif', 'Serif'], ['monospace', 'Monospace']], 'sans-serif')
  options.append(h('div', { class: 'field-row' }, size.el, family.el), h('p', {},
    'A4 pages are saved as images. Text cannot be selected or searched. Check that your device has fonts for your script. Limit: 25 pages and 100,000 characters.'))
  return {
    async run(ctx) {
      if (ctx.signal.aborted) throw new CancelledError()
      if (!ctx.text.trim()) throw new ValidationError('Enter some text to print.')
      if (ctx.text.length > 100_000) throw new ValidationError('Print a shorter section, under 100,000 characters.')
      const font = size.get(), leading = font * 1.5
      const perPage = Math.floor((height - 2 * margin) / leading)
      const canvas = h('canvas', { width: width * 2, height: height * 2 })
      const images: ImageInput[] = []
      try {
        const g = canvas.getContext('2d', { alpha: false })
        if (!g) throw new ValidationError('This browser could not draw the page. Try closing other tabs.')
        g.scale(2, 2)
        g.font = `${font}px ${family.get()}`
        g.textAlign = 'left'
        const lines = wrapText(ctx.text, line => g.measureText(line).width <= width - 2 * margin, pagesMax * perPage)
        const pages = Math.ceil(lines.length / perPage)
        for (let p = 0; p < pages; p++) {
          if (ctx.signal.aborted) throw new CancelledError()
          ctx.progress('Rendering text', p, pages)
          g.fillStyle = '#fff'
          g.fillRect(0, 0, width, height)
          g.fillStyle = '#000'
          const page = lines.slice(p * perPage, (p + 1) * perPage)
          page.forEach((line, i) => g.fillText(line, margin, margin + font + leading * i))
          const blob = await new Promise<Blob | null>(resolve => canvas.toBlob(resolve, 'image/jpeg', 0.96))
          if (!blob) throw new ValidationError('This browser could not save a page. Try a shorter section.')
          images.push({ type: 'image/jpeg', bytes: new Uint8Array(await blob.arrayBuffer()) })
        }
      } finally {
        canvas.width = canvas.height = 0
      }
      if (ctx.signal.aborted) throw new CancelledError()
      ctx.progress('Building PDF', images.length, images.length)
      const bytes = await ctx.ops.run('imagesToPdf', [images, { pageSize: 'a4', margin: 0 }], ctx.signal, {
        transfer: images.map(image => image.bytes.buffer),
      })
      return [{ name: 'text.pdf', type: 'application/pdf', bytes }]
    },
  }
}
