import { h } from '../dom'
import { withBatchRenderer } from '../lib/batch-render'
import { userMessage, ValidationError } from '../lib/errors'
import { safeBase } from '../lib/names'
import type { OutSpec } from '../tools/types'
import { type radioField, textField } from '../ui/fields'
import { bitmap, contain, context, encode, ext, type Format, hint, num, row, withoutCanvasExif } from './pixels'
import type { Editor, Operation } from './types'

interface Settings { side: number; format: Format; quality: number }

async function convert(file: File, settings: Settings, signal: AbortSignal) {
  const { side, format, quality } = settings
  const src = await bitmap(file, signal)
  const original = `${src.width} × ${src.height} px`
  let canvas: HTMLCanvasElement | undefined
  let encoded: Blob, dimensions: string
  try {
    try {
      signal.throwIfAborted()
      const dest = contain(src, { width: side, height: side }, false)
      const g = context(dest.width, dest.height, format === 'jpeg')
      canvas = g.canvas
      g.drawImage(src, 0, 0, src.width, src.height, 0, 0, canvas.width, canvas.height)
    } finally { src.close() } // the source is no longer needed while encoding
    dimensions = `${canvas.width} × ${canvas.height} px`
    encoded = await encode(canvas, format, quality)
  } finally {
    if (canvas) canvas.width = canvas.height = 0
  }
  signal.throwIfAborted()
  const blob = await withoutCanvasExif(encoded)
  signal.throwIfAborted()
  return { blob, original, caption: `${dimensions} · ${blob.size} bytes` }
}

export function bulkImages({ options, signal }: Editor, format: ReturnType<typeof radioField<Format>>): Operation {
  const longest = num('Longest side (px)', 1600)
  const prefix = textField('Sequential name prefix', { value: 'photo' })
  const quality = num('Quality (%)', 90, 1, 100)
  const toggleQuality = () => { quality.el.hidden = quality.input.disabled = format.get() === 'png' }
  format.onChange(toggleQuality); toggleQuality()
  const settings = (): Settings => ({ side: longest.get(), format: format.get(), quality: quality.get() / 100 })

  const grouped = h('input', { type: 'checkbox' })
  const first = num('First photo', 1), last = num('Last photo', 1)
  const next = h('button', { type: 'button' }, 'Next group')
  const range = h('div', {}, row(first, last), next, hint('Save this group before changing the range. Numbers follow the original selection.'))
  const groups = h('div', { hidden: true },
    h('label', { class: 'choice' }, grouped, h('span', {}, 'Work in smaller groups to use less memory')), range)
  const preview = h('div', { class: 'preview-holder' })
  options.append(row(longest, prefix), hint('Keeps the original proportions, never enlarges, and numbers the pictures in selection order.'),
    format.el, quality.el, hint('The first frame is re-encoded without the original metadata. Check the result: re-encoding can increase file size.'),
    groups, preview)

  let files: File[] = []
  let timer: ReturnType<typeof setTimeout> | undefined
  let painting: AbortController | undefined
  let ready: { file: File; settings: Settings; result: Awaited<ReturnType<typeof convert>>; url: string } | undefined
  function clearPreview() {
    clearTimeout(timer)
    painting?.abort()
    painting = undefined
    preview.querySelector('img')?.removeAttribute('src')
    preview.replaceChildren()
    if (ready) URL.revokeObjectURL(ready.url)
    ready = undefined
  }
  function bounds() {
    const start = grouped.checked ? first.get() - 1 : 0
    const end = grouped.checked ? last.get() : files.length
    return { start, end }
  }
  function refresh() {
    clearPreview()
    range.hidden = first.input.disabled = last.input.disabled = !grouped.checked
    const { start, end } = bounds()
    next.disabled = end >= files.length || start >= end || !first.input.validity.valid || !last.input.validity.valid
    const file = files[start]
    if (!file || signal.aborted || start >= end || options.querySelector('input:invalid')) return
    timer = setTimeout(async () => {
      const job = painting = new AbortController()
      const opts = settings()
      try {
        const result = await withBatchRenderer(job.signal, () => convert(file, opts, job.signal))
        if (job.signal.aborted) return
        const url = URL.createObjectURL(result.blob)
        ready = { file, settings: opts, result, url }
        const text = `First image · ${result.original} · ${file.size} bytes → ${result.caption}`
        preview.append(h('figure', { class: 'preview' },
          h('img', { alt: 'First image with these settings', src: url, draggable: 'false' }), h('figcaption', {}, text)))
      } catch (err) { if (!job.signal.aborted) preview.append(hint(userMessage(err))) }
    }, 220)
  }
  next.addEventListener('click', () => {
    const { start, end } = bounds()
    first.input.value = String(end + 1)
    last.input.value = String(Math.min(files.length, end + end - start))
    first.input.dispatchEvent(new Event('input', { bubbles: true }))
    first.input.focus()
  })
  options.addEventListener('input', e => { if (e.target !== prefix.input) refresh() }, { signal })
  signal.addEventListener('abort', () => { files = []; clearPreview() }, { once: true })
  return {
    selection(selected) {
      files = selected
      groups.hidden = files.length < 2
      grouped.checked = false
      first.input.max = last.input.max = String(files.length)
      first.input.value = '1'
      last.input.value = String(Math.min(8, files.length))
      refresh()
    },
    validate() {
      if (grouped.checked && first.get() > last.get()) return 'Choose a last photo at or after the first photo.'
    },
    async run(ctx) {
      const { start, end } = bounds()
      if (start < 0 || end > ctx.files.length || start >= end) throw new ValidationError('Check the photo range.')
      const opts = settings()
      const name = safeBase(prefix.get()).slice(0, 80)
      const cached = ready && ready.file === ctx.files[start] && ready.settings.side === opts.side &&
        ready.settings.format === opts.format && ready.settings.quality === opts.quality ? ready.result : undefined
      clearPreview()
      const output: OutSpec[] = []
      const report = h('div', { class: 'size-report' })
      if (grouped.checked) report.append(h('p', { class: 'hint' }, 'Photos in this group', `: ${start + 1}–${end} / ${ctx.files.length}`))
      for (let i = start; i < end; i++) {
        ctx.signal.throwIfAborted()
        ctx.progress(`Preparing image ${i + 1} of ${ctx.files.length}…`, i - start, end - start)
        const file = ctx.files[i]!
        const { blob, caption } = i === start && cached ? cached
          : await withBatchRenderer(ctx.signal, () => convert(file, opts, ctx.signal))
        ctx.signal.throwIfAborted()
        output.push({ name: `${name}-${String(i + 1).padStart(3, '0')}.${ext(opts.format)}`, type: blob.type, bytes: blob })
        report.append(h('p', {}, `#${i + 1} · ${file.size} bytes → ${caption}`))
      }
      ctx.detail(report)
      return output
    },
  }
}
