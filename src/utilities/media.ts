import { h } from '../dom'
import { formatBytes } from '../lib/bytes'
import { ValidationError } from '../lib/errors'
import { numberField } from '../ui/fields'
import { audioRange, decodeAudio, type Selection, writeWav } from './media-audio'
import type { Setup } from './types'
import './media.css'

const button = (text: string) => h('button', { type: 'button' }, text)

function preview(audio: AudioBuffer, changed: () => void) {
  const rate = audio.sampleRate
  const seconds = (frame: number) => Number((frame / rate).toFixed(6))
  const duration = seconds(audio.length)
  const start = numberField('Start (seconds)', { value: 0, min: 0, max: duration })
  const end = numberField('End (seconds)', { value: duration, min: 0, max: duration })
  const seek = h('input', { type: 'range', step: 'any', 'aria-label': 'Seek within selection' })
  const clock = h('span', { class: 'num' })
  const play = button('Play selection'), reset = button('Reset range')
  const markStart = button('Set start here'), markEnd = button('Set end here')
  const summary = h('p', { 'aria-live': 'polite' })
  const playbackError = h('p', { role: 'alert' })
  let range: Selection | undefined, problem: string | undefined, cursor = 0
  let context: AudioContext | undefined, source: AudioBufferSourceNode | undefined
  let animation = 0

  function position(frame: number) {
    cursor = frame
    seek.value = String(frame / rate)
    seek.setAttribute('aria-valuetext', `${seconds(frame)} seconds`)
    clock.textContent = `${seconds(frame)} s / ${duration} s`
    markStart.disabled = markEnd.disabled = !range || frame <= range.start || frame >= range.end
  }
  function stop() {
    if (!source) return
    cancelAnimationFrame(animation)
    source.onended = null
    try { source.stop() } catch { /* It never started or already ended. */ }
    source.disconnect()
    source = undefined
    play.textContent = 'Play selection'
  }
  function failed() {
    stop()
    playbackError.textContent = 'Playback is unavailable. You can still save the selection as a WAV.'
  }
  function listen() {
    if (!range) return
    const { start, end } = range
    if (cursor >= end || cursor < start) position(start)
    const offset = cursor
    try {
      // Open the device only in response to Play. Audio is scheduled to end
      // at the cut by the audio clock, even in a backgrounded tab.
      context ??= new AudioContext()
      const ctx = context
      const node = ctx.createBufferSource()
      source = node
      node.buffer = audio
      node.connect(ctx.destination)
      node.onended = () => {
        if (source === node) { stop(); position(end) }
      }
      const now = ctx.currentTime
      node.start(now, offset / rate, (end - offset) / rate)
      if (ctx.state !== 'running') void ctx.resume().catch(() => { if (source === node) failed() })
      play.textContent = 'Pause'
      playbackError.textContent = ''
      const tick = () => {
        if (source !== node) return
        position(Math.min(end, offset + Math.round((ctx.currentTime - now) * rate)))
        animation = requestAnimationFrame(tick)
      }
      animation = requestAnimationFrame(tick)
    } catch { failed() }
  }
  play.addEventListener('click', () => source ? stop() : listen())
  seek.addEventListener('input', event => {
    // Playing and seeking do not change a completed export.
    event.stopPropagation()
    if (!range) return
    const playing = !!source
    stop()
    position(Math.min(range.end, Math.max(range.start, Math.round(seek.valueAsNumber * rate))))
    if (playing && cursor < range.end) listen()
  })

  const selection = () => audioRange(audio, start.input.valueAsNumber, end.input.valueAsNumber)
  function update() {
    stop()
    try {
      range = selection()
      problem = undefined
      seek.min = String(range.start / rate)
      seek.max = String(range.end / rate)
      const frames = range.end - range.start
      const size = 44 + frames * audio.numberOfChannels * 2
      summary.textContent = `Selection: ${seconds(frames)} s · ${frames.toLocaleString()} frames · ${formatBytes(size)} WAV`
      position(range.start)
    } catch (error) {
      range = undefined
      problem = error instanceof ValidationError ? error.message : 'Check the selection.'
      summary.textContent = ''
      clock.textContent = ''
      markStart.disabled = markEnd.disabled = true
    }
    play.disabled = seek.disabled = !range
  }
  for (const { input } of [start, end]) {
    input.required = true
    input.step = 'any'
    input.addEventListener('input', update)
  }
  markStart.addEventListener('click', () => { start.input.value = String(seconds(cursor)); update(); changed() })
  markEnd.addEventListener('click', () => { end.input.value = String(seconds(cursor)); update(); changed() })
  reset.addEventListener('click', () => {
    start.input.value = '0'
    end.input.value = String(duration)
    update()
    changed()
  })
  update()
  return {
    el: h('div', { class: 'media-preview' },
      h('div', { class: 'field-row' }, start.el, end.el), summary,
      h('div', { class: 'media-timeline' }, play, seek, clock),
      h('div', { class: 'field-row' }, markStart, markEnd, reset), playbackError,
      h('p', { class: 'hint' }, 'Enter seconds or seek and mark a boundary. Run saves the full selection, rounded to the nearest sample.')),
    stop, selection, audio, validate: () => problem,
    dispose() {
      stop()
      if (context) void context.close().catch(() => {})
      context = undefined
    },
  }
}

