import { h } from '../../dom'
import type { InputFile } from '../../job/task'
import { CancelledError, ValidationError } from '../../lib/errors'
import { MAX_IMAGES } from '../../lib/image-names'
import { outName } from '../../lib/names'
import type { ImageInput } from '../../lib/pdf-images'
import { decodeImage, encodeImage } from '../../lib/scan-image'
import type { Pt, RgbaImage, ScanLook, ScanOptions } from '../../lib/scan-pixels'
import type { ScanAdjustments } from '../../lib/scan-tones'
import { radioField } from '../../ui/fields'
import { scanCorners } from '../../ui/scan-corners'
import { SCAN_PREVIEW_DIM, scanPreview } from '../../ui/scan-preview'
import { photoQualityControl } from '../../ui/scan-quality'
import type { WorkerFormTool } from '../types'

export interface PhotoScanOptions extends ScanAdjustments {
  perspective: 'auto' | 'full'
  look: ScanLook
  cleanup: 'auto' | 'none'
  pageSize: 'fit' | 'a4' | 'letter'
  /** Keyed by the task's file IDs, in fractions of the EXIF-oriented photo. */
  corners?: Record<string, Pt[]>
}

export const MAX_SCAN_DIM = 2600
export const HONEST = 'Automatic edge finding works best with a clear sheet on a plain, darker background. If no edge is clear, the whole photo is used. Check the corners before saving.'
export const NO_EDGE = (n: number, total: number) => `No document edge was found on ${n === 1 ? '1 photo' : `${n} photos`} (${total === 1 ? 'it was' : 'they were'} scanned whole). Use “Adjust corners” to mark the paper yourself.`

const UNREADABLE = 'This browser can’t read one of the images. Use JPEG or PNG. HEIC photos only open in Safari.'

const photoBlob = (file: InputFile) => new Blob([file.bytes as BlobPart], { type: file.type || 'application/octet-stream' })

function settings(opts: PhotoScanOptions, id: string): ScanOptions {
  return {
    kind: 'photo', perspective: opts.perspective, look: opts.look, cleanup: opts.cleanup === 'auto',
    corners: opts.corners?.[id], brightness: opts.brightness, contrast: opts.contrast, shadowRemoval: opts.shadowRemoval,
  }
}

const def: WorkerFormTool<PhotoScanOptions> = {
  form({ files, ops, signal }) {
    const perspective = radioField<PhotoScanOptions['perspective']>('Perspective', [['auto', 'Find the document and straighten it'], ['full', 'Whole photo, as it is']], 'auto',
      'Applies to photos without manual corners. Use “Adjust corners” to set the outline for just the photo shown.')
    const look = radioField<ScanLook>('Look', [['grey', 'Greyscale scan'], ['colour', 'Colour'], ['bw', 'Black and white']], 'grey')
    const cleanup = radioField<PhotoScanOptions['cleanup']>('Clean-up', [['auto', 'Auto (whiten the paper, remove specks)'], ['none', 'None']], 'auto',
      'Auto stretches the tones so the paper comes out white and the print stays dark.')
    const size = radioField<PhotoScanOptions['pageSize']>('Page size', [['fit', 'Same as corrected photo'], ['a4', 'A4'], ['letter', 'US Letter']], 'fit')
    const manual = new Map<string, Pt[]>()
    let index = 0
    const corners = scanCorners(signal, points => {
      const id = files[index]!.id
      if (points) manual.set(id, points)
      else manual.delete(id)
      preview.refresh()
    })
    function read(): PhotoScanOptions {
      return {
        perspective: perspective.get(), look: look.get(), cleanup: cleanup.get(), pageSize: size.get(),
        ...preview.adjustments(), ...(manual.size ? { corners: Object.fromEntries(manual) } : {}),
      }
    }
    const preview = scanPreview({ ops, signal }, {
      item: 'photo', corners, move: by => show(index + by), options: () => settings(read(), files[index]!.id),
      quality: (before, after) => photoQualityControl(before, after, signal, corners.edit),
    })
    function show(i: number) {
      const photo = files[i]
      if (!photo || signal.aborted) return
      index = i
      corners.select(manual.get(photo.id))
      void preview.show(`Photo ${i + 1} of ${files.length}`, i > 0, i + 1 < files.length,
        stop => decodeImage(photoBlob(photo), SCAN_PREVIEW_DIM, stop))
    }
    for (const field of [perspective, look, cleanup]) field.onChange(preview.refresh)
    signal.addEventListener('abort', () => manual.clear(), { once: true })
    show(0)
    return {
      el: h('div', {}, perspective.el, look.el, cleanup.el, preview.el, size.el, h('p', { class: 'hint' }, HONEST)),
      read,
      updateFiles(next) {
        if (!next.length) return false
        // Follow the current photo on reorder, and open a new capture
        // immediately. Identical filenames must never share a crop.
        const ids = new Set(next.map(f => f.id)), old = new Set(files.map(f => f.id))
        for (const id of manual.keys()) if (!ids.has(id)) manual.delete(id)
        const added = next.findIndex(f => !old.has(f.id))
        const current = next.findIndex(f => f.id === files[index]?.id)
        files = next
        show(added >= 0 ? added : current >= 0 ? current : Math.min(index, next.length - 1))
        return true
      },
    }
  },

  async run({ files, ops, signal, progress, warn }, opts) {
    if (files.length > MAX_IMAGES) throw new ValidationError(`${files.length} images is more than the limit of ${MAX_IMAGES} per run. Remove some, or make the PDF in groups and merge them.`)
    const inputs: ImageInput[] = []
    let noEdge = 0
    for (const [i, f] of files.entries()) {
      if (signal.aborted) throw new CancelledError('cancelled')
      progress(i, files.length, `Scanning photo ${i + 1} of ${files.length}…`)
      let full: RgbaImage
      try {
        full = await decodeImage(photoBlob(f), MAX_SCAN_DIM, signal)
      } catch {
        if (signal.aborted) throw new CancelledError()
        throw new ValidationError(UNREADABLE)
      }
      if (signal.aborted) throw new CancelledError()
      const finished = await ops.run('processScan', [full, settings(opts, f.id)], signal, { transfer: [full.data.buffer] })
      if (signal.aborted) throw new CancelledError('cancelled')
      if (!finished) throw new ValidationError(UNREADABLE)
      if (opts.perspective === 'auto' && !opts.corners?.[f.id] && !finished.detected) noEdge++
      const type = opts.look === 'bw' ? 'image/png' : 'image/jpeg'
      const encoded = await encodeImage(finished, type, type === 'image/jpeg' ? 0.92 : undefined)
      if (signal.aborted) throw new CancelledError()
      inputs.push({ bytes: new Uint8Array(await encoded.arrayBuffer()), type })
    }
    if (signal.aborted) throw new CancelledError('cancelled')
    progress(files.length, files.length, 'Building PDF…')
    const bytes = await ops.run('imagesToPdf', [inputs, { pageSize: opts.pageSize, margin: 0 }], signal, { transfer: inputs.map(i => i.bytes.buffer) })
    if (noEdge) warn(NO_EDGE(noEdge, files.length))
    return [{ name: outName(files[0]!.name, 'scan', 'pdf'), type: 'application/pdf', bytes }]
  },
}
export default def
