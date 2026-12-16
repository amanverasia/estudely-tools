import { abortable } from '../lib/abortable'
import { ValidationError } from '../lib/errors'
import { maxDigest, maxEncrypted, maxLockName, maxPlain } from '../lib/file-limits'
import { displayName, leafName } from '../lib/names'
import { download, type Job, read } from './files-data'

function webCrypto() {
  if (!globalThis.crypto?.subtle) throw new ValidationError('Web Crypto is unavailable. Use a current browser over HTTPS.')
  return crypto.subtle
}

export type Algorithm = 'SHA-256' | 'SHA-384' | 'SHA-512'

// Web Crypto digests are one-shot. Read one file at a time, and only read
// duplicate candidates after grouping by exact size.
async function digest(file: File, algorithm: Algorithm, signal: AbortSignal) {
  if (file.size > maxDigest) throw new ValidationError('Checksums require files of 128 MiB or less.')
  const subtle = webCrypto()
  const bytes = await read(file, signal)
  signal.throwIfAborted()
  const result = await abortable(subtle.digest(algorithm, bytes), signal)
  return Array.from(new Uint8Array(result), n => n.toString(16).padStart(2, '0')).join('')
}

export async function checksums({ files, signal, progress }: Job, algorithm: Algorithm, expected: string) {
  const target = expected.replace(/[\s:]/g, '').toLowerCase()
  const digits = { 'SHA-256': 64, 'SHA-384': 96, 'SHA-512': 128 }[algorithm]
  if (expected.trim() && (target.length !== digits || !/^[a-f0-9]+$/.test(target))) {
    throw new ValidationError('Enter a hexadecimal checksum of the right length for the selected algorithm.')
  }
  const lines: string[] = []
  for (const [i, file] of files.entries()) {
    progress('Calculating checksums…', i, files.length)
    const hash = await digest(file, algorithm, signal)
    const match = !target ? '' : hash === target ? 'Match: ' : 'Mismatch: '
    lines.push(`${match}${hash}  ${displayName(file.name)}`)
  }
  return `${algorithm}\n${lines.join('\n')}`
}

export async function duplicates({ files, signal, progress }: Job) {
  const counts = new Map<number, number>()
  for (const f of files) counts.set(f.size, (counts.get(f.size) ?? 0) + 1)
  const groups = new Map<string, number[]>()
  for (const [i, file] of files.entries()) {
    signal.throwIfAborted()
    if (counts.get(file.size) === 1) continue
    progress('Checking files of matching sizes…', i, files.length)
    const hash = await digest(file, 'SHA-256', signal)
    const key = `${file.size} bytes · SHA-256 ${hash}`
    const matches = groups.get(key) ?? []
    matches.push(i)
    groups.set(key, matches)
  }
  const lines: string[] = []
  for (const [key, indexes] of groups) {
    if (indexes.length < 2) continue
    const names = indexes.map(i => `#${i + 1} ${displayName(files[i]!.name)}`)
    lines.push(`Group ${lines.length + 1} · ${key}\n${names.join('\n')}`)
  }
  return lines.join('\n\n') || 'No duplicates found by size and SHA-256.'
}

// Estudely v1: ASCII "ESDYLOCK", version byte, 16-byte salt, 12-byte IV.
// Authenticate that entire header as AAD. The encrypted payload is a 2-byte
// big-endian UTF-8 name length, name and file, followed by the 128-bit GCM tag.
// Version fixes the KDF parameters; an input cannot request extra iterations.
const encoder = new TextEncoder()
const version = encoder.encode('ESDYLOCK\x01')
const saltEnd = version.length + 16
const headerSize = saltEnd + 12
const openError = 'Could not decrypt this file. Check the password and that the file is intact.'

export async function lock(file: File, password: string, mode: 'encrypt' | 'decrypt', signal: AbortSignal) {
  signal.throwIfAborted()
  if (!password) throw new ValidationError('Enter a password.')
  const subtle = webCrypto()
  const encrypt = mode === 'encrypt'
  if (file.size > (encrypt ? maxPlain : maxEncrypted)) {
    throw new ValidationError('Choose a file with an original size of 64 MiB or less.')
  }
  let header: Uint8Array<ArrayBuffer>
  if (encrypt) {
    header = crypto.getRandomValues(new Uint8Array(headerSize))
    header.set(version)
  } else {
    header = new Uint8Array(await read(file.slice(0, headerSize), signal))
    if (file.size < headerSize + 2 + 16 || !version.every((v, i) => v === header[i])) {
      throw new ValidationError('Choose an Estudely encrypted file (version 1).')
    }
  }
  const passwordKey = await abortable(subtle.importKey('raw', encoder.encode(password), 'PBKDF2', false, ['deriveKey']), signal)
  const key = await abortable(subtle.deriveKey({
    name: 'PBKDF2', hash: 'SHA-256', salt: header.subarray(version.length, saltEnd), iterations: 600_000,
  }, passwordKey, { name: 'AES-GCM', length: 256 }, false, [mode]), signal)
  const params = { name: 'AES-GCM', iv: header.subarray(saltEnd), additionalData: header, tagLength: 128 }
  if (encrypt) {
    const name = encoder.encode(leafName(file.name))
    if (name.length > maxLockName) throw new ValidationError('Shorten the file name and try again.')
    const length = new Uint8Array([name.length >> 8, name.length & 255])
    const plain = await read(new Blob([length, name, file]), signal)
    signal.throwIfAborted()
    const encrypted = await abortable(subtle.encrypt(params, key, plain), signal)
    return download('encrypted.esdy', new Blob([header, encrypted]))
  }
  const payload = await read(file.slice(headerSize), signal)
  signal.throwIfAborted()
  try {
    const plain = await abortable(subtle.decrypt(params, key, payload), signal)
    const length = new DataView(plain).getUint16(0)
    const size = plain.byteLength - 2 - length
    if (!length || length > maxLockName || size < 0 || size > maxPlain) throw new ValidationError(openError)
    const name = new TextDecoder('utf-8', { fatal: true }).decode(new Uint8Array(plain, 2, length))
    return download(leafName(name), new Blob([new Uint8Array(plain, 2 + length)]))
  } catch {
    signal.throwIfAborted()
    throw new ValidationError(openError)
  }
}