const setup: Setup = ({ options, signal, changed }) => {
  const status = h('div', { class: 'media-loading', 'aria-live': 'polite' })
  const cancel = button('Cancel decoding'), retry = button('Decode again')
  const editor = h('div')
  options.append(h('p', {}, 'Choose a mono or stereo clip of 16 MiB or less, no longer than 2 minutes.'),
    h('p', { class: 'hint' }, 'Try PCM WAV, MP3, AAC/M4A, FLAC, Ogg or audio WebM. The clip needs readable timing and a browser decoder. Output: 48 kHz, 16-bit PCM WAV without original tags.'),
    status, editor)
  let selected: File | undefined, loading: AbortController | undefined
  let clip: ReturnType<typeof preview> | undefined
  let problem = 'Select an audio file.'
  function clear() {
    loading?.abort()
    loading = undefined
    selected = undefined
    clip?.dispose()
    clip = undefined
    editor.replaceChildren()
    status.replaceChildren()
    problem = 'Select an audio file.'
  }
  async function load() {
    if (!selected || loading || signal.aborted) return
    const controller = new AbortController()
    loading = controller
    problem = 'Checking and decoding audio…'
    status.replaceChildren(cancel)
    try {
      const audio = await decodeAudio(selected, controller.signal)
      if (controller.signal.aborted) return
      clip = preview(audio, changed)
      editor.replaceChildren(clip.el)
      status.textContent = `${audio.numberOfChannels === 1 ? 'Mono' : 'Stereo'} · ${Number((audio.length / audio.sampleRate).toFixed(6))} s · 48 kHz`
    } catch (error) {
      if (controller.signal.aborted) return
      status.replaceChildren()
      problem = error instanceof ValidationError ? error.message : 'Could not open the audio clip.'
    } finally {
      if (loading === controller) {
        loading = undefined
        changed()
      }
    }
  }
  cancel.addEventListener('click', () => {
    loading?.abort()
    loading = undefined
    status.replaceChildren(retry)
    problem = 'Decoding cancelled.'
    changed()
    retry.focus()
  })
  retry.addEventListener('click', () => { void load(); changed(); cancel.focus() })
  signal.addEventListener('abort', clear, { once: true })
  return {
    selection(files) {
      clear()
      selected = files[0]
      if (selected) void load()
    },
    validate: () => clip ? clip.validate() : problem,
    async run(ctx) {
      if (!clip) throw new ValidationError(problem)
      if (ctx.files[0] !== selected) throw new ValidationError('Select the audio file again.')
      clip.stop()
      const range = clip.selection()
      const wav = await writeWav(clip.audio, range, ctx)
      return [{ name: 'trimmed.wav', type: wav.type, bytes: wav }]
    },
  }
}

export default setup
