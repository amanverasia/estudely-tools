import { decodeFromBase64, PDFHexString, PDFString, type PDFContext } from 'pdf-lib'
import { ValidationError } from './errors'

// Tesseract's unmodified GlyphLessFont (Apache-2.0), the 572-byte /pdf.ttf
// from tesseract.js-core 7.0.0. Reproduce with a local Tesseract worker:
// Buffer.from((await worker.FS('readFile', ['/pdf.ttf'])).data).toString('base64')
// Embedding the same blank glyph as Tesseract's PDF renderer avoids relying on
// a viewer's installed fonts. The scan itself supplies all visible glyphs.
const GLYPHLESS = 'AAEAAAAKAIAAAwAgT1MvMlbeyJQAAAEoAAAAYGNtYXAACgA0AAABkAAAAB5nbHlmFSJBJAAAAbgAAAAYaGVhZAt48WUAAACsAAAANmhoZWEMAgQCAAAA5AAAACRobXR4BAAAAAAAAYgAAAAIbG9jYQAMAAAAAAGwAAAABm1heHAABAAFAAABCAAAACBuYW1l8usW2gAAAdAAAABLcG9zdAABAAEAAAIcAAAAIAABAAAAAQAAsJRxEF8PPPUEBwgAAAAAAM+a/G4AAAAA1MOn8gAAAAAEAAgAAAAAEAACAAAAAAAAAAEAAAgA//8AAAQAAAAAAAQAAAEAAAAAAAAAAAAAAAAAAAACAAEAAAACAAQAAQAAAAAAAQAAAAAAAAAAAAAAAAAAAAAAAwAAAZAABQAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAUAAQABAAAAAAAAAAAAAAAAAAAAAAAAAAAAR09PRwBAAAAAAAAB//8AAAABAAGAAAAAAAAAAAAAAAAAAAABAAAAAAAABAAAAAAAAAIAAQAAAAAAFAADAAAAAAAUAAYACgAAAAAAAAAAAAAAAAAMAAAAAQAAAAAEAAgAAAMAADEhESEEAPwACAAAAAADACoAAAADAAAABQAWAAAAAQAAAAAABQALABYAAwABBAkABQAWAAAAVgBlAHIAcwBpAG8AbgAgADEALgAwVmVyc2lvbiAxLjAAAAEAAAAAAAAAAAAAAAAAAQAAAAAAAAAAAAAAAAAAAAA='
const hex = (cid: number) => cid.toString(16).padStart(4, '0')

function toUnicode(codes: Map<string, number>): string {
  // PDF ToUnicode destinations are UTF-16BE *without* the string's BOM.
  // A bfchar block can hold at most 100 mappings.
  const pairs = Array.from(codes, ([s, cid]) => `<${hex(cid)}> <${PDFHexString.fromText(s).asString().slice(4)}>`)
  const blocks = []
  for (let i = 0; i < pairs.length; i += 100) {
    const block = pairs.slice(i, i + 100)
    blocks.push(`${block.length} beginbfchar\n${block.join('\n')}\nendbfchar`)
  }
  return `/CIDInit /ProcSet findresource begin
12 dict begin
begincmap
/CIDSystemInfo << /Registry (Adobe) /Ordering (UCS) /Supplement 0 >> def
/CMapName /Adobe-Identity-UCS def
/CMapType 2 def
1 begincodespacerange
<0000> <ffff>
endcodespacerange
${blocks.join('\n')}
endcmap
CMapName currentdict /CMap defineresource pop
end
end`
}

/** One type 0 font per document. Assign CIDs in logical text order (no
 * visual reshaping of Indic vowels or conjuncts). Each distinct character
 * gets a ToUnicode mapping, including supplementary-plane characters. */
export function ocrFont(ctx: PDFContext) {
  const ref = ctx.nextRef()
  const codes = new Map([[' ', 32]])
  // A quarter-em space keeps ordinary word gaps within a line of text
  // when a reader groups stretched OCR words into runs.
  const widths = [250]
  function encode(text: string) {
    let value = '', width = 0
    // Keep an Indic joiner with its following letter: PDF readers such as
    // pdf.js discard a standalone format character during extraction.
    for (const [s] of text.matchAll(/[\u200c\u200d]?./gu)) {
      let cid = codes.get(s)
      if (cid === undefined) {
        cid = 32 + codes.size
        if (cid > 0xffff) throw new ValidationError('Too many distinct characters for the text layer. Try fewer pages.')
        codes.set(s, cid)
        // Non-spacing marks must not advance the text cursor. Keep the PDF
        // widths and the per-word scale in agreement with the reader.
        widths.push(/\p{Mn}|\p{Cf}$/u.test(s) ? 0 : 500)
      }
      value += hex(cid)
      width += widths[cid - 32]!
    }
    return { encoded: PDFHexString.of(value), em: width / 1000 }
  }
  function embed() {
    const bytes = decodeFromBase64(GLYPHLESS)
    const descriptor = ctx.register(ctx.obj({
      Type: 'FontDescriptor', FontName: 'GlyphLessFont', Flags: 4, FontBBox: [0, 0, 500, 1000],
      Ascent: 1000, Descent: -1, CapHeight: 1000, ItalicAngle: 0, StemV: 80,
      FontFile2: ctx.register(ctx.flateStream(bytes, { Length1: bytes.length })),
    }))
    // The single blank glyph is GID 1; the stream stores big-endian uint16s.
    const gids = new Uint8Array(2 * (32 + codes.size))
    for (const cid of codes.values()) gids[2 * cid + 1] = 1
    const descendant = ctx.register(ctx.obj({
      Type: 'Font', Subtype: 'CIDFontType2', BaseFont: 'GlyphLessFont', FontDescriptor: descriptor,
      CIDSystemInfo: { Registry: PDFString.of('Adobe'), Ordering: PDFString.of('Identity'), Supplement: 0 },
      CIDToGIDMap: ctx.register(ctx.flateStream(gids)), DW: 500, W: [32, widths],
    }))
    ctx.assign(ref, ctx.obj({
      Type: 'Font', Subtype: 'Type0', BaseFont: 'GlyphLessFont', Encoding: 'Identity-H',
      DescendantFonts: [descendant], ToUnicode: ctx.register(ctx.flateStream(toUnicode(codes))),
    }))
  }
  return { ref, encode, embed }
}
