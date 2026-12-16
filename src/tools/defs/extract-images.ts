import { h } from '../../dom'
import { ValidationError } from '../../lib/errors'
import { safeBase } from '../../lib/names'
import type { ToolDef } from '../types'

// Saves the pictures stored inside the PDF (image XObjects), not pages
// rendered as pictures — that is PDF to images. JPEG photos keep their
// original bytes; other pictures are saved as PNG with the same pixels.

type Opts = Record<string, never>
const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`

const def: ToolDef<Opts> = {
  form() {
    return {
      el: h('div', {},
        h('p', { class: 'hint' }, 'JPEG photos are saved with their original bytes. Other pictures are saved as PNG with the same pixels, and JPEG 2000 pictures as .jp2. CCITT and JBIG2 pictures (common in monochrome scans) cannot be saved here and are left out. Pictures drawn inside a page’s content stream are not included.')),
      read: () => ({}),
    }
  },
  async run({ files, ops, signal, progress, warn }, _opts) {
    const f = files[0]!
    progress(0, 0, 'Saving the pictures stored in this PDF…')
    const res = await ops.run('extractImages', [f.bytes], signal)
    if (!res.files.length) {
      throw new ValidationError(res.skipped
        ? `This PDF’s pictures are in formats this tool cannot save, such as CCITT or JBIG2 (${plural(res.skipped, 'picture')}). No pictures could be saved.`
        : 'No embedded pictures were found in this PDF.')
    }
    warn(`Saved ${plural(res.files.length, 'picture')}.`)
    if (res.skipped) warn(`${plural(res.skipped, 'picture')} in formats this tool cannot save (such as CCITT or JBIG2) ${res.skipped === 1 ? 'was' : 'were'} left out.`)
    if (res.masked) warn(`${plural(res.masked, 'picture')} had a transparency mask that was not saved, so ${res.masked === 1 ? 'it is' : 'they are'} shown on white.`)
    if (res.cmyk) warn(`${plural(res.cmyk, 'JPEG picture')} uses CMYK colour and was saved with its original bytes; some viewers show CMYK JPEG colours swapped.`)
    const base = safeBase(f.name)
    return res.files.map(file => ({ name: `${base}-${file.name}`, type: file.type, bytes: file.bytes }))
  },
}
export default def
