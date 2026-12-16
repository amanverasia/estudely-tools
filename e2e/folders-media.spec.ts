import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { expect, type Locator, type Page, test } from '@playwright/test'
import { pcmFile } from '../src/utilities/media-fixture'
import { choose, cspViolations, downloadResults, expectInjectionBlocked, LEAK_MARKER, openTool,
  run, runAndDownload, runButton, status, tmpDir, watchNetwork } from './helpers'

async function privacy(page: Page) {
  const net = watchNetwork(page), csp = await cspViolations(page)
  const logs: string[] = []
  page.on('console', message => logs.push(message.text()))
  return async () => {
    const origin = new URL(page.url()).origin
    expect(net.requests.length).toBeGreaterThan(0)
    for (const request of net.requests) {
      expect(new URL(request.url).origin).toBe(origin)
      expect(['GET', 'HEAD']).toContain(request.method)
      expect(request.postData).toBeNull()
    }
    expect(JSON.stringify([logs, net.requests, net.pageUrls, page.url()])).not.toContain(LEAK_MARKER)
    await expectInjectionBlocked(net)
    expect(await csp.violations()).toEqual([])
    expect(csp.consoleProblems).toEqual([])
    expect(csp.pageErrors).toEqual([])
    expect(await page.evaluate(async () => [
      ...Object.keys(localStorage).filter(key => key !== 'theme'), ...Object.keys(sessionStorage),
      ...await caches.keys(), ...await navigator.serviceWorker.getRegistrations(),
      ...(typeof indexedDB.databases === 'function' ? await indexedDB.databases() : []),
    ])).toEqual([])
    await expect(page.locator('body')).not.toContainText(LEAK_MARKER)
    await expect(page.locator('a[download][href^="blob:"]')).toHaveCount(0)
    net.stop()
  }
}

async function folder(picker: Locator, name: string, files: Record<string, string>, chromium: boolean) {
  // Drive the directory picker with real synthetic directories on Chromium.
  // Other engines get the same relative File paths at the picker boundary.
  if (chromium) {
    const directory = join(tmpDir(), name)
    for (const [file, contents] of Object.entries(files)) {
      const path = join(directory, file)
      mkdirSync(dirname(path), { recursive: true })
      writeFileSync(path, contents)
    }
    await picker.setInputFiles(directory)
    return
  }
  await picker.evaluate((input, { name, files }) => {
    const selection = Object.entries(files).map(([path, contents]) => {
      const file = new File([contents], path.split('/').pop()!)
      return Object.defineProperty(file, 'webkitRelativePath', { value: `${name}/${path}` })
    })
    Object.defineProperty(input, 'files', { configurable: true, value: selection })
    input.dispatchEvent(new Event('change', { bubbles: true }))
    Reflect.deleteProperty(input, 'files')
  }, { name, files })
}

test('compare two trees, filter by path and change, then switch to size-only checks @mobile', async ({ page, browserName, isMobile }) => {
  const check = await privacy(page)
  if (isMobile) await page.setViewportSize({ width: 320, height: 640 })
  await page.goto('/#/compare-folders')
  if (!await page.evaluate(() => typeof document.createElement('input').webkitdirectory === 'boolean')) {
    await expect(page.getByText(/Folder selection is unavailable/)).toBeVisible()
    await check()
    return
  }
  const nested = `nested/${LEAK_MARKER}-${'x'.repeat(70)}/same.txt`
  const common = { 'other/same.txt': LEAK_MARKER, 'empty.bin': '' }
  await folder(page.getByLabel('Select original folder'), 'original-root',
    { ...common, [nested]: 'abc', 'Name.txt': 'before' }, browserName === 'chromium')
  await expect(runButton(page)).toBeDisabled()
  await folder(page.getByLabel('Select revised folder'), 'revised-root',
    { ...common, [nested]: 'xyz', 'name.txt': 'after' }, browserName === 'chromium')
  await run(page)
  const list = page.getByRole('list', { name: 'File comparison' })
  await expect(list.getByRole('listitem')).toHaveCount(5)
  await expect(list).toContainText(LEAK_MARKER)
  await expect(list.getByRole('listitem').filter({ hasText: /Name\.txt/ })).toContainText('Removed')
  await expect(list.getByRole('listitem').filter({ hasText: 'empty.bin' })).toContainText('Verified match')
  await choose(page, 'Filter by change', 'Modified (1)')
  await expect(list.getByRole('listitem')).toHaveCount(1)
  await expect(list.locator('dd')).toHaveCount(2)
  await expect(list).toContainText(nested)
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
  await page.getByLabel('Filter by path').fill('other')
  await expect(page.getByText('No matching paths.')).toBeVisible()
  const saved = await downloadResults(page)
  expect(saved.name).toBe('folder-comparison.json')
  const report = readFileSync(saved.path, 'utf8')
  expect(report).not.toMatch(/original-root|revised-root/)
  expect(JSON.parse(report).files).toMatchObject([
    { path: 'Name.txt', status: 'removed' }, { path: 'empty.bin', status: 'verified' },
    { path: 'name.txt', status: 'added' }, { path: nested, status: 'modified' },
    { path: 'other/same.txt', status: 'verified' },
  ])
  await choose(page, 'Comparison', 'Quick check (size only)')
  await expect(list).toHaveCount(0)
  await run(page)
  await expect(list.getByText('Same size (unverified)')).toHaveCount(3)
  page.once('dialog', dialog => void dialog.accept())
  await page.getByRole('button', { name: 'Clear', exact: true }).click()
  await expect(runButton(page)).toBeDisabled()
  await check()
})

