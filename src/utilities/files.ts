import { h } from '../dom'
import { ValidationError } from '../lib/errors'
import { MiB } from '../lib/file-limits'
import { displayName } from '../lib/names'
import { numberField, radioField, textField } from '../ui/fields'
import { type Algorithm, checksums, duplicates, lock } from './files-crypto'
import { compare, folderSize, identify, join, metadata, numberedName, rename, split } from './files-data'
import { browseZip, createZip, extractZip } from './files-zip'
import { type Run, type Setup, textOutput } from './types'

// The frame previews small text outputs. For longer lists show an excerpt and
// leave the full report in the download.
function report(ctx: Run, name: string, content: string) {
  const out = textOutput(content, name)
  if (out.bytes instanceof Blob && out.bytes.size > MiB) {
    ctx.detail(h('div', { class: 'result-text' }, h('p', {}, 'Preview only. Download the report for the complete list.'),
      h('textarea', { readonly: true, rows: 10, 'aria-label': 'Report preview', spellcheck: 'false' }, content.slice(0, 4096))))
  }
  return [out]
}

const setup: Setup = ({ id, options, signal }) => {
  const hint = (text: string) => options.append(h('div', { class: 'field' }, h('span', { class: 'hint' }, text)))
  switch (id) {
    case 'zip':
      hint('Files are stored without compression. Duplicate names are numbered. Limit: 1,000 files and 256 MiB in total.')
      return { run: async ctx => [await createZip(ctx.files, ctx.signal, ctx.progress)] }
    case 'browse-zip':
      hint('Sizes come from the ZIP directory. File contents are not extracted or checked.')
      return { run: async ctx => report(ctx, 'zip-contents.txt', await browseZip(ctx.files[0]!, ctx.signal)) }
    case 'unzip':
      hint('For unencrypted Stored or Deflate ZIPs. Folders are removed and duplicate names numbered. Limit: 1,000 files and 256 MiB after extraction.')
      return { run: extractZip }
    case 'rename': {
      const prefix = textField('Prefix', { value: 'file-' })
      const suffix = textField('Suffix')
      const start = numberField('Start at', { value: 1, min: 0, max: 999999999 })
      const digits = numberField('Minimum digits', { value: 3, min: 1, max: 9 })
      prefix.input.maxLength = suffix.input.maxLength = 80
      start.input.required = digits.input.required = true
      const example = h('span', { class: 'hint', 'aria-live': 'polite' })
      let first = 'example.txt'
      const preview = () => {
        example.textContent = start.input.validity.valid && digits.input.validity.valid
          ? `First name: ${numberedName(first, prefix.get(), suffix.get(), start.get(), digits.get())}` : ''
      }
      options.append(h('div', { class: 'field-row' }, prefix.el, suffix.el, start.el, digits.el), h('div', { class: 'field' }, example))
      options.addEventListener('input', preview, { signal })
      return {
        selection(files) { first = files[0]?.name ?? 'example.txt'; preview() },
        run: async ctx => rename(ctx.files, prefix.get(), suffix.get(), start.get(), digits.get()),
      }
    }
    case 'checksum': {
      const algorithm = radioField<Algorithm>('Algorithm', [
        ['SHA-256', 'SHA-256'], ['SHA-384', 'SHA-384'], ['SHA-512', 'SHA-512'],
      ], 'SHA-256', 'Choose files of 128 MiB or less each.')
      const expected = textField('Expected checksum (optional)', { hint: 'Paste a hexadecimal digest to check against each file.' })
      expected.input.maxLength = 512
      options.append(algorithm.el, expected.el)
      return { run: async ctx => report(ctx, 'checksums.txt', await checksums(ctx, algorithm.get(), expected.get())) }
    }
    case 'duplicate-files':
      hint('Only files with matching sizes need a checksum. Choose files of 128 MiB or less each.')
      return { run: async ctx => report(ctx, 'duplicates.txt', await duplicates(ctx)) }
    case 'file-type':
      hint('The first 1,024 bytes can identify many common formats. A signature does not verify the contents.')
      return {
        async run(ctx) {
          const lines: string[] = []
          for (const [i, file] of ctx.files.entries()) {
            ctx.progress('Reading signatures…', i, ctx.files.length)
            lines.push(`${displayName(file.name)}\t${await identify(file, ctx.signal)}`)
          }
          return report(ctx, 'file-types.txt', lines.join('\n'))
        },
      }
    case 'file-info':
      hint('Dates are shown in UTC. File types come from your browser.')
      return { run: async ctx => report(ctx, 'file-info.txt', ctx.files.map(metadata).join('\n\n')) }
    case 'split-file': {
      const size = numberField('Part size', { value: 10, min: 1, max: 1_000_000_000 })
      size.input.required = true
      const unit = radioField('Unit', [['MiB', 'MiB'], ['KiB', 'KiB'], ['bytes', 'Bytes']], 'MiB')
      options.append(h('div', { class: 'field-row' }, size.el, unit.el))
      hint('Choose a size that makes at most 1,000 parts. Keep every part and rejoin them in number order.')
      return {
        async run(ctx) {
          const outputs = split(ctx.files[0]!, size.get() * { MiB, KiB: 1024, bytes: 1 }[unit.get()])
          if (outputs.length === 1) ctx.note('The file fits in one part. Choose a smaller size to make more parts.')
          return outputs
        },
      }
    }
    case 'join-files': {
      const name = textField('Output name (optional)', { hint: 'Check the order above. Leave blank to use the name before .part001 or joined.bin.' })
      name.input.maxLength = 200
      options.append(name.el)
      return { run: async ctx => [join(ctx.files, name.get())] }
    }
    case 'compare-files':
      hint('Compares the file contents in order, stopping at the first difference.')
      return { run: async ctx => report(ctx, 'comparison.txt', await compare(ctx)) }
    case 'file-lock': {
      const mode = radioField('Action', [['encrypt', 'Encrypt'], ['decrypt', 'Decrypt']], 'encrypt',
        'Estudely .esdy files use AES-256-GCM and PBKDF2. Original file limit: 64 MiB.')
      const password = textField('Password', { type: 'password' })
      const confirm = textField('Confirm password', { type: 'password' })
      const clear = () => { password.input.value = ''; confirm.input.value = '' }
      signal.addEventListener('abort', clear, { once: true })
      mode.onChange(() => {
        confirm.el.hidden = mode.get() === 'decrypt'
        confirm.input.value = ''
      })
      options.append(mode.el, h('div', { class: 'field-row' }, password.el, confirm.el))
      hint('Use a long, unique password. You’ll need it and this tool to decrypt the file. A forgotten password cannot be recovered.')
      return {
        async run(ctx) {
          const action = mode.get()
          if (!password.get()) throw new ValidationError('Enter a password.')
          if (action === 'encrypt' && password.get() !== confirm.get()) throw new ValidationError('Passwords don’t match.')
          ctx.progress(action === 'encrypt' ? 'Encrypting…' : 'Decrypting…')
          const result = await lock(ctx.files[0]!, password.get(), action, ctx.signal)
          ctx.signal.throwIfAborted()
          clear()
          return [result]
        },
      }
    }
    case 'folder-size':
      hint('Select a folder for subtotals including its subfolders. Only sizes and paths are read.')
      return { run: async ctx => report(ctx, 'folder-size.txt', folderSize(ctx.files)) }
    default:
      throw new ValidationError('Choose a file or archive tool.')
  }
}

export default setup
