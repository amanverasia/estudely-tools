// @vitest-environment jsdom
import { Canvas, loadImage } from '@napi-rs/canvas'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { ValidationError } from '../lib/errors'
import type { OutSpec } from '../tools/types'
import setup from './qr'
import { contactPayload, upiPayload, wifiPayload } from './qr-code'
import type { Editor, Run } from './types'

// Supply native pixels and PNG coding for jsdom. Both QR libraries run for real.
beforeEach(() => {
  const create = document.createElement.bind(document)
  vi.spyOn(document, 'createElement').mockImplementation((name: string) =>
    name === 'canvas' ? new Canvas(1, 1) as unknown as HTMLCanvasElement : create(name))
  vi.stubGlobal('createImageBitmap', async (file: Blob) =>
    Object.assign(await loadImage(Buffer.from(await file.arrayBuffer())), { close() {} }))
})

afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

function tool(id: Editor['id']) {
  const options = document.createElement('div')
  const controller = new AbortController()
  const editor = { id, options, text: document.createElement('textarea'), signal: controller.signal, changed: vi.fn() }
  const op = setup(editor)
  const ctx: Run = { files: [], text: '', signal: controller.signal, ops: {} as Run['ops'],
    progress: vi.fn(), note: vi.fn(), detail: vi.fn() }
  return { options, controller, ctx, run: () => op.run(ctx) }
}

async function scan(image: OutSpec) {
  const reader = tool('read-qr')
  reader.ctx.files = [new File([image.bytes as Blob], image.name, { type: image.type })]
  const scanned = await reader.run()
  expect(scanned).toMatchObject([{ type: 'text/plain' }])
  return (scanned[0]!.bytes as Blob).text()
}

it('round-trips UTF-8 through a PNG and reads URL-like data strictly as text', async () => {
  const fetch = vi.fn()
  vi.stubGlobal('fetch', fetch)
  const maker = tool('make-qr')
  maker.ctx.text = 'https://example.invalid/?q=નમસ્તે+हिन्दी+🌱\n<img src=x>'
  const out = await maker.run()
  expect(out).toMatchObject([{ type: 'image/png' }])
  expect(await scan(out[0]!)).toBe(maker.ctx.text)
  expect(fetch).not.toHaveBeenCalled()
})

it('escapes network delimiters, clears the password on success and only writes an image', async () => {
  const wifi = tool('wifi-qr')
  const name = wifi.options.querySelector<HTMLInputElement>('input[type=text]')!
  const password = wifi.options.querySelector<HTMLInputElement>('input[type=password]')!
  name.value = 'Guest;A,B'
  password.value = 'ESDY-LEAK-7f3a9c:"\\'
  const out = await wifi.run()
  expect(password.value).toBe('')
  expect(out).toMatchObject([{ type: 'image/png' }])
  expect(out[0]!.name).not.toContain('ESDY-LEAK')
  expect(wifi.ctx.detail).not.toHaveBeenCalled()
  expect(await scan(out[0]!)).toBe('WIFI:T:WPA;S:Guest\\;A\\,B;P:ESDY-LEAK-7f3a9c\\:\\"\\\\;;')
  expect(wifiPayload('Garden', 'nopass', 'ignored', true)).toBe('WIFI:T:nopass;S:Garden;H:true;;')
})

it('forms a vCard with escaped delimiters and encodes UPI fields as data', () => {
  const card = contactPayload('A; B, C', '+91 12345 67890', 'abc@example.invalid')
  expect(card).toContain('FN:A\\; B\\, C\r\n')
  expect(card).toContain('TEL')
  expect(card).toContain('EMAIL:abc@example.invalid\r\nEND:VCARD')
  expect(() => contactPayload('A\r\nTEL:123', '', '')).toThrow(ValidationError)
  expect(upiPayload('One & Two', 'shop@bank', '12.05')).toBe('upi://pay?pa=shop%40bank&pn=One%20%26%20Two&am=12.05&cu=INR')
  expect(upiPayload('Store', 'shop@bank', '')).not.toContain('am=')
  for (const amount of ['-1', '0.00', '5.001', '1e3', '10&am=1']) {
    expect(() => upiPayload('Store', 'shop@bank', amount)).toThrow(ValidationError)
  }
  expect(() => upiPayload('Store', 'bad&id@bank', '')).toThrow(ValidationError)
})

it('extracts only the first column of a quoted CSV in order, with optional header skipping', async () => {
  const bulk = tool('bulk-qr')
  bulk.ctx.text = 'URL,other\n"A, B",one\n,blank\n"multi\nline",two'
  bulk.options.querySelector<HTMLInputElement>('input[type=checkbox]')!.checked = true
  const out = await bulk.run()
  expect(out.map(o => o.name)).toEqual(['qr-001.png', 'qr-002.png'])
  expect(await scan(out[0]!)).toBe('A, B')
  expect(await scan(out[1]!)).toBe('multi\nline')
})

it('refuses oversized UTF-8, fake images and empty batches without leaking input into errors', async () => {
  const maker = tool('make-qr')
  maker.ctx.text = `ESDY-LEAK-7f3a9c${'🌱'.repeat(600)}`
  const reader = tool('read-qr')
  reader.ctx.files = [new File(['<svg>ESDY-LEAK-7f3a9c</svg>'], 'fake.png', { type: 'image/png' })]
  const bulk = tool('bulk-qr')
  bulk.ctx.text = ',ESDY-LEAK-7f3a9c'
  for (const operation of [maker, reader, bulk]) {
    const promise = operation.run()
    await expect(promise).rejects.toBeInstanceOf(ValidationError)
    await expect(promise).rejects.not.toThrow('ESDY-LEAK')
  }
})

it('honours cancellation between QR codes', async () => {
  const bulk = tool('bulk-qr')
  bulk.ctx.text = 'first\nsecond'
  bulk.ctx.progress = (_message, done) => { if (done === 1) bulk.controller.abort() }
  await expect(bulk.run()).rejects.toThrow()
})
