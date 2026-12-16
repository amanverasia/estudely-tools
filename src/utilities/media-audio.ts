import { abortable } from '../lib/abortable'
import { ValidationError } from '../lib/errors'
import { isAudio } from '../lib/file-kind'
import { maxAudio } from '../lib/file-limits'
import { maxSeconds, preflightAudio, type WaveLayout } from './media-preflight'
import type { Run } from './types'

const sampleRate = 48000
type Samples = Pick<AudioBuffer, 'numberOfChannels' | 'sampleRate' | 'length' | 'getChannelData'>
export type Selection = { start: number; end: number } // frame indices, end exclusive

function checkAudio(audio: Samples) {
  if (![1, 2].includes(audio.numberOfChannels) || audio.sampleRate !== sampleRate || !audio.length) {
    throw new ValidationError('Choose a mono or stereo clip that can be decoded at 48 kHz.')
  }
  if (audio.length > maxSeconds * sampleRate) throw new ValidationError('Choose an audio clip of 2 minutes or less.')
}

// Uncompressed samples need no media decoder. This also keeps PCM available
// on systems where the browser's codec service does not answer.
function sampleReader(data: DataView, { float, bits }: WaveLayout) {
  if (float) return bits === 32 ? (i: number) => data.getFloat32(i, true) : (i: number) => data.getFloat64(i, true)
  if (bits === 8) return (i: number) => (data.getUint8(i) - 128) / 128
  if (bits === 16) return (i: number) => data.getInt16(i, true) / 32768
  if (bits === 24) return (i: number) => (data.getInt16(i + 1, true) * 256 + data.getUint8(i)) / 8388608
  return (i: number) => data.getInt32(i, true) / 2147483648
}

async function readWave(bytes: ArrayBuffer, wave: WaveLayout, signal: AbortSignal) {
  const { channels, rate, frames, bits, offset } = wave
  const audio = new AudioBuffer({ numberOfChannels: channels, length: frames, sampleRate: rate })
  const read = sampleReader(new DataView(bytes), wave)
  const width = bits / 8
  for (let c = 0; c < channels; c++) {
    const output = audio.getChannelData(c)
    let index = offset + c * width
    for (let start = 0; start < frames; start += 131072) {
      if (start) await new Promise(resolve => setTimeout(resolve, 0))
      signal.throwIfAborted()
      const end = Math.min(start + 131072, frames)
      for (let i = start; i < end; i++, index += channels * width) {
        const value = read(index)
        output[i] = Number.isFinite(value) ? Math.max(-1, Math.min(1, value)) : 0
      }
    }
  }
  if (rate === sampleRate) return audio
  const mix = new OfflineAudioContext(channels, Math.max(1, Math.round(frames * sampleRate / rate)), sampleRate)
  const source = mix.createBufferSource()
  source.buffer = audio
  source.connect(mix.destination)
  source.start()
  return mix.startRendering()
}

let stalled = false
function nativeDecode(bytes: ArrayBuffer) {
  if (stalled) throw new ValidationError('The audio decoder is still busy. Try a short PCM WAV file or reload.')
  const decoding = new OfflineAudioContext(2, 1, sampleRate).decodeAudioData(bytes)
  return new Promise<AudioBuffer>((resolve, reject) => {
    // Some codec services never settle. Allow subsequent PCM reads but do
    // not start another native decode until the abandoned operation returns.
    const timer = setTimeout(() => {
      stalled = true
      reject(new ValidationError('This browser could not decode the audio in time. Try a short PCM WAV file.'))
    }, 30_000)
    decoding.then(resolve, reject).finally(() => { clearTimeout(timer); stalled = false })
  })
}

