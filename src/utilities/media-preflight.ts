import { abortable } from '../lib/abortable'
import { ValidationError } from '../lib/errors'
import { compressedInfo, type AudioInfo } from './media-compressed'

export const maxSeconds = 120
export interface WaveLayout {
  offset: number
  frames: number
  channels: number
  rate: number
  bits: number
  float: boolean
}

function check({ channels, seconds }: AudioInfo) {
  if (channels !== undefined && channels !== 1 && channels !== 2) {
    throw new ValidationError('Choose a mono or stereo clip.')
  }
  if (seconds !== undefined && seconds > maxSeconds) throw new ValidationError('Choose an audio clip of 2 minutes or less.')
}

function invalid(): never {
  throw new ValidationError('This browser could not decode the audio safely. Select a standard PCM WAV file.')
}

async function header(file: File, offset: number, size: number, signal: AbortSignal) {
  signal.throwIfAborted()
  const bytes = await abortable(file.slice(offset, offset + size).arrayBuffer(), signal)
  signal.throwIfAborted()
  return new DataView(bytes)
}

// Inspect the RIFF chunk table, not just the conventional 44-byte header.
// Skip sample data and artwork by offset. Bound reads even on zero-size chunks.
async function checkWave(file: File, head: DataView, signal: AbortSignal) {
  if (head.getUint32(8) !== 0x57415645 || head.getUint32(4, true) + 8 !== file.size) invalid() // WAVE
  let offset = 12, rate = 0, block = 0, channels = 0, bits = 0, format = 0
  let data: WaveLayout | undefined
  for (let chunks = 0; offset < file.size; chunks++) {
    if (chunks >= 128 || offset + 8 > file.size) invalid()
    const chunk = offset + 48 <= head.byteLength || head.byteLength === file.size
      ? new DataView(head.buffer, offset) : await header(file, offset, 48, signal)
    const length = chunk.getUint32(4, true)
    const end = offset + 8 + length
    if (end > file.size) invalid()
    switch (chunk.getUint32(0)) {
      case 0x666d7420: { // fmt
        if (rate || length < 16) invalid()
        format = chunk.getUint16(8, true)
        channels = chunk.getUint16(10, true)
        check({ channels })
        rate = chunk.getUint32(12, true)
        block = chunk.getUint16(20, true)
        bits = chunk.getUint16(22, true)
        if (format === 0xfffe) { // WAVE_FORMAT_EXTENSIBLE, standard subtype GUID
          if (length < 40 || chunk.getUint16(24, true) < 22 || chunk.getUint32(36) !== 0x00001000 ||
            chunk.getUint32(40) !== 0x800000aa || chunk.getUint32(44) !== 0x00389b71) invalid()
          format = chunk.getUint32(32, true)
        }
        const widths = format === 1 ? [8, 16, 24, 32] : format === 3 ? [32, 64] : []
        if (!rate || !widths.includes(bits) || block !== channels * bits / 8) invalid()
        break
      }
      case 0x64617461: // data
        if (data || !rate || !length || length % block) invalid()
        // Do not trust the redundant average bytes/second or fact sample count.
        check({ seconds: length / block / rate })
        data = { offset: offset + 8, frames: length / block, channels, rate, bits, float: format === 3 }
        break
    }
    offset = end + (length & 1)
  }
  if (!data) invalid()
  return data
}

export async function preflightAudio(file: File, signal: AbortSignal) {
  const head = await header(file, 0, 4096, signal)
  const riff = head.byteLength >= 12 && head.getUint32(0) === 0x52494646 // RIFF, regardless of name or MIME
  const wave = riff ? await checkWave(file, head, signal) : undefined
  signal.throwIfAborted()
  // The encoded file is already capped at 16 MiB. Reuse this same buffer for
  // compressed frame/container inspection and the subsequent Web Audio call.
  const bytes = await file.arrayBuffer()
  signal.throwIfAborted()
  if (!wave) {
    const local = compressedInfo(new DataView(bytes))
    if (!local) invalid()
    check(local)
    // Even assigning a Blob to srcObject can create a media URL in WebKit.
    // Require timing in the file instead of opening an HTML media element.
    if (!Number.isFinite(local.seconds) || !local.seconds || local.seconds < 0 || !local.channels) {
      throw new ValidationError('Could not check the clip length and channels. Try a short PCM WAV file.')
    }
  }
  return { bytes, wave }
}
