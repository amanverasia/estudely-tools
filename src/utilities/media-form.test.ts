// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest'
import setup from './media'
import { pcmFile } from './media-fixture'
import type { Run } from './types'

afterEach(() => vi.unstubAllGlobals())

const rate = 48000
const audio = (seconds: number) => ({
  sampleRate: rate, length: seconds * rate, numberOfChannels: 1,
  getChannelData: () => new Float32Array(seconds * rate),
})
function editor() {
  const controller = new AbortController(), options = document.createElement('div')
  const changed = vi.fn()
  const op = setup({ id: 'trim-audio', options, text: document.createElement('textarea'), signal: controller.signal, changed })
  const button = (text: string) => [...options.querySelectorAll('button')].find(b => b.textContent === text)!
  const file = pcmFile()
  const job: Run = { files: [file], text: '', signal: new AbortController().signal,
    ops: {} as Run['ops'], note: vi.fn(), detail: vi.fn(), progress: vi.fn() }
  op.selection!([file])
  return { options, button, controller, changed, op, job }
}
function edit(input: HTMLInputElement, value: number) {
  input.value = String(value)
  input.dispatchEvent(new Event('input', { bubbles: true }))
}

it('schedules only the cut, restarts from a seek, stops when editing and releases the device on replacement and clear', async () => {
  const makeNode = () => ({
    buffer: null, onended: null as (() => void) | null,
    start: vi.fn(), stop: vi.fn(), connect: vi.fn(), disconnect: vi.fn(),
  })
  const nodes: ReturnType<typeof makeNode>[] = []
  const close = vi.fn(async () => {})
  vi.stubGlobal('OfflineAudioContext', class {
    async decodeAudioData() { return audio(2) }
  })
  vi.stubGlobal('AudioContext', class {
    currentTime = 7
    state = 'running'
    close = close
    createBufferSource() { const node = makeNode(); nodes.push(node); return node }
  })
  vi.stubGlobal('requestAnimationFrame', vi.fn(() => 5))
  vi.stubGlobal('cancelAnimationFrame', vi.fn())
  const { options, op, button, controller, job } = editor()
  await vi.waitFor(() => expect(op.validate!()).toBeUndefined())
  const fields = options.querySelectorAll<HTMLInputElement>('input[type=number]')
  const seek = options.querySelector<HTMLInputElement>('input[type=range]')!
  edit(fields[0]!, 0.25)
  edit(fields[1]!, 1.25)
  expect(nodes).toHaveLength(0)
  button('Play selection').click()
  expect(nodes[0]!.start).toHaveBeenCalledWith(7, 0.25, 1)
  const changed = vi.fn()
  options.addEventListener('input', changed)
  edit(seek, 0.875)
  expect(changed).not.toHaveBeenCalled()
  expect(nodes[0]!.stop).toHaveBeenCalled()
  expect(nodes[1]!.start).toHaveBeenCalledWith(7, 0.875, 0.375)
  nodes[1]!.onended!()
  expect(seek.valueAsNumber).toBe(1.25)
  button('Play selection').click()
  expect(nodes[2]!.start).toHaveBeenCalledWith(7, 0.25, 1)
  edit(fields[1]!, 0.1)
  expect(nodes[2]!.disconnect).toHaveBeenCalled()
  expect(op.validate!()).toContain('start before the end')
  expect(button('Play selection').disabled).toBe(true)
  await expect(op.run(job)).rejects.toThrow('start before the end')
  button('Reset range').click()
  edit(seek, 1.5)
  button('Set start here').click()
  button('Play selection').click()
  const [out] = await op.run(job)
  expect((out!.bytes as Blob).size).toBe(44 + rate)
  expect(nodes[3]!.stop).toHaveBeenCalled()
  button('Play selection').click()
  op.selection!([pcmFile(8, 1, 'other.wav')])
  expect(nodes[4]!.stop).toHaveBeenCalled()
  expect(close).toHaveBeenCalledOnce()
  expect(options.querySelector('input')).toBeNull()
  await vi.waitFor(() => expect(op.validate!()).toBeUndefined())
  button('Play selection').click()
  controller.abort()
  expect(nodes[5]!.stop).toHaveBeenCalled()
  expect(close).toHaveBeenCalledTimes(2)
  expect(options.querySelector('input')).toBeNull()
})

it('cancels a slow decode, retries without a stale preview and clears the selection on a bad replacement', async () => {
  let release!: (buffer: ReturnType<typeof audio>) => void
  const decode = vi.fn().mockImplementationOnce(() => new Promise(resolve => { release = resolve }))
    .mockResolvedValueOnce(audio(3)).mockRejectedValueOnce(new Error('ESDY-LEAK-7f3a9c'))
  vi.stubGlobal('OfflineAudioContext', class { decodeAudioData = decode })
  const { options, op, button, controller } = editor()
  await vi.waitFor(() => expect(decode).toHaveBeenCalledOnce())
  button('Cancel decoding').click()
  expect(op.validate!()).toContain('cancelled')
  button('Decode again').click()
  release(audio(1))
  await vi.waitFor(() => expect(op.validate!()).toBeUndefined())
  expect(options.querySelectorAll<HTMLInputElement>('input[type=number]')[1]!.valueAsNumber).toBe(3)
  op.selection!([pcmFile(8, 1, 'bad.wav')])
  await vi.waitFor(() => expect(op.validate!()).toContain('could not decode'))
  expect(op.validate!()).not.toContain('ESDY-LEAK')
  expect(options.querySelector('input')).toBeNull()
  controller.abort()
})