test('folder comparison explains an unavailable directory picker', async ({ page }) => {
  await page.addInitScript(() => Object.defineProperty(HTMLInputElement.prototype, 'webkitdirectory', { value: undefined }))
  await page.goto('/#/compare-folders')
  await expect(page.getByText(/Folder selection is unavailable/)).toBeVisible()
  await expect(page.locator('input[type=file]')).toHaveCount(0)
  await expect(runButton(page)).toBeDisabled()
})

// Independent fixture: two seconds of low-amplitude PCM with a distinct
// sample sequence and a privacy marker before the selected interval.
const rate = 48000
function recording() {
  const pcm = Buffer.alloc(44 + rate * 4)
  pcm.write('RIFF')
  pcm.writeUInt32LE(pcm.length - 8, 4)
  pcm.write('WAVEfmt ', 8)
  pcm.writeUInt32LE(16, 16)
  pcm.writeUInt16LE(1, 20)
  pcm.writeUInt16LE(1, 22)
  pcm.writeUInt32LE(rate, 24)
  pcm.writeUInt32LE(rate * 2, 28)
  pcm.writeUInt16LE(2, 32)
  pcm.writeUInt16LE(16, 34)
  pcm.write('data', 36)
  pcm.writeUInt32LE(pcm.length - 44, 40)
  for (let frame = 0; frame < rate * 2; frame++) {
    pcm.writeInt16LE(Math.round(2048 * Math.sin(frame * Math.PI / 50)), 44 + frame * 2)
  }
  pcm.write(LEAK_MARKER, 44)
  return { name: `${LEAK_MARKER}.wav`, mimeType: 'audio/wav', buffer: pcm }
}

test('seek and play a bounded cut, save the full cut as WAV and replace it with invalid audio @mobile', async ({ page, isMobile }) => {
  const check = await privacy(page)
  if (isMobile) await page.setViewportSize({ width: 320, height: 640 })
  await openTool(page, 'trim-audio')
  const scheduled = await page.evaluateHandle(() => {
    const calls: number[][] = []
    const start = AudioBufferSourceNode.prototype.start
    AudioBufferSourceNode.prototype.start = function (when, offset, duration) {
      calls.push([offset!, duration!])
      start.call(this, when, offset, duration)
    }
    return calls
  })
  const picker = page.locator('.drop input')
  const file = recording()
  await picker.setInputFiles(file)
  await expect(page.locator('ul.files')).toContainText(LEAK_MARKER)
  await page.getByLabel('Start (seconds)').fill('0.250125')
  const end = page.getByLabel('End (seconds)')
  await end.fill('0.1')
  await expect(runButton(page)).toBeDisabled()
  await end.fill('1.250125')
  const seek = page.getByRole('slider', { name: 'Seek within selection' })
  await seek.fill('0.75')
  await page.getByRole('button', { name: 'Play selection' }).click()
  expect(await scheduled.jsonValue()).toEqual([[0.75, 0.500125]])
  const saved = await runAndDownload(page)
  expect(saved.name).toBe('trimmed.wav')
  const wav = readFileSync(saved.path)
  expect(wav.toString('ascii', 0, 4)).toBe('RIFF')
  expect(wav.readUInt32LE(24)).toBe(rate)
  expect(wav.readUInt16LE(22)).toBe(1)
  expect(wav.readUInt32LE(40)).toBe(rate * 2)
  expect(wav.length).toBe(rate * 2 + 44)
  expect(wav.includes(LEAK_MARKER)).toBe(false)
  for (const frame of [0, 1, 2741, rate - 1]) {
    const expected = file.buffer.readInt16LE(44 + (12006 + frame) * 2)
    expect(Math.abs(wav.readInt16LE(44 + frame * 2) - expected)).toBeLessThanOrEqual(1)
  }
  await seek.press('Home')
  await expect(page.locator('.results a.download')).toBeVisible()
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
  await picker.setInputFiles({ ...file, buffer: Buffer.from(LEAK_MARKER) })
  await expect(page.getByText(/could not decode the audio/)).toBeVisible()
  await expect(page.locator('.results, .media-preview')).toHaveCount(0)
  await expect(runButton(page)).toBeDisabled()
  await page.getByRole('button', { name: 'Clear', exact: true }).click()
  await expect(status(page)).toContainText('Cleared')
  await check()
})

