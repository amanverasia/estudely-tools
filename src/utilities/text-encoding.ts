import { h } from '../dom'
import { CancelledError, ValidationError } from '../lib/errors'
import { radioField } from '../ui/fields'
import type { Setup } from './types'

type FileEncoding = 'utf-16le' | 'utf-16be' | 'windows-1252'
type Source = FileEncoding | 'auto'
type Target = FileEncoding | 'utf-8' | 'utf-8-bom'

export function decodeFile(bytes: Uint8Array, source: Source) {
  const bom = bytes[0] === 0xff && bytes[1] === 0xfe ? 'utf-16le'
    : bytes[0] === 0xfe && bytes[1] === 0xff ? 'utf-16be' : undefined
  if (bom && source !== 'auto' && source !== bom) throw new ValidationError('The byte order mark does not match. Choose UTF-8 or BOM to detect the encoding.')
  try {
    return new TextDecoder(source === 'auto' ? bom ?? 'utf-8' : source, { fatal: true }).decode(bytes)
  } catch {
    throw new ValidationError('The file could not be decoded. Check its original encoding and try again.')
  }
}

export function encodeFile(text: string, target: Target): Uint8Array<ArrayBuffer> {
  if (target === 'utf-8' || target === 'utf-8-bom') {
    return new TextEncoder().encode(target === 'utf-8-bom' ? '\ufeff' + text : text)
  }
  if (target === 'windows-1252') {
    // Invert the browser's single-byte table; never replace an unencodable character with '?'.
    const table = new TextDecoder(target).decode(Uint8Array.from({ length: 256 }, (_, i) => i))
    const bytes = new Uint8Array(text.length)
    for (let i = 0; i < text.length; i++) {
      const byte = table.indexOf(text[i]!)
      if (byte < 0) throw new ValidationError('Windows-1252 cannot represent every character in this text. Choose UTF-8 or UTF-16.')
      bytes[i] = byte
    }
    return bytes
  }
  const bytes = new Uint8Array(2 * (text.length + 1))
  const view = new DataView(bytes.buffer)
  const little = target === 'utf-16le'
  view.setUint16(0, 0xfeff, little)
  for (let i = 0; i < text.length; i++) view.setUint16(2 * (i + 1), text.charCodeAt(i), little)
  return bytes
}

export const encoding: Setup = ({ options, text, signal }) => {
  const formats: [FileEncoding, string][] = [['utf-16le', 'UTF-16 LE'], ['utf-16be', 'UTF-16 BE'], ['windows-1252', 'Windows-1252']]
  const source = radioField<Source | 'editor'>('Read from', [
    ['editor', 'Text above'], ['auto', 'UTF-8 or BOM'], ...formats,
  ], 'editor', 'For files, choose the original encoding even if the text above looks wrong. Editing the text switches back to “Text above”.')
  const target = radioField<Target>('Save as', [
    ['utf-8', 'UTF-8'], ['utf-8-bom', 'UTF-8 with BOM'], ...formats,
  ], 'utf-8', 'Both UTF-16 formats include a byte order mark (BOM).')
  options.append(source.el, target.el)
  // The frame also sends input while the editor is locked to populate a file.
  text.addEventListener('input', () => { if (!text.readOnly) source.set('editor') }, { signal })
  return {
    selection(files) {
      if (!files.length) source.set('editor')
      else if (source.get() === 'editor') source.set('auto')
    },
    async run(ctx) {
      let value = ctx.text
      const from = source.get(), to = target.get()
      if (from !== 'editor') {
        const file = ctx.files[0]
        if (!file) throw new ValidationError('Select a file to read its original bytes, or choose “Text above”.')
        const buffer = await file.arrayBuffer().catch(() => {
          throw new ValidationError('The original file could not be read. Select it again.')
        })
        if (ctx.signal.aborted) throw new CancelledError()
        value = decodeFile(new Uint8Array(buffer), from)
      }
      if (!value) throw new ValidationError('Enter text or select a non-empty file to convert.')
      const bytes = encodeFile(value, to)
      const utf8 = to.startsWith('utf-8')
      if (!utf8 || bytes.length > 1024 * 1024) {
        const preview = h('textarea', { readonly: true, rows: 5, 'aria-label': 'Decoded text preview', spellcheck: 'false' })
        preview.value = value.slice(0, 2000)
        ctx.detail(h('div', { class: 'field' }, value.length > 2000 ? 'Decoded text (first 2,000 characters)' : 'Decoded text', preview))
      }
      return [{ name: `converted-${to}.txt`, type: utf8 ? 'text/plain' : 'application/octet-stream', bytes }]
    },
  }
}
