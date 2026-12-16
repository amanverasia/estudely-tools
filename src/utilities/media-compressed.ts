// Small timing/track readers for the picker formats. These do not decode any
// packets or give a media element a file to load.
export type AudioInfo = { channels?: number; seconds?: number }
type Container = AudioInfo & { type: string }

function at(data: DataView, offset: number, text: string) {
  if (offset + text.length > data.byteLength) return false
  for (let i = 0; i < text.length; i++) if (data.getUint8(offset + i) !== text.charCodeAt(i)) return false
  return true
}

const aacRates = [96000, 88200, 64000, 48000, 44100, 32000, 24000, 22050, 16000, 12000, 11025, 8000, 7350]
const mp3Rates = [44100, 48000, 32000]
const mpeg1 = [0, 32, 40, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320]
const mpeg2 = [0, 8, 16, 24, 32, 40, 48, 56, 64, 80, 96, 112, 128, 144, 160]

// Count actual Layer III / ADTS frames, including variable-bitrate MP3.
// A two-minute 96 kHz AAC clip has 11,250 frames.
function frames(data: DataView, offset: number): Container | undefined {
  let rate = 0, samples = 0, channels = 0
  const aac = (data.getUint8(offset + 1) & 0xf6) === 0xf0
  for (let n = 0; offset < data.byteLength; n++) {
    if (data.byteLength - offset === 128 && at(data, offset, 'TAG')) break
    if (n >= 16384 || offset + 4 > data.byteLength || data.getUint8(offset) !== 0xff) return
    const b = data.getUint8(offset + 1), c = data.getUint8(offset + 2), d = data.getUint8(offset + 3)
    let frequency: number | undefined, length: number
    if (aac) {
      if ((b & 0xf6) !== 0xf0 || offset + 7 > data.byteLength) return
      frequency = aacRates[c >> 2 & 15]
      const layout = (c & 1) * 4 + (d >> 6)
      if (!layout) return // a separate program configuration would be needed
      channels = Math.max(channels, layout)
      length = (d & 3) * 2048 + data.getUint8(offset + 4) * 8 + (data.getUint8(offset + 5) >> 5)
      samples += 1024 * (1 + (data.getUint8(offset + 6) & 3))
    } else {
      const version = b >> 3 & 3
      if ((b & 0xe6) !== 0xe2 || version === 1) return
      const kbps = (version === 3 ? mpeg1 : mpeg2)[c >> 4]
      const base = mp3Rates[c >> 2 & 3]
      if (!base || !kbps) return
      frequency = base / (version === 3 ? 1 : version === 2 ? 2 : 4)
      channels = Math.max(channels, d >> 6 === 3 ? 1 : 2)
      length = Math.floor((version === 3 ? 144000 : 72000) * kbps / frequency) + (c >> 1 & 1)
      samples += version === 3 ? 1152 : 576
    }
    if (!frequency || (rate && rate !== frequency) || length < 7 || offset + length > data.byteLength) return
    rate = frequency
    offset += length
  }
  return { type: aac ? 'audio/aac' : 'audio/mpeg', channels, seconds: samples / rate }
}

function ogg(data: DataView): Container | undefined {
  const first = 27 + data.getUint8(26)
  const opus = at(data, first, 'OpusHead')
  if (!opus && !at(data, first, '\x01vorbis')) return
  const channels = data.getUint8(first + (opus ? 9 : 11))
  const rate = opus ? 48000 : data.getUint32(first + 12, true)
  const skip = opus ? data.getUint16(first + 10, true) : 0
  const serial = data.getUint32(14, true)
  let offset = 0, segments = 0
  for (let n = 0; n < 16384 && offset + 27 <= data.byteLength; n++) {
    if (!at(data, offset, 'OggS') || data.getUint32(offset + 14, true) !== serial) return
    const count = data.getUint8(offset + 26)
    segments += count
    if (segments > 65536) return
    let end = offset + 27 + count
    for (let i = 0; i < count; i++) end += data.getUint8(offset + 27 + i)
    if (data.getUint8(offset + 5) & 4) {
      if (end !== data.byteLength || !rate) return // no chained streams
      const samples = Number(data.getBigInt64(offset + 6, true)) - skip
      return { type: 'audio/ogg', channels, seconds: samples / rate }
    }
    offset = end
  }
}

interface Box { start: number; end: number }

