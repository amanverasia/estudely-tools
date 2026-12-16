import { afterEach, expect, it, vi } from 'vitest'
import { ValidationError } from '../lib/errors'
import { MiB } from '../lib/file-limits'
import { audioRange, decodeAudio, writeWav } from './media-audio'
import { pcmFile } from './media-fixture'

const marker = 'ESDY-LEAK-7f3a9c'
const signal = new AbortController().signal
const rate = 48000
function samples(...channels: Float32Array<ArrayBuffer>[]) {
  return {
    length: channels[0]!.length, sampleRate: rate, numberOfChannels: channels.length,
    getChannelData: (i: number) => channels[i]!,
  }
}
afterEach(() => vi.unstubAllGlobals())

it('rounds both boundaries to the nearest frame and rejects empty or out-of-clip ranges', () => {
  const audio = samples(new Float32Array(rate))
  expect(audioRange(audio, 0.000021, 0.999999)).toEqual({ start: 1, end: rate })
  expect(audioRange(audio, 0, 1 / rate)).toEqual({ start: 0, end: 1 })
  for (const [from, to] of [[0, 0], [0.7, 0.5], [0, 0.000001], [-0.01, 1], [0, 1.01], [NaN, 1], [0, Infinity]] as const) {
    expect(() => audioRange(audio, from, to)).toThrow(ValidationError)
  }
})

it('writes only selected frames, interleaved and clamped in a 16-bit little-endian stereo WAV', async () => {
  const audio = samples(Float32Array.of(0.125, -2, 0.25, 0, 0.125), Float32Array.of(0.125, 2, -0.5, 1, 0.125))
  const range = audioRange(audio, 1 / rate, 4 / rate)
  const wav = await writeWav(audio, range, { signal, progress: vi.fn() })
  expect(wav.type).toBe('audio/wav')
  const bytes = Buffer.from(await wav.arrayBuffer())
  expect(bytes.length).toBe(56)
  expect(bytes.toString('ascii', 0, 4)).toBe('RIFF')
  expect(bytes.readUInt32LE(4)).toBe(48)
  expect(bytes.toString('ascii', 8, 16)).toBe('WAVEfmt ')
  expect(bytes.readUInt32LE(16)).toBe(16)
  expect(bytes.readUInt16LE(20)).toBe(1)
  expect(bytes.readUInt16LE(22)).toBe(2)
  expect(bytes.readUInt32LE(24)).toBe(rate)
  expect(bytes.readUInt32LE(28)).toBe(4 * rate)
  expect(bytes.readUInt16LE(32)).toBe(4)
  expect(bytes.readUInt16LE(34)).toBe(16)
  expect(bytes.toString('ascii', 36, 40)).toBe('data')
  expect(bytes.readUInt32LE(40)).toBe(12)
  expect(Array.from({ length: 6 }, (_, i) => bytes.readInt16LE(44 + 2 * i))).toEqual([-32768, 32767, 8192, -16384, 0, 32767])
})

it('keeps the last partial mono block and lets a cancellation interrupt encoding between blocks', async () => {
  const data = new Float32Array(3 * rate)
  data[data.length - 1] = 0.5
  const audio = samples(data)
  const range = audioRange(audio, 0, 3)
  const wav = await writeWav(audio, range, { signal, progress: vi.fn() })
  expect(wav.size).toBe(44 + 2 * data.length)
  expect(new DataView(await wav.slice(-2).arrayBuffer()).getInt16(0, true)).toBe(16384)
  const controller = new AbortController()
  await expect(writeWav(audio, range, {
    signal: controller.signal, progress: (_, done) => { if (done) controller.abort() },
  })).rejects.toMatchObject({ name: 'AbortError' })
})

it('checks size before reading, checks decoded length and channels, and hides codec errors', async () => {
  const decode = vi.fn()
  vi.stubGlobal('OfflineAudioContext', class { decodeAudioData = decode })
  const file = pcmFile(8, 1, `${marker}.wav`)
  const tooLarge = new File(['x'], 'long.mp3')
  Object.defineProperty(tooLarge, 'size', { value: 16 * MiB + 1 })
  const read = vi.spyOn(tooLarge, 'arrayBuffer')
  await expect(decodeAudio(tooLarge, signal)).rejects.toThrow('16 MiB')
  expect(read).not.toHaveBeenCalled()
  await expect(decodeAudio(new File([], 'empty.wav'), signal)).rejects.toThrow('non-empty')
  await expect(decodeAudio(new File([marker], 'doc.txt'), signal)).rejects.toThrow('Select an audio file')
  expect(decode).not.toHaveBeenCalled()
  decode.mockResolvedValueOnce({ sampleRate: rate, length: 120 * rate + 1, numberOfChannels: 1 })
    .mockResolvedValueOnce({ sampleRate: rate, length: 5, numberOfChannels: 6 })
    .mockRejectedValueOnce(new Error(marker))
  await expect(decodeAudio(file, signal)).rejects.toThrow('2 minutes')
  await expect(decodeAudio(file, signal)).rejects.toThrow('mono or stereo')
  const bad = decodeAudio(file, signal)
  await expect(bad).rejects.toThrow('could not decode')
  await expect(bad).rejects.not.toThrow(marker)
  vi.stubGlobal('OfflineAudioContext', undefined)
  await expect(decodeAudio(file, signal)).rejects.toThrow('unavailable')
})

it('abandons a pending decoder immediately but waits for its memory before starting a replacement', async () => {
  const file = pcmFile()
  let release!: () => void
  const audio = samples(Float32Array.of(0))
  const decode = vi.fn().mockImplementationOnce(() => new Promise<void>(resolve => { release = resolve }))
    .mockResolvedValueOnce(audio)
  vi.stubGlobal('OfflineAudioContext', class { decodeAudioData = decode })
  const controller = new AbortController()
  const first = decodeAudio(file, controller.signal)
  await vi.waitFor(() => expect(decode).toHaveBeenCalledOnce())
  controller.abort()
  await expect(first).rejects.toMatchObject({ name: 'AbortError' })
  const replacement = pcmFile(8, 1, 'other.wav')
  const read = vi.spyOn(replacement, 'arrayBuffer')
  const second = decodeAudio(replacement, signal)
  expect(read).not.toHaveBeenCalled()
  release()
  await expect(second).resolves.toBe(audio)
})