test('reject a long low-rate WAV and a multichannel WAV before native decoding @mobile', async ({ page }) => {
  const check = await privacy(page)
  await openTool(page, 'trim-audio')
  // Prevent the regression itself from allocating a 330 MiB buffer on CI.
  const attempts = await page.evaluateHandle(() => {
    const sizes: number[] = []
    OfflineAudioContext.prototype.decodeAudioData = bytes => {
      sizes.push(bytes.byteLength)
      return Promise.reject(new Error('Unexpected decode'))
    }
    return sizes
  })
  const path = join(tmpDir(), `${LEAK_MARKER}.wav`)
  const long = pcmFile(30 * 60 * 8000)
  writeFileSync(path, new Uint8Array(await long.arrayBuffer()))
  const picker = page.locator('.drop input')
  await picker.setInputFiles(path)
  await expect(page.getByText('Choose an audio clip of 2 minutes or less.', { exact: true })).toBeVisible()
  await expect(runButton(page)).toBeDisabled()
  await picker.setInputFiles({ name: 'surround.wav', mimeType: 'audio/wav', buffer: Buffer.from(await pcmFile(8, 6).arrayBuffer()) })
  await expect(page.getByText('Choose a mono or stereo clip.', { exact: true })).toBeVisible()
  await expect(runButton(page)).toBeDisabled()
  await picker.setInputFiles({ name: 'short.wav', mimeType: 'audio/wav', buffer: Buffer.from(await pcmFile(8000, 2).arrayBuffer()) })
  await expect(page.getByLabel('End (seconds)')).toHaveValue('1')
  const { path: converted } = await runAndDownload(page)
  const pcm = readFileSync(converted)
  expect(pcm.readUInt32LE(24)).toBe(48000)
  expect(pcm.readUInt16LE(22)).toBe(2)
  expect(pcm.readUInt32LE(40)).toBe(48000 * 4)
  expect(await attempts.jsonValue()).toEqual([])
  page.once('dialog', d => void d.accept())
  await page.getByRole('button', { name: 'Clear', exact: true }).click()
  await check()
})

test('compressed audio preflight stays local under the page CSP', async ({ page }) => {
  const check = await privacy(page)
  await openTool(page, 'trim-audio')
  await expect(page.locator('.drop input')).toHaveAttribute('accept', /(?:^|,)\.webm(?:,|$)/)
  // A media element would create a blocked blob: request in WebKit. Check
  // the real preflight and allow a native decoder to reject the empty frames.
  const attempts = await page.evaluateHandle(() => {
    const sizes: number[] = []
    const decode = OfflineAudioContext.prototype.decodeAudioData
    OfflineAudioContext.prototype.decodeAudioData = function (bytes) {
      sizes.push(bytes.byteLength)
      return decode.call(this, bytes)
    }
    return sizes
  })
  const frame = Buffer.alloc(417)
  frame.set([0xff, 0xfb, 0x90, 0xc0]) // MPEG-1 Layer III, mono, 44.1 kHz, 128 kbit/s
  const buffer = Buffer.concat(Array<Buffer>(40).fill(frame))
  await page.locator('.drop input').setInputFiles({ name: `${LEAK_MARKER}.mp3`, mimeType: 'audio/mpeg', buffer })
  await expect(page.getByLabel('End (seconds)').or(page.getByText(/could not decode the audio/))).toBeVisible({ timeout: 45_000 })
  expect(await attempts.jsonValue()).toEqual([buffer.length])
  await page.getByRole('button', { name: 'Clear', exact: true }).click()
  await check()
})

test('cancel a slow audio read and retry without a stale range', async ({ page }) => {
  await openTool(page, 'trim-audio')
  const state = await page.evaluateHandle(() => {
    const state = { waiting: false }
    const read = File.prototype.arrayBuffer
    File.prototype.arrayBuffer = function () {
      File.prototype.arrayBuffer = read
      return new Promise<ArrayBuffer>(resolve => {
        state.waiting = true
        document.addEventListener('finish-audio-read', () => resolve(read.call(this)), { once: true })
      })
    }
    return state
  })
  await page.locator('.drop input').setInputFiles(recording())
  await expect.poll(() => state.jsonValue()).toEqual({ waiting: true })
  await page.getByRole('button', { name: 'Cancel decoding' }).click()
  await expect(runButton(page)).toBeDisabled()
  await page.getByRole('button', { name: 'Decode again' }).click()
  await page.evaluate(() => document.dispatchEvent(new Event('finish-audio-read')))
  await expect(page.getByLabel('End (seconds)')).toHaveValue('2')
  await expect(runButton(page)).toBeEnabled()
})
