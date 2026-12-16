import { ValidationError } from '../lib/errors'
import type { RgbaImage } from '../lib/scan-pixels'
import { renderPng } from './data-png'

const encoder = new TextEncoder()
const TOO_LONG = 'Shorten each QR code to 2,331 UTF-8 bytes or fewer. Some characters use several bytes.'

export function wifiPayload(ssid: string, security: 'WPA' | 'WEP' | 'nopass', password: string, hidden: boolean) {
  if (ssid.length > 32 || !ssid.trim() || encoder.encode(ssid).length > 32) {
    throw new ValidationError('Enter a network name of 1 to 32 UTF-8 bytes.')
  }
  if (security !== 'nopass' && !password) throw new ValidationError('Enter a password or choose an open network.')
  const wifiText = (s: string) => s.replace(/[\\;,":]/g, '\\$&')
  const secret = security === 'nopass' ? '' : `P:${wifiText(password)};`
  return `WIFI:T:${security};S:${wifiText(ssid)};${secret}${hidden ? 'H:true;' : ''};`
}

// Fold vCard lines at 75 octets, without splitting a UTF-8 character.
function fold(line: string) {
  let used = 0, result = ''
  for (const char of line) {
    const size = encoder.encode(char).length
    if (used + size > 75) {
      result += '\r\n '
      used = 1
    }
    result += char
    used += size
  }
  return result
}

export function contactPayload(name: string, phone: string, email: string) {
  if (!name.trim() || [name, phone, email].some(s => /\p{Cc}/u.test(s))) {
    throw new ValidationError('Enter a name and keep each contact field on one line.')
  }
  if (phone && (!/^\+?[\d ().-]+$/.test(phone) || !/\d/.test(phone))) throw new ValidationError('Check the phone number.')
  if (email && !/^[^\s@]+@[^\s@]+$/.test(email)) throw new ValidationError('Check the email address.')
  const cardText = (s: string) => s.replace(/[\\;,]/g, '\\$&')
  const full = cardText(name.trim())
  const lines = ['BEGIN:VCARD', 'VERSION:3.0', `N:;${full};;;`, `FN:${full}`]
  if (phone) lines.push(`TEL;TYPE=CELL:${phone}`)
  if (email) lines.push(`EMAIL:${cardText(email)}`)
  lines.push('END:VCARD', '')
  if (lines.join('').length > 2331) throw new ValidationError(TOO_LONG)
  return lines.map(fold).join('\r\n')
}

export function upiPayload(name: string, id: string, amount: string) {
  if (!name.trim() || /\p{Cc}/u.test(name)) throw new ValidationError('Enter the payee name.')
  if (!/^[a-z0-9][a-z0-9._-]*@[a-z0-9][a-z0-9.-]*$/i.test(id)) {
    throw new ValidationError('Enter a UPI ID in the form name@bank.')
  }
  if (amount && (!/^\d+(?:\.\d{1,2})?$/.test(amount) || !/[1-9]/.test(amount))) {
    throw new ValidationError('Enter a positive amount with at most two decimal places, or leave it blank.')
  }
  // The payment string is encoded only into the PNG. Never bind it to a link.
  try {
    return `upi://pay?pa=${encodeURIComponent(id)}&pn=${encodeURIComponent(name.trim())}${amount ? `&am=${amount}` : ''}&cu=INR`
  } catch { throw new ValidationError('Check the characters in the payee name.') }
}

export async function qrPng(text: string, size: number, signal: AbortSignal) {
  signal.throwIfAborted()
  if (!text.trim()) throw new ValidationError('Enter some text or a link to encode.')
  if (text.length > 2331 || encoder.encode(text).length > 2331) throw new ValidationError(TOO_LONG)
  const { default: qrcode } = await import('qrcode-generator')
  signal.throwIfAborted()
  // qrcode-generator otherwise truncates each UTF-16 code unit to one byte.
  qrcode.stringToBytes = value => Array.from(encoder.encode(value))
  const code = qrcode(0, 'M')
  code.addData(text, 'Byte')
  try { code.make() } catch { throw new ValidationError(TOO_LONG) }
  return renderPng(size, size, signal, ctx => {
    // Centre whole pixels and retain at least four blank modules on each edge.
    const count = code.getModuleCount()
    const cell = Math.floor(size / (count + 8))
    const margin = Math.floor((size - cell * count) / 2)
    ctx.translate(margin, margin)
    code.renderTo2dContext(ctx, cell)
  })
}

export async function readQr(image: RgbaImage, signal: AbortSignal) {
  const { default: jsQR } = await import('jsqr').catch(() => {
    throw new ValidationError('The QR reader did not load. Check your connection and reload.')
  })
  signal.throwIfAborted()
  let result: ReturnType<typeof jsQR>
  try {
    result = jsQR(image.data, image.width, image.height)
  } catch { return } // A malformed pattern need not prevent other formats decoding.
  if (!result) return
  if (!result.data || result.chunks.some(chunk => chunk.type === 'byte' && 'bytes' in chunk && chunk.bytes.length &&
    !('text' in chunk && chunk.text))) {
    throw new ValidationError('The QR code does not contain readable text. Try a UTF-8 text code.')
  }
  return result.data
}
