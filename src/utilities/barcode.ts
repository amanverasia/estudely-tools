import type { RgbaImage } from '../lib/scan-pixels'

export interface Code {
  format: string
  value: string
}

// EAN/UPC digits consist of four alternating runs spanning seven modules.
// L and R have identical widths (opposite colours); G reverses those widths.
const digits = ['3211', '2221', '2122', '1411', '1132', '1231', '1114', '1312', '1213', '3112']
const reversed = digits.map(digit => [...digit].reverse().join(''))
const parity = ['LLLLLL', 'LLGLGG', 'LLGGLG', 'LLGGGL', 'LGLLGG', 'LGGLLG', 'LGGGLL', 'LGLGLG', 'LGLGGL', 'LGGLGL']

function symbol(runs: number[], start: number, half: 4 | 6): Code | undefined {
  const centre = start + 3 + 4 * half, end = centre + 5 + 4 * half
  if (end + 3 >= runs.length) return
  const unit = (runs[start]! + runs[start + 1]! + runs[start + 2]!) / 3
  if (runs[start - 1]! < 3 * unit || runs[end + 3]! < 3 * unit) return
  // Guards: 101, 01010 and 101. Check each before interpreting any digits.
  for (const guard of [start, centre, end]) {
    for (let i = guard; i < guard + (guard === centre ? 5 : 3); i++) {
      if (Math.abs(runs[i]! / unit - 1) > 0.65) return
    }
  }
  let value = '', left = ''
  for (let i = 0; i < 2 * half; i++) {
    const at = start + 3 + 4 * i + (i < half ? 0 : 5)
    const group = runs.slice(at, at + 4)
    const scale = group.reduce((sum, width) => sum + width, 0) / 7
    if (Math.abs(scale / unit - 1) > 0.4) return
    const widths = group.map(width => Math.round(width / scale)).join('')
    let digit = digits.indexOf(widths)
    if (i < half) {
      left += digit < 0 ? 'G' : 'L'
      if (digit < 0) digit = reversed.indexOf(widths)
    }
    if (digit < 0) return
    value += digit
  }
  if (half === 6) {
    const first = parity.indexOf(left)
    if (first < 0) return
    value = first + value
  } else if (left !== 'LLLL') return
  let sum = 0
  for (let i = 0; i < value.length; i++) sum += Number(value[i]) * ((value.length - i) % 2 ? 1 : 3)
  if (sum % 10) return
  if (half === 6 && value.startsWith('0')) return { format: 'UPC-A', value: value.slice(1) }
  return { format: half === 6 ? 'EAN-13' : 'EAN-8', value }
}

function line(data: Uint8ClampedArray, start: number, step: number, length: number) {
  const gray = new Uint8Array(length)
  let min = 255, max = 0
  for (let i = 0, p = start * 4; i < length; i++, p += step * 4) {
    const v = (data[p]! + 2 * data[p + 1]! + data[p + 2]!) >> 2
    gray[i] = v
    min = Math.min(min, v); max = Math.max(max, v)
  }
  if (max - min < 32) return
  const threshold = (max + min) / 2
  const runs = [0] // Even indices are spaces, odd indices are bars.
  for (const v of gray) {
    if ((v < threshold) === (runs.length % 2 === 1)) runs.push(1)
    else runs[runs.length - 1]!++
  }
  if (runs.length % 2 === 0) runs.push(0)
  for (let direction = 0; direction < 2; direction++) {
    for (let i = 1; i + 43 < runs.length; i += 2) {
      const code = symbol(runs, i, 6) ?? symbol(runs, i, 4)
      if (code) return code
    }
    runs.reverse()
  }
}

/** Sample from the centre out along both axes, without rotating or copying the frame. */
export function readRetail({ data, width, height }: RgbaImage): Code | undefined {
  for (let divisions = 2; divisions <= 32; divisions *= 2) {
    for (let i = 1; i < divisions; i += 2) {
      const code = line(data, Math.floor(height * i / divisions) * width, 1, width)
        ?? line(data, Math.floor(width * i / divisions), width, height)
      if (code) return code
    }
  }
}
