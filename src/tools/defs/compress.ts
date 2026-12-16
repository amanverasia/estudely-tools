import { h } from '../../dom'
import { formatBytes } from '../../lib/bytes'
import { CancelledError, ValidationError } from '../../lib/errors'
import { outName } from '../../lib/names'
import type { CompressOptions, CompressStats } from '../../lib/pdf-compress'
import { numberField, radioField } from '../../ui/fields'
import type { ToolDef } from '../types'

export const NOT_SMALLER = (size: number) => `This PDF couldn’t be made smaller with these settings, so the original is offered unchanged (${formatBytes(size)}).`
export function SMALLER(before: number, after: number): string {
  const pct = (1 - after / before) * 100
  return `Before ${formatBytes(before)}, after ${formatBytes(after)} (${pct < 1 ? 'less than 1%' : `${Math.min(99, Math.round(pct))}%`} smaller).`
}

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`

// What happened to the images, in plain words. No promise about size (D8).
export function imageNote(s: CompressStats, smaller: boolean): string {
  if (s.images === 0) return 'This PDF has no pictures to re-save. Any saving comes from rewriting the file structure.'
  const left: string[] = []
  if (s.masked) left.push('a transparency mask')
  if (s.tooLarge) left.push('too large to re-save; a lower resolution may help with large JPEGs')
  if (s.unsupported) left.push('a format or colour type this browser could not re-save, such as black-and-white scans, JPEG 2000, CMYK or a colour profile other than sRGB')
  if (s.notSmaller) left.push('the new JPEG was not smaller')
  const why = left.length ? ` (${left.join('; ')})` : ''
  const head = s.replaced
    ? `Re-saved ${s.replaced} of ${plural(s.images, 'image')}.${s.images > s.replaced ? ` ${s.images - s.replaced} ${s.images - s.replaced === 1 ? 'was' : 'were'} left as ${s.images - s.replaced === 1 ? 'it was' : 'they were'}${why}.` : ''}`
    : `No image could be re-saved${why}.${smaller ? ' The file is smaller only because its structure was rewritten.' : ''}`
  return s.scaledTo ? `${head} Larger images were scaled down to ${s.scaledTo} dpi.` : head
}

const def: ToolDef<CompressOptions & { target?: number }> = {
  keepForm: true,
  form() {
    const quality = radioField('Image quality', [['0.5', 'Low (smallest file)'], ['0.7', 'Medium'], ['0.85', 'High (best-looking)']], '0.7',
      'Colour and grey pictures are saved again as JPEG at this quality. Text and drawings are not changed. Black-and-white scans, pictures with transparency, and photos with a colour profile other than sRGB are left as they are.')
    const res = radioField('Image resolution', [['72', 'Screen (72 dpi)'], ['150', 'Standard (150 dpi)'], ['300', 'Print (300 dpi)'], ['0', 'Keep as is']], '150',
      'Images bigger than a full page at this resolution are scaled down.')
    const target = numberField('Target size in KB (optional)', { value: 0, min: 0, hint: 'Use 0 for no target. Try 200, 500 or 1024. To try to reach the target, the tool may lower image quality and resolution below your choices. Some targets cannot be reached.' })
    const custom = numberField('Custom JPEG quality (1–100)', { value: 70, min: 1, max: 100 })
    const dpi = numberField('Custom DPI', { value: 150, min: 36, max: 600, hint: 'Enter a whole number from 36 to 600. Smaller images are never enlarged.' })
    const override = h('input', { type: 'checkbox' })
    const overrideDpi = h('input', { type: 'checkbox' })
    const grey = h('input', { type: 'checkbox' })
    custom.input.disabled = dpi.input.disabled = true
    override.addEventListener('change', () => { custom.input.disabled = !override.checked; quality.el.disabled = override.checked })
    overrideDpi.addEventListener('change', () => { dpi.input.disabled = !overrideDpi.checked; res.el.disabled = overrideDpi.checked })
    const advanced = h('details', {}, h('summary', {}, 'Advanced'),
      h('label', { class: 'choice' }, override, 'Use custom quality'), custom.el,
      h('label', { class: 'choice' }, overrideDpi, 'Use custom resolution'), dpi.el,
      h('label', { class: 'choice' }, grey, 'Convert re-saved pictures to grayscale'),
      h('p', { class: 'hint' }, 'Text, drawings and pictures that cannot be reduced keep their colours.'))
    return {
      el: h('div', {}, quality.el, res.el, target.el, advanced),
      read() {
        const q = custom.get(), kb = target.get(), maxDpi = overrideDpi.checked ? dpi.get() : Number(res.get())
        if (target.input.validity.badInput || !Number.isInteger(kb) || !Number.isSafeInteger(kb * 1024) || kb < 0) throw new ValidationError('Enter a whole number of KB, or 0 for no target.')
        if (override.checked && (!Number.isInteger(q) || q < 1 || q > 100)) {
          advanced.open = true
          throw new ValidationError('Choose a whole-number quality from 1 to 100.')
        }
        if (overrideDpi.checked && (!Number.isInteger(maxDpi) || maxDpi < 36 || maxDpi > 600)) {
          advanced.open = true
          throw new ValidationError('Choose a whole-number resolution from 36 to 600 dpi.')
        }
        return { quality: override.checked ? q / 100 : Number(quality.get()), maxDpi,
          ...(grey.checked ? { grayscale: true } : {}), ...(kb ? { target: kb * 1024 } : {}) }
      },
    }
  },
  async run({ files, ops, signal, progress, warn }, { target, ...opts }) {
    const f = files[0]!
    let rewroteOriginal = false
    const attempt = async (settings: CompressOptions) => {
      if (signal.aborted) throw new CancelledError('cancelled')
      progress(0, 0, 'Saving images again…')
      const { bytes, stats } = await ops.run('compressImages', [f.bytes, settings], signal, {
        onProgress: (done, total) => { if (total) progress(done, total, `Saving image ${Math.min(done + 1, total)} of ${total}…`) },
      })
      if (signal.aborted) throw new CancelledError('cancelled')
      // If no image was replaced these bytes are exactly the source, regardless of the settings.
      if (!stats.replaced && rewroteOriginal) return { bytes, stats }
      if (!stats.replaced) rewroteOriginal = true
      progress(0, 0, 'Rewriting the file…')
      try {
        const rewritten = await ops.run('optimizePdf', [bytes], signal)
        if (signal.aborted) throw new CancelledError('cancelled')
        if (rewritten.length < bytes.length) return { bytes: rewritten, stats }
      } catch (e) {
        if (signal.aborted || (e as Error)?.name === 'CancelledError') throw e
      }
      return { bytes, stats }
    }
    let { bytes: best, stats } = await attempt(opts)
    let chosen = opts
    if (target && f.bytes.length > target) {
      // Start from the source each time. Settings are ceilings: never raise a
      // custom value, repeat a pass, or re-encode a previously compressed JPEG.
      let last = opts
      for (const [quality, dpi] of [[0.55, 150], [0.4, 110], [0.25, 72]] as const) {
        if (best.length <= target || stats.images === stats.masked + stats.unsupported) break
        const settings = { ...opts, quality: Math.min(opts.quality, quality), maxDpi: Math.min(opts.maxDpi || dpi, dpi) }
        if (settings.quality === last.quality && settings.maxDpi === last.maxDpi) continue
        last = settings
        try {
          const trial = await attempt(settings)
          if (trial.bytes.length < best.length) { best = trial.bytes; stats = trial.stats; chosen = settings }
        } catch (err) {
          if (signal.aborted || (err as Error)?.name === 'CancelledError') throw err
          // An optional retry can fail on a memory-constrained device. Keep
          // the best completed pass rather than losing a usable result.
          break
        }
      }
      if (best.length > target) warn('The target size could not be reached. The smallest result is offered.')
    }
    if (best.length >= f.bytes.length) {
      warn(NOT_SMALLER(f.bytes.length))
      if (stats.images && !stats.replaced) warn(imageNote(stats, false))
      return [{ name: outName(f.name, '', 'pdf'), type: 'application/pdf', bytes: f.bytes.slice() }]
    }
    warn(SMALLER(f.bytes.length, best.length))
    if (chosen !== opts && stats.replaced) warn(`The target-size pass used JPEG quality ${Math.round(chosen.quality * 100)} and a ${chosen.maxDpi} dpi cap.`)
    warn(imageNote(stats, true))
    return [{ name: outName(f.name, 'compressed', 'pdf'), type: 'application/pdf', bytes: best }]
  },
}
export default def