// Walk a fixed set of box paths. Restrict MP4 to a single, self-contained
// audio track; never ask a browser to inspect external media references.
function mp4(data: DataView): Container | undefined {
  let budget = 512
  function box(parent: Box | undefined, name: string) {
    if (!parent) return
    let found: Box | undefined
    for (let p = parent.start; p < parent.end;) {
      if (--budget < 0 || p + 8 > parent.end) return
      const size = data.getUint32(p)
      const start = p + (size === 1 ? 16 : 8)
      const end = size === 0 ? parent.end : p + (size === 1 ? Number(data.getBigUint64(p + 8)) : size)
      if (end < start || end > parent.end) return
      if (at(data, p + 4, name)) {
        if (found) return
        found = { start, end }
      }
      p = end
    }
    return found
  }
  const root = { start: 0, end: data.byteLength }
  const media = box(box(box(root, 'moov'), 'trak'), 'mdia')
  const timing = box(media, 'mdhd'), handler = box(media, 'hdlr'), info = box(media, 'minf')
  if (!timing || !handler || !at(data, handler.start + 8, 'soun') || !box(root, 'mdat')) return
  const ref = box(box(info, 'dinf'), 'dref')
  if (!ref || ref.start + 20 > ref.end || data.getUint32(ref.start + 4) !== 1 ||
    !at(data, ref.start + 12, 'url ') || !(data.getUint8(ref.start + 19) & 1)) return
  const desc = box(box(info, 'stbl'), 'stsd')
  if (!desc || desc.start + 36 > desc.end || data.getUint32(desc.start + 4) !== 1) return
  const channels = data.getUint16(desc.start + 32)
  const wide = data.getUint8(timing.start) === 1
  const scaleAt = timing.start + (wide ? 20 : 12)
  if (scaleAt + (wide ? 12 : 8) > timing.end) return
  const rate = data.getUint32(scaleAt)
  const samples = wide ? Number(data.getBigUint64(scaleAt + 4)) : data.getUint32(scaleAt + 4)
  if (rate) return { type: 'audio/mp4', seconds: samples / rate, channels }
}

// EBML elements use variable-length IDs and sizes. Skip clusters entirely.
function webm(data: DataView): Container | undefined {
  let budget = 512
  function element(parent: Box | undefined, id: number) {
    if (!parent) return
    let found: Box | undefined
    for (let p = parent.start; p < parent.end;) {
      if (--budget < 0) return
      const idBytes = Math.clz32(data.getUint8(p)) - 23
      if (idBytes > 4 || p + idBytes >= parent.end) return
      let tag = 0
      for (let i = 0; i < idBytes; i++) tag = tag * 256 + data.getUint8(p++)
      const width = Math.clz32(data.getUint8(p)) - 23
      if (width > 8 || p + width > parent.end) return
      let length = data.getUint8(p++) & (255 >> width)
      for (let i = 1; i < width; i++) length = length * 256 + data.getUint8(p++)
      const end = length === 2 ** (width * 7) - 1 ? parent.end : p + length
      if (end > parent.end) return
      if (tag === id) {
        if (found) return
        found = { start: p, end }
      }
      p = end
    }
    return found
  }
  function integer(box: Box | undefined) {
    if (!box || box.end - box.start > 6) return
    let value = 0
    for (let i = box.start; i < box.end; i++) value = value * 256 + data.getUint8(i)
    return value
  }
  const segment = element({ start: 0, end: data.byteLength }, 0x18538067)
  const track = element(element(segment, 0x1654ae6b), 0xae)
  if (integer(element(track, 0x83)) !== 2) return
  const stream = element(track, 0xe1)
  const info = element(segment, 0x1549a966)
  if (!stream || !info) return
  const scale = integer(element(info, 0x2ad7b1)) ?? 1_000_000
  const duration = element(info, 0x4489)
  let seconds: number | undefined
  if (duration) {
    const size = duration.end - duration.start
    if (size !== 4 && size !== 8) return
    seconds = (size === 4 ? data.getFloat32(duration.start) : data.getFloat64(duration.start)) * scale / 1e9
  }
  return { type: 'audio/webm', channels: integer(element(stream, 0x9f)) ?? 1, seconds }
}

export function compressedInfo(data: DataView): Container | undefined {
  if (at(data, 0, 'OggS')) return ogg(data)
  if (at(data, 4, 'ftyp')) return mp4(data)
  if (at(data, 0, '\x1a\x45\xdf\xa3')) return webm(data)
  let offset = 0
  if (at(data, 0, 'ID3')) {
    let size = 0
    for (let i = 6; i < 10; i++) {
      const b = data.getUint8(i)
      if (b > 127) return
      size = size * 128 + b
    }
    offset = 10 + size + (data.getUint8(5) & 16 ? 10 : 0)
  }
  if (at(data, offset, 'fLaC')) {
    if ((data.getUint32(offset + 4) & 0x7fffffff) !== 34) return // STREAMINFO
    const clock = data.getUint32(offset + 18)
    const rate = clock >>> 12
    const samples = (clock & 15) * 2 ** 32 + data.getUint32(offset + 22)
    if (rate) return { type: 'audio/flac', channels: (clock >> 9 & 7) + 1, seconds: samples / rate }
  }
  if (offset + 4 <= data.byteLength && data.getUint8(offset) === 0xff) return frames(data, offset)
}
