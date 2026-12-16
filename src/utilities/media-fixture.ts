// Synthetic 8-bit PCM, independent of the 16-bit exporter. Odd-sized and
// large JUNK chunks exercise padding and seeking without allocating samples.
export function pcmFile(frames = 8, channels = 1, name = 'input.wav', junk = 0) {
  const padding = junk ? 8 + junk + (junk & 1) : 0
  const payload = frames * channels
  const wav = Buffer.alloc(44 + padding + payload + (payload & 1))
  wav.write('RIFF')
  wav.writeUInt32LE(wav.length - 8, 4)
  wav.write('WAVE', 8)
  if (junk) {
    wav.write('JUNK', 12)
    wav.writeUInt32LE(junk, 16)
  }
  wav.write('fmt ', 12 + padding)
  wav.writeUInt32LE(16, 16 + padding)
  wav.writeUInt16LE(1, 20 + padding)
  wav.writeUInt16LE(channels, 22 + padding)
  wav.writeUInt32LE(8000, 24 + padding)
  wav.writeUInt32LE(8000 * channels, 28 + padding)
  wav.writeUInt16LE(channels, 32 + padding)
  wav.writeUInt16LE(8, 34 + padding)
  wav.write('data', 36 + padding)
  wav.writeUInt32LE(payload, 40 + padding)
  return new File([wav], name)
}
