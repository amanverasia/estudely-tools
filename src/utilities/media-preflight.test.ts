import { createCanvas } from '@napi-rs/canvas'
import { afterEach, expect, it, vi } from 'vitest'
import { MiB } from '../lib/file-limits'
import { accepts, utilities } from '../tools/catalog'
import { decodeAudio } from './media-audio'
import { compressedInfo } from './media-compressed'
import { pcmFile } from './media-fixture'

const signal = new AbortController().signal
const marker = 'ESDY-LEAK-7f3a9c'

function decoder() {
  const decode = vi.fn(async () => ({ length: 48000, sampleRate: 48000, numberOfChannels: 1 }))
  vi.stubGlobal('OfflineAudioContext', class { decodeAudioData = decode })
  return decode
}

afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

it('rejects a 30-minute 8 kHz 8-bit mono WAV under 16 MiB before a whole-file read or native decode', async () => {
  const decode = decoder()
  const file = pcmFile(30 * 60 * 8000, 1, `${marker}.mp3`)
  expect(file.size).toBeLessThan(16 * MiB)
  const read = vi.spyOn(file, 'arrayBuffer'), slice = vi.spyOn(file, 'slice')
  await expect(decodeAudio(file, signal)).rejects.toThrow('2 minutes')
  expect(slice.mock.calls).toEqual([[0, 4096]])
  expect(read).not.toHaveBeenCalled()
  expect(decode).not.toHaveBeenCalled()
})

it('skips large, odd metadata, enforces the frame limit and rejects multichannel and inconsistent WAV layouts', async () => {
  const decode = decoder()
  await decodeAudio(pcmFile(120 * 8000, 2, 'ok.wav', 65537), signal)
  await expect(decodeAudio(pcmFile(120 * 8000 + 1, 1, 'long.wav', 1), signal)).rejects.toThrow('2 minutes')
  await expect(decodeAudio(pcmFile(2, 6), signal)).rejects.toThrow('mono or stereo')
  const damaged = Buffer.from(await pcmFile().arrayBuffer())
  damaged.writeUInt16LE(16, 32) // invalid block alignment
  await expect(decodeAudio(new File([damaged], 'bad.wav'), signal)).rejects.toThrow('PCM WAV')
  const valid = Buffer.from(await pcmFile().arrayBuffer())
  const chunks = Buffer.concat([valid.subarray(0, 12), Buffer.alloc(8 * 129), valid.subarray(12)])
  chunks.writeUInt32LE(chunks.length - 8, 4)
  await expect(decodeAudio(new File([chunks], 'many.wav'), signal)).rejects.toThrow('PCM WAV')
  expect(decode).toHaveBeenCalledOnce()
})

it('cancels a stalled WAV header read without tying up the next clip', async () => {
  const decode = decoder(), controller = new AbortController()
  const slow = pcmFile()
  const header = slow.slice(0, 44)
  vi.spyOn(header, 'arrayBuffer').mockReturnValue(new Promise(() => {}))
  vi.spyOn(slow, 'slice').mockReturnValue(header)
  const pending = decodeAudio(slow, controller.signal)
  controller.abort()
  await expect(pending).rejects.toMatchObject({ name: 'AbortError' })
  await decodeAudio(pcmFile(), signal)
  expect(decode).toHaveBeenCalledOnce()
})

function flac(seconds: number, channels = 1) {
  const block = Buffer.alloc(42)
  block.write('fLaC')
  block.writeUInt32BE(0x80000022, 4)
  block.writeUInt32BE(48000 * 4096 + (channels - 1) * 512 + 15 * 16, 18)
  block.writeUInt32BE(seconds * 48000, 22)
  return new File([block], `${marker}.flac`)
}

it('checks compressed audio using only file bytes, without a media URL or HTML audio element', async () => {
  const decode = decoder(), open = vi.fn()
  vi.stubGlobal('Audio', open)
  const create = vi.spyOn(URL, 'createObjectURL')
  await expect(decodeAudio(flac(0), signal)).rejects.toThrow('check the clip length')
  await decodeAudio(flac(1), signal)
  expect(open).not.toHaveBeenCalled()
  expect(create).not.toHaveBeenCalled()
  expect(decode).toHaveBeenCalledOnce()
})

