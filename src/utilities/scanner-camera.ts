import { h } from '../dom'
import { ValidationError } from '../lib/errors'
import type { Code } from './barcode'
import { encode } from './pixels'
import type { Editor } from './types'
import './scanner.css'

type Scan = (frame: ImageData, signal: AbortSignal) => Promise<Code | undefined>
const STOPPED = 'Camera stopped.'
const NO_CAMERA = 'No camera available. Select an image instead.'

function cameraError(error: unknown) {
  if (error instanceof ValidationError) return error.message
  if (error instanceof DOMException) {
    if (error.name === 'NotAllowedError' || error.name === 'SecurityError') {
      return 'Camera access was denied. Allow access in your browser or select an image instead.'
    }
    if (error.name === 'NotFoundError' || error.name === 'OverconstrainedError') return NO_CAMERA
  }
  return 'Camera unavailable. Close other apps using the camera or select an image instead.'
}

export function scannerCamera(editor: Editor, scan: Scan, capture: (file: File, code: Code) => void) {
  const toggle = h('button', { type: 'button' }, 'Start camera')
  const status = h('p', { role: 'status', 'aria-live': 'polite' })
  const video = h('video', { hidden: true, muted: true, playsinline: true, disablepictureinpicture: true,
    disableremoteplayback: true, 'aria-label': 'Live camera preview' })
  video.muted = true
  const available = editor.acceptFiles && typeof navigator.mediaDevices?.getUserMedia === 'function'
  toggle.disabled = !available
  const hint = available
    ? 'Video only. A match replaces the selected image with one frame in this tab. The camera stops on a match or after 20 seconds.'
    : NO_CAMERA
  editor.options.append(h('div', { class: 'scanner-camera' }, toggle, h('p', { class: 'blurb' }, hint), status, video))

  let session: AbortController | undefined
  function stop(message = '') {
    session?.abort()
    session = undefined
    toggle.textContent = 'Start camera'
    status.textContent = message
  }
  editor.signal.addEventListener('abort', () => stop(), { once: true })
  toggle.addEventListener('click', () => {
    if (session) stop(STOPPED)
    else if (!document.hidden && !editor.signal.aborted) void start()
  })

  async function start() {
    session = new AbortController()
    const { signal } = session
    toggle.textContent = 'Stop camera'
    status.textContent = 'Waiting for camera access…'
    document.addEventListener('visibilitychange', () => { if (document.hidden) stop(STOPPED) }, { signal })
    window.addEventListener('pagehide', () => stop(STOPPED), { signal })
    document.addEventListener('keydown', e => {
      if (e.key !== 'Escape' || e.defaultPrevented || document.querySelector('dialog[open]')) return
      e.preventDefault()
      stop(STOPPED)
      toggle.focus()
    }, { signal })
    const fail = (error: unknown) => { if (!signal.aborted) stop(cameraError(error)) }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: 'environment' } }, audio: false })
      const stopTracks = () => { for (const track of stream.getTracks()) track.stop() }
      // A cancelled browser prompt can still resolve, even during a newer scan.
      if (signal.aborted) { stopTracks(); return }
      signal.addEventListener('abort', stopTracks, { once: true })
      if (document.hidden) { stop(STOPPED); return }
      const tracks = stream.getTracks()
      if (!tracks.length || tracks.some(track => track.readyState === 'ended')) { stop(NO_CAMERA); return }
      for (const track of tracks) track.addEventListener('ended', () => stop('Camera disconnected. Select an image or try again.'), { signal })

      const canvas = document.createElement('canvas')
      let next: number | undefined
      const timeout = window.setTimeout(() => stop('No code found. Camera stopped. Try better light or select a closer image.'), 20_000)
      signal.addEventListener('abort', () => {
        window.clearTimeout(timeout)
        window.clearTimeout(next)
        video.srcObject = null
        video.hidden = true
        canvas.width = canvas.height = 0
      }, { once: true })
      video.addEventListener('error', fail, { signal })
      video.srcObject = stream
      video.hidden = false
      toggle.scrollIntoView?.({ block: 'start' })
      await video.play()
      if (signal.aborted) return
      status.textContent = 'Scanning… Keep the whole code in view, with bars upright or horizontal. Press Escape to stop.'
      const g = canvas.getContext('2d', { alpha: false, willReadFrequently: true })
      if (!g) { stop('Camera preview unavailable. Select an image instead.'); return }
      // Sample a bounded frame only after the previous detection settles.
      const sample = async () => {
        if (signal.aborted) return
        if (video.videoWidth && video.videoHeight) {
          const scale = Math.min(1, 960 / Math.max(video.videoWidth, video.videoHeight))
          const w = Math.round(video.videoWidth * scale), h = Math.round(video.videoHeight * scale)
          if (canvas.width !== w || canvas.height !== h) { canvas.width = w; canvas.height = h }
          g.drawImage(video, 0, 0, w, h)
          const code = await scan(g.getImageData(0, 0, w, h), signal)
          if (signal.aborted) return
          if (code) {
            // Release hardware immediately, before even encoding the selected still.
            signal.removeEventListener('abort', stopTracks)
            stopTracks()
            const png = await encode(canvas, 'png')
            if (signal.aborted) return
            stop()
            capture(new File([png], 'camera.png', { type: 'image/png' }), code)
            toggle.form?.requestSubmit()
            return
          }
        }
        next = window.setTimeout(() => void sample().catch(fail), 300)
      }
      await sample()
    } catch (error) { fail(error) }
  }
  return stop
}
