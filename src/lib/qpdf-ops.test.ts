import { describe, expect, it } from 'vitest'
import { decryptPdf, encryptPdf, mentionsEncrypt, repairPdf, restrictionFlags } from './qpdf-ops'
import { pageCount } from './pdf-ops'
import { CorruptPdfError, EncryptedPdfError, ValidationError, WrongPasswordError } from './errors'
import { makePdf, makeRichPdf, pageTexts } from '../test/fixtures'
import { nodeQpdfFactory as f } from '../test/qpdf-node'

describe('qpdf ops', () => {
  it('encrypts with AES-256 so pdf-lib refuses it and decrypt restores it', async () => {
    const plain = await makePdf({ pages: 2 })
    const locked = await encryptPdf(f, plain, { userPassword: 'pa ss-"word"', ownerPassword: '' })
    expect(new TextDecoder('latin1').decode(locked)).toMatch(/\/Encrypt/)
    await expect(pageCount(locked)).rejects.toBeInstanceOf(EncryptedPdfError)
    const unlocked = await decryptPdf(f, locked, 'pa ss-"word"')
    expect(await pageTexts(unlocked)).toEqual(['Page 1', 'Page 2'])
  })
  it('wrong password → WrongPasswordError', async () => {
    const locked = await encryptPdf(f, await makePdf(), { userPassword: 'right', ownerPassword: 'owner' })
    await expect(decryptPdf(f, locked, 'wrong')).rejects.toBeInstanceOf(WrongPasswordError)
  })
  it('password starting with "-" is not parsed as a flag', async () => {
    const locked = await encryptPdf(f, await makePdf(), { userPassword: '--decrypt', ownerPassword: '' })
    expect(await pageTexts(await decryptPdf(f, locked, '--decrypt'))).toHaveLength(3)
  })
  it('requires a user password', async () => {
    await expect(encryptPdf(f, await makePdf(), { userPassword: '', ownerPassword: '' })).rejects.toBeInstanceOf(ValidationError)
  })
  it('decrypting an unencrypted PDF explains there is nothing to remove', async () => {
    const p = decryptPdf(f, await makePdf({ pages: 1 }), 'anything')
    await expect(p).rejects.toBeInstanceOf(ValidationError)
    await expect(p).rejects.toThrow('This PDF isn’t password-protected, so there’s nothing to remove.')
  })
  it('owner-password-only PDF (empty user password) is still unlocked', async () => {
    const q = await f({ printErr: () => {} })
    q.FS.writeFile('/in.pdf', await makePdf({ pages: 2 }))
    q.callMain(['--encrypt', '--user-password=', '--owner-password=own', '--bits=256', '--', '/in.pdf', '/out.pdf'])
    const locked = q.FS.readFile('/out.pdf')
    expect(new TextDecoder('latin1').decode(locked)).toMatch(/\/Encrypt/)
    expect(await pageTexts(await decryptPdf(f, locked, 'own'))).toEqual(['Page 1', 'Page 2'])
  })
  it('non-PDF input → CorruptPdfError, not WrongPasswordError', async () => {
    await expect(decryptPdf(f, new TextEncoder().encode('not a pdf'), 'x')).rejects.toBeInstanceOf(CorruptPdfError)
  })
  it('does not leak qpdf messages to the console', async () => {
    const orig = console.error
    const seen: unknown[] = []
    console.error = (...a: unknown[]) => { seen.push(a) }
    try {
      const locked = await encryptPdf(f, await makePdf(), { userPassword: 'right', ownerPassword: '' })
      await decryptPdf(f, locked, 'wrong').catch(() => {})
    } finally { console.error = orig }
    expect(seen).toEqual([])
    expect(console.error).toBe(orig)
  })
  it('adding a password to an already-protected PDF says it is protected, not "wrong password"', async () => {
    const locked = await encryptPdf(f, await makePdf(), { userPassword: 'first', ownerPassword: 'owner' })
    await expect(encryptPdf(f, locked, { userPassword: 'second', ownerPassword: '' })).rejects.toBeInstanceOf(EncryptedPdfError)
  })
})

describe('PDF repair', () => {
  it('recovers page content with a missing startxref, and reports the structural warning', async () => {
    const plain = await makeRichPdf()
    const end = new TextDecoder('latin1').decode(plain).lastIndexOf('startxref')
    expect(end).toBeGreaterThan(0)
    const repaired = await repairPdf(f, plain.subarray(0, end))
    expect(repaired.warnings).toBe(true)
    expect(await pageTexts(repaired.bytes)).toEqual(await pageTexts(plain))
    expect((await repairPdf(f, repaired.bytes)).warnings).toBe(false)
  })
  it('does not return garbage or mislabel an encrypted document as damaged', async () => {
    await expect(repairPdf(f, new Uint8Array([1, 2]))).rejects.toBeInstanceOf(CorruptPdfError)
    const locked = await encryptPdf(f, await makePdf(), { userPassword: 'synthetic', ownerPassword: '' })
    await expect(repairPdf(f, locked)).rejects.toBeInstanceOf(EncryptedPdfError)
  })
})

describe('mentionsEncrypt', () => {
  it('finds the encryption dictionary of a protected file and not in a plain one', async () => {
    const plain = await makePdf({ pages: 1 })
    expect(mentionsEncrypt(plain)).toBe(false)
    expect(mentionsEncrypt(await encryptPdf(f, plain, { userPassword: 'pw', ownerPassword: '' }))).toBe(true)
    expect(mentionsEncrypt(new Uint8Array([0x2f, 0x45, 0x6e]))).toBe(false) // a cut-off marker
  })
})

describe('restrictions', () => {
  // /P in the encryption dictionary: bit 3 (4) print, bit 4 (8) modify, bit 5 (16) copy, bit 12 (2048) high-quality print.
  const perms = (b: Uint8Array) => Number(/\/P (-?\d+)/.exec(new TextDecoder('latin1').decode(b))![1]) >>> 0
  it('no flags for an unrestricted file, so it stays as it was', () => {
    expect(restrictionFlags({})).toEqual([])
    expect(restrictionFlags({ print: 'full', extract: true, modify: true })).toEqual([])
  })
  it('sets the print, copy and edit bits only when asked', async () => {
    const plain = await makePdf({ pages: 1 })
    const open = perms(await encryptPdf(f, plain, { userPassword: 'pw', ownerPassword: 'own' }))
    expect(open & 4).toBe(4); expect(open & 8).toBe(8); expect(open & 16).toBe(16)
    const locked = perms(await encryptPdf(f, plain, { userPassword: 'pw', ownerPassword: 'own', print: 'none', extract: false, modify: false }))
    expect(locked & 4).toBe(0); expect(locked & 8).toBe(0); expect(locked & 16).toBe(0)
    const low = perms(await encryptPdf(f, plain, { userPassword: 'pw', ownerPassword: 'own', print: 'low' }))
    expect(low & 4).toBe(4); expect(low & 2048).toBe(0)
  })
  it('a restricted file still opens with the user password and decrypts with it', async () => {
    const plain = await makePdf({ pages: 2 })
    const locked = await encryptPdf(f, plain, { userPassword: 'pw', ownerPassword: 'own', extract: false })
    expect(await pageTexts(await decryptPdf(f, locked, 'pw'))).toEqual(['Page 1', 'Page 2'])
  })
})