it('times out a stalled codec and permits another native decode only once the first returns', async () => {
  vi.useFakeTimers()
  const decode = decoder()
  let release!: () => void
  decode.mockImplementationOnce(() => new Promise(resolve => {
    release = () => resolve({ length: 48000, sampleRate: 48000, numberOfChannels: 1 })
  }))
  const rejected = expect(decodeAudio(flac(1), signal)).rejects.toThrow('in time')
  await vi.waitFor(() => expect(decode).toHaveBeenCalledOnce())
  await vi.advanceTimersByTimeAsync(30_000)
  await rejected
  await expect(decodeAudio(flac(1), signal)).rejects.toThrow('still busy')
  expect(decode).toHaveBeenCalledOnce()
  release()
  await decodeAudio(flac(1), signal)
  expect(decode).toHaveBeenCalledTimes(2)
  expect(vi.getTimerCount()).toBe(0)
})

it('deinterleaves signed 24-bit PCM and sanitises non-finite float samples without a codec', async () => {
  const decode = decoder()
  vi.stubGlobal('AudioBuffer', class {
    sampleRate = 48000
    numberOfChannels = 2
    length = 2
    data = [new Float32Array(2), new Float32Array(2)]
    getChannelData(i: number) { return this.data[i] }
  })
  for (const bits of [24, 32, 64]) {
    const raw = Buffer.from(await pcmFile(bits / 4, 2).arrayBuffer())
    raw.writeUInt16LE(bits === 24 ? 1 : 3, 20)
    raw.writeUInt32LE(48000, 24)
    raw.writeUInt32LE(48000 * bits / 4, 28)
    raw.writeUInt16LE(bits / 4, 32)
    raw.writeUInt16LE(bits, 34)
    if (bits === 24) raw.set([0, 0, 128, 0, 0, 64, 255, 255, 255, 0, 0, 0], 44)
    else [-1, 0.5, -1 / 8388608, NaN].forEach((v, i) => {
      if (bits === 32) raw.writeFloatLE(v, 44 + i * 4)
      else raw.writeDoubleLE(v, 44 + i * 8)
    })
    const audio = await decodeAudio(new File([raw], 'test.wav'), signal)
    expect([...audio.getChannelData(0)]).toEqual([-1, -1 / 8388608])
    expect([...audio.getChannelData(1)]).toEqual([0.5, 0])
  }
  expect(decode).not.toHaveBeenCalled()
})

it('rejects playlists, excessive compressed duration and channel counts without even opening a media element', async () => {
  const decode = decoder(), open = vi.fn()
  vi.stubGlobal('Audio', open)
  const playlist = new File([`#EXTM3U\nhttps://example.invalid/${marker}`], 'list.m3u8', { type: 'audio/x-mpegurl' })
  await expect(decodeAudio(playlist, signal)).rejects.toThrow('PCM WAV')
  await expect(decodeAudio(flac(1800), signal)).rejects.toThrow('2 minutes')
  await expect(decodeAudio(flac(1, 6), signal)).rejects.toThrow('mono or stereo')
  const adts = Buffer.from([0xff, 0xf1, 0x4c, 0x80, 1, 0x1f, 0xfc, 0])
  const aac = new File([Buffer.concat(Array<Buffer>(5626).fill(adts))], 'long.aac')
  await expect(decodeAudio(aac, signal)).rejects.toThrow('2 minutes')
  expect(open).not.toHaveBeenCalled()
  expect(decode).not.toHaveBeenCalled()
})

const inspect = (bytes: Buffer) => compressedInfo(new DataView(bytes.buffer, bytes.byteOffset, bytes.length))

it('counts variable-bitrate MP3 frames past ID3 and accounts for Opus pre-skip and the last granule', () => {
  const frame = (size: number, index: number) => {
    const bytes = Buffer.alloc(size)
    bytes.set([0xff, 0xfb, index, 0xc0])
    return bytes
  }
  const mp3 = Buffer.concat([Buffer.from('ID3\x04\0\0\0\0\0\0'), frame(417, 0x90), frame(522, 0xa0)])
  expect(inspect(mp3)).toEqual({ type: 'audio/mpeg', channels: 1, seconds: 2304 / 44100 })
  const ogg = Buffer.alloc(47)
  ogg.write('OggS')
  ogg[5] = 6
  ogg.writeBigInt64LE(48312n, 6)
  ogg[26] = 1
  ogg[27] = 19
  ogg.write('OpusHead', 28)
  ogg[37] = 2
  ogg.writeUInt16LE(312, 38)
  expect(inspect(ogg)).toEqual({ type: 'audio/ogg', channels: 2, seconds: 1 })
})

