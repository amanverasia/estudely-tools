import { h } from '../../dom'
import { CancelledError } from '../../lib/errors'
import { normalizeImage } from '../../lib/image'
import type { ImageInput, ImagesToPdfOptions } from '../../lib/pdf-images'
import { ValidationError } from '../../lib/errors'
import { MAX_IMAGES } from '../../lib/image-names'
import { outName } from '../../lib/names'
import { radioField } from '../../ui/fields'
import type { ToolDef } from '../types'

const def: ToolDef<ImagesToPdfOptions> = {
  keepForm: true,
  form() {
    const size = radioField<ImagesToPdfOptions['pageSize']>('Page size', [['fit', 'Same as image'], ['a4', 'A4'], ['letter', 'US Letter']], 'fit')
    const margin = radioField('Margin', [['0', 'None'], ['18', 'Small'], ['36', 'Normal']], '0')
    // Margin follows the first change between "Same as image" and a fixed size only;
    // A4 <-> Letter must not undo a margin the user chose.
    let wasFit = true
    size.onChange(() => {
      const fit = size.get() === 'fit'
      if (fit !== wasFit) margin.set(fit ? '0' : '36')
      wasFit = fit
    })
    return {
      el: h('div', {}, size.el, margin.el, h('p', { class: 'hint' }, 'Images are added in the order shown in the file list.')),
      read: () => ({ pageSize: size.get(), margin: Number(margin.get()) }),
    }
  },
  async run({ files, ops, signal, progress, warn }, opts) {
    if (files.length > MAX_IMAGES) throw new ValidationError(`${files.length} images is more than the limit of ${MAX_IMAGES} per run. Remove some, or make the PDF in groups and merge them.`)
    const imgs: ImageInput[] = []
    const transfer: Transferable[] = []
    for (const [i, f] of files.entries()) {
      if (signal.aborted) throw new CancelledError('cancelled')
      progress(i, files.length, `Reading image ${i + 1} of ${files.length}`)
      const img = await normalizeImage(f.bytes, {
        type: f.type,
        onMirrorLost: () => warn(`${f.name} is a mirrored photo that this browser could not decode, so it is in the PDF mirrored. Flip the image and add it again.`),
      })
      // Redraws are disposable. Direct JPEGs and PNGs belong to the task;
      // let the worker clone those once so cancellation and reruns stay safe.
      if (img.bytes.buffer !== f.bytes.buffer) transfer.push(img.bytes.buffer)
      imgs.push(img)
    }
    if (signal.aborted) throw new CancelledError('cancelled')
    progress(files.length, files.length, 'Building PDF')
    if (opts.pageSize === 'fit' && imgs.some(i => !i.dpi)) {
      warn('Some images do not store a print size, so their pages are sized at 96 pixels per inch (a 3000-pixel photo is about 31 inches wide). Choose A4 or Letter to fit the paper instead.')
    }
    const bytes = await ops.run('imagesToPdf', [imgs, opts], signal, { transfer })
    return [{ name: outName(files[0]!.name, 'images', 'pdf'), type: 'application/pdf', bytes }]
  },
}
export default def
