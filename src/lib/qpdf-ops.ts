import type { QpdfFactory } from './qpdf-types'
import { CorruptPdfError, EncryptedPdfError, ValidationError, WrongPasswordError } from './errors'
export type { QpdfFactory } from './qpdf-types'

// One fresh Emscripten instance per job: qpdf's main() may leave global state
// behind, and a fresh instance makes "clear" a real reset. The wasm bytes are
// cached by the browser, so this costs one compile, not a download.
async function run(factory: QpdfFactory, input: Uint8Array, args: (inPath: string, outPath: string) => string[], onWarning?: () => void): Promise<Uint8Array> {
  const errs: string[] = []
  const q = await factory({ printErr: l => errs.push(l) })
  q.FS.writeFile('/in.pdf', input)
  let code: number
  try { code = q.callMain(args('/in.pdf', '/out.pdf')) } catch (e) {
    code = typeof (e as { status?: number }).status === 'number' ? (e as { status: number }).status : 2
  }
  const log = errs.join('\n')
  // qpdf exit codes: 0 ok, 3 ok-with-warnings, 2 error.
  if (code !== 0 && code !== 3) {
    if (/invalid password/i.test(log)) throw new WrongPasswordError('wrong password')
    throw new CorruptPdfError('qpdf failed')
  }
  if (code === 3) onWarning?.()
  const out = q.FS.readFile('/out.pdf')
  try { q.FS.unlink('/in.pdf'); q.FS.unlink('/out.pdf') } catch { /* instance is discarded anyway */ }
  return out
}

// qpdf's 256-bit permission flags; none are given for an unrestricted file, so it stays as before.
export function restrictionFlags(r: Restrictions): string[] {
  const flags: string[] = []
  if (r.print && r.print !== 'full') flags.push(`--print=${r.print}`)
  if (r.extract === false) flags.push('--extract=n')
  if (r.modify === false) flags.push('--modify=none')
  return flags
}

// What a viewer is asked to allow once the file is open. "full"/"all"/"yes" are what an unrestricted file has.
export interface Restrictions { print?: 'full' | 'low' | 'none'; extract?: boolean; modify?: boolean }

export async function encryptPdf(factory: QpdfFactory, input: Uint8Array, p: { userPassword: string; ownerPassword: string } & Restrictions): Promise<Uint8Array> {
  if (!p.userPassword) throw new ValidationError('Enter a password to open the PDF.')
  const owner = p.ownerPassword || p.userPassword
  // --key=value form so passwords that start with "-" aren't read as flags.
  try {
    return await run(factory, input, (i, o) => ['--encrypt', `--user-password=${p.userPassword}`, `--owner-password=${owner}`, '--bits=256', ...restrictionFlags(p), '--', i, o])
  } catch (e) {
    // The input is already password-protected: "wrong password" would be
    // confusing when the user has only just chosen a new one.
    if (e instanceof WrongPasswordError) throw new EncryptedPdfError('already encrypted')
    throw e
  }
}

// An encrypted PDF names its encryption dictionary in the trailer (or the cross-reference stream
// dictionary), which is never inside a compressed object stream, so a plain byte search finds it.
const ENCRYPT = [0x2f, 0x45, 0x6e, 0x63, 0x72, 0x79, 0x70, 0x74] // "/Encrypt"
export function mentionsEncrypt(bytes: Uint8Array): boolean {
  const n = bytes.length - ENCRYPT.length
  for (let i = bytes.indexOf(ENCRYPT[0]!); i !== -1 && i <= n; i = bytes.indexOf(ENCRYPT[0]!, i + 1)) {
    let k = 1
    while (k < ENCRYPT.length && bytes[i + k] === ENCRYPT[k]) k++
    if (k === ENCRYPT.length) return true
  }
  return false
}

// One qpdf run, not two: a probe with --is-encrypted would compile a second instance. A file that
// qpdf decrypts without any encryption in it was never protected, and that is reported instead.
export async function decryptPdf(factory: QpdfFactory, input: Uint8Array, password: string): Promise<Uint8Array> {
  const out = await run(factory, input, (i, o) => [`--password=${password}`, '--decrypt', i, o])
  if (!mentionsEncrypt(input)) throw new ValidationError('This PDF isn’t password-protected, so there’s nothing to remove.')
  return out
}

// Compression, step 2: rewrite the file with qpdf, packing objects into
// compressed object streams and re-compressing every Flate stream at the
// highest level. Lossless; the caller keeps the input if this is not smaller.
export async function optimizePdf(factory: QpdfFactory, input: Uint8Array): Promise<Uint8Array> {
  try {
    return await run(factory, input, (i, o) => ['--object-streams=generate', '--compression-level=9', '--recompress-flate', '--', i, o])
  } catch (e) {
    if (e instanceof WrongPasswordError) throw new EncryptedPdfError('encrypted')
    throw e
  }
}

// qpdf-wasm can reject a missing startxref outright. pdf-lib can instead
// read objects sequentially; let qpdf check and rewrite that reconstruction.
export async function repairPdf(factory: QpdfFactory, input: Uint8Array) {
  let warnings = false
  const rewrite = (data: Uint8Array) => run(factory, data, (i, o) =>
    ['--object-streams=disable', '--stream-data=preserve', '--', i, o], () => { warnings = true })
  try {
    const bytes = await rewrite(input)
    return { bytes, warnings }
  } catch (err) {
    if (err instanceof WrongPasswordError) throw new EncryptedPdfError('encrypted')
    if (!(err instanceof CorruptPdfError)) throw err
    if (mentionsEncrypt(input)) throw new EncryptedPdfError('encrypted')
    const { loadPdf } = await import('./pdf-ops')
    const doc = await loadPdf(input)
    try {
      if (!doc.getPageCount()) throw err
      const rebuilt = await doc.save({ addDefaultPage: false, updateFieldAppearances: false, useObjectStreams: false })
      return { bytes: await rewrite(rebuilt), warnings: true }
    } catch {
      throw err
    }
  }
}