// decodeAudioData takes a complete buffer and has no abort method. Don't start
// another native decoder while an abandoned one is still allocating samples.
let pending: Promise<void> | undefined
export async function decodeAudio(file: File, signal: AbortSignal) {
  signal.throwIfAborted()
  if (!file.size || file.size > maxAudio) throw new ValidationError('Choose a non-empty audio file of 16 MiB or less.')
  if (typeof OfflineAudioContext !== 'function') throw new ValidationError('Web Audio decoding is unavailable in this browser.')
  if (!isAudio(file)) throw new ValidationError('Select an audio file, such as a mono or stereo WAV.')
  let audio: AudioBuffer
  try {
    while (pending) await abortable(pending, signal)
    signal.throwIfAborted()
    const decoding = preflightAudio(file, signal).then(({ bytes, wave }) => {
      signal.throwIfAborted()
      return wave && typeof AudioBuffer === 'function' ? readWave(bytes, wave, signal) : nativeDecode(bytes)
    })
    const release = () => { pending = undefined }
    pending = decoding.then(release, release)
    audio = await abortable(decoding, signal)
  } catch (error) {
    signal.throwIfAborted()
    if (error instanceof ValidationError) throw error
    throw new ValidationError('This browser could not decode the audio. Try a shorter clip or a PCM WAV file.')
  }
  signal.throwIfAborted()
  checkAudio(audio)
  return audio
}

function checkFrames(audio: Samples, start: number, end: number) {
  if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start < 0 || start >= end || end > audio.length) {
    throw new ValidationError('Choose a start before the end, within the clip and at least one sample apart.')
  }
}

// Keep the same nearest-frame boundaries for preview, duration and download.
export function audioRange(audio: Samples, from: number, to: number): Selection {
  const start = Math.round(from * audio.sampleRate), end = Math.round(to * audio.sampleRate)
  const duration = audio.length / audio.sampleRate
  if (from < 0 || to > Math.max(duration, Number(duration.toFixed(6)))) throw new ValidationError('Choose times within the clip.')
  checkFrames(audio, start, end)
  return { start, end }
}

function header(frames: number, channels: number) {
  const bytes = new Uint8Array(44)
  const view = new DataView(bytes.buffer)
  const block = channels * 2
  const tag = (offset: number, name: string) => bytes.set(new TextEncoder().encode(name), offset)
  tag(0, 'RIFF')
  view.setUint32(4, 36 + frames * block, true)
  tag(8, 'WAVE')
  tag(12, 'fmt ')
  view.setUint32(16, 16, true)
  view.setUint16(20, 1, true) // linear PCM
  view.setUint16(22, channels, true)
  view.setUint32(24, sampleRate, true)
  view.setUint32(28, sampleRate * block, true)
  view.setUint16(32, block, true)
  view.setUint16(34, 16, true)
  tag(36, 'data')
  view.setUint32(40, frames * block, true)
  return bytes
}

export async function writeWav(audio: Samples, { start, end }: Selection, { signal, progress }: Pick<Run, 'signal' | 'progress'>) {
  signal.throwIfAborted()
  checkAudio(audio)
  checkFrames(audio, start, end)
  const channels = audio.numberOfChannels
  const samples = Array.from({ length: channels }, (_, i) => audio.getChannelData(i))
  const parts: BlobPart[] = [header(end - start, channels)]
  // Keep only one mutable PCM block and yield between blocks for Cancel.
  const block = 131072
  for (let i = start; i < end; i += block) {
    progress('Writing WAV…', i - start, end - start)
    await new Promise(resolve => setTimeout(resolve, 0))
    signal.throwIfAborted()
    const stop = Math.min(end, i + block)
    const view = new DataView(new ArrayBuffer((stop - i) * channels * 2))
    let offset = 0
    for (let frame = i; frame < stop; frame++) {
      for (let ch = 0; ch < channels; ch++) {
        const sample = Math.round(samples[ch]![frame]! * 32768)
        view.setInt16(offset, Math.min(32767, Math.max(-32768, sample)), true)
        offset += 2
      }
    }
    parts.push(new Blob([view]))
  }
  return new Blob(parts, { type: 'audio/wav' })
}