it('reads a self-contained M4A audio track and rejects external data references', () => {
  const box = (key: string, ...children: Buffer[]) => {
    const bytes = Buffer.concat([Buffer.alloc(8), ...children])
    bytes.writeUInt32BE(bytes.length)
    bytes.write(key, 4)
    return bytes
  }
  const one = Buffer.alloc(8)
  one.writeUInt32BE(1, 4)
  const timing = Buffer.alloc(24)
  timing.writeUInt32BE(44100, 12)
  timing.writeUInt32BE(88200, 16)
  const format = Buffer.alloc(28)
  format.writeUInt16BE(2, 16)
  const track = box('stbl', box('stsd', one, box('mp4a', format)))
  const m4a = (self: number) => {
    const ref = box('dinf', box('dref', one, box('url ', Buffer.from([0, 0, 0, self]))))
    const media = box('mdia', box('mdhd', timing), box('hdlr', Buffer.alloc(8), Buffer.from('soun')), box('minf', ref, track))
    return Buffer.concat([box('ftyp'), box('moov', box('trak', media)), box('mdat', Buffer.alloc(1))])
  }
  expect(inspect(m4a(1))).toEqual({ type: 'audio/mp4', channels: 2, seconds: 2 })
  expect(inspect(m4a(0))).toBeUndefined()
})

function element(hex: string, ...children: Buffer[]) {
  const bytes = Buffer.concat(children)
  const size = bytes.length < 127 ? [0x80 + bytes.length] : [0x40 + (bytes.length >> 8), bytes.length & 255]
  return Buffer.concat([Buffer.from(hex, 'hex'), Buffer.from(size), bytes])
}

it('reads audio-only WebM timing and channel elements without parsing media clusters', () => {
  const duration = Buffer.alloc(4)
  duration.writeFloatBE(3000)
  const info = element('1549a966', element('4489', duration))
  const stream = element('e1', element('9f', Buffer.from([2])))
  const tracks = element('1654ae6b', element('ae', element('83', Buffer.from([2])), stream))
  const webm = Buffer.concat([element('1a45dfa3'), element('18538067', info, tracks, element('1f43b675'))])
  expect(inspect(webm)).toEqual({ type: 'audio/webm', channels: 2, seconds: 3 })
})

it('admits generically labelled WebM recordings but rejects video tracks before native decode', async () => {
  const decode = decoder(), trim = utilities.find(tool => tool.id === 'trim-audio')!
  const duration = Buffer.alloc(4)
  duration.writeFloatBE(20)
  const clip = (tracks: Buffer[], packets: Buffer[]) => Buffer.concat([
    element('1a45dfa3', element('4282', Buffer.from('webm'))),
    element('18538067', element('1549a966', element('4489', duration)), element('1654ae6b', ...tracks),
      element('1f43b675', element('e7', Buffer.from([0])), ...packets)),
  ])
  const audio = element('ae', element('d7', Buffer.from([1])), element('73c5', Buffer.from([1])),
    element('83', Buffer.from([2])), element('86', Buffer.from('A_OPUS')),
    element('63a2', Buffer.from('OpusHead\x01\x01\x00\x00\x80\xbb\x00\x00\x00\x00\x00', 'latin1')),
    element('e1', element('9f', Buffer.from([1]))))
  const silence = element('a3', Buffer.from([0x81, 0, 0, 0x80, 0xf8, 0xff, 0xfe]))
  const recording = clip([audio], [silence])
  for (const [name, type] of [['clip.webm', 'video/webm'], ['clip.WEBM', ''], ['clip.webm', 'audio/webm'], ['clip.weba', '']] as const) {
    const file = new File([recording], name, { type })
    expect(accepts(trim, [file])).toBe(true)
    await decodeAudio(file, signal)
  }
  expect(decode).toHaveBeenCalledTimes(4)

  // A lossy WebP contains a VP8 keyframe. Put that frame in a WebM video
  // track, both alone and alongside the otherwise accepted Opus recording.
  const canvas = createCanvas(16, 16)
  canvas.getContext('2d').fillRect(0, 0, 16, 16)
  const webp = canvas.toBuffer('image/webp', 80), at = webp.indexOf('VP8 ')
  expect(at).toBeGreaterThanOrEqual(12)
  const video = element('ae', element('d7', Buffer.from([2])), element('73c5', Buffer.from([2])),
    element('83', Buffer.from([1])), element('86', Buffer.from('V_VP8')),
    element('e0', element('b0', Buffer.from([16])), element('ba', Buffer.from([16]))))
  const frame = element('a3', Buffer.from([0x82, 0, 0, 0x80]), webp.subarray(at + 8, at + 8 + webp.readUInt32LE(at + 4)))
  for (const bytes of [clip([video], [frame]), clip([audio, video], [silence, frame])]) {
    const file = new File([bytes], 'clip.webm', { type: 'video/webm' })
    await expect(decodeAudio(file, signal)).rejects.toThrow('PCM WAV')
  }
  expect(decode).toHaveBeenCalledTimes(4)
})
