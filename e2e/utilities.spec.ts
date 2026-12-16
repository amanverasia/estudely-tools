import { readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { loadImage } from '@napi-rs/canvas'
import { expect, test, type Page } from '@playwright/test'
import { zipSync } from 'fflate'
import { PDFDocument } from 'pdf-lib'
import type { Utility } from '../src/tools/catalog'
import { choose, cspViolations, downloadResults, expectInjectionBlocked, fx, LEAK_MARKER, LEAK_PASSWORD, openTool,
  readPdfTexts, readZip, run, runAndDownload, selectFiles, status, useResult, watchNetwork } from './helpers'

const photo = fx(`${LEAK_MARKER}.png`)
const text = `Red १२૩ ${LEAK_MARKER}\nRed १२૩ ${LEAK_MARKER}\nhttps://example.com/`
const csv = `Name,Score\n${LEAK_MARKER},12\nB,8\nB,8`
const input = (p: Page) => p.getByRole('textbox', { name: 'Input text', exact: true })
const result = (p: Page) => p.getByRole('textbox', { name: 'Result text', exact: true })

// Every scenario runs a real operation with a synthetic input. Test the
// privacy boundary for the lazy engines as well as the page itself.
test.beforeEach(async ({ page, baseURL }) => {
  const net = watchNetwork(page), csp = await cspViolations(page)
  const origin = new URL(baseURL!).origin
  checks.set(page, async () => {
    expect(net.requests.length).toBeGreaterThan(0)
    for (const r of net.requests) {
      expect(new URL(r.url).origin).toBe(origin)
      expect(['GET', 'HEAD']).toContain(r.method)
      expect(r.postData).toBeNull()
      expect(JSON.stringify(r)).not.toContain(LEAK_MARKER)
    }
    expect([...net.pageUrls, page.url()].join('\n')).not.toContain(LEAK_MARKER)
    await expectInjectionBlocked(net)
    expect(await csp.violations()).toEqual([])
    expect(csp.consoleProblems).toEqual([])
    expect(csp.pageErrors).toEqual([])
    const stored = await page.evaluate(async () => [
      ...Object.keys(localStorage).filter(k => k !== 'theme'), ...Object.keys(sessionStorage),
      ...await caches.keys(), ...await navigator.serviceWorker.getRegistrations(),
      ...(typeof indexedDB.databases === 'function' ? await indexedDB.databases() : []),
    ])
    expect(stored).toEqual([])
  })
})
const checks = new WeakMap<Page, () => Promise<void>>()
test.afterEach(async ({ page }) => { await checks.get(page)?.() })

type Id = Utility['id']
const inputs = {
  image: ['compress-image', 'resize-image', 'convert-image', 'crop-image', 'target-size', 'strip-exif',
    'image-info', 'stamp-images', 'annotate', 'palette', 'split-image', 'favicon', 'rotate-image', 'form-photo', 'signature', 'passport', 'check-photo'],
  pair: ['compare-images', 'stitch-images', 'id-card', 'photo-signature', 'bulk-images'],
  text: ['word-count', 'case', 'text-diff', 'unique-lines', 'sort-lines', 'whitespace', 'unwrap', 'replace', 'markdown', 'text-pdf',
    'unicode', 'invisible', 'encoding', 'numerals', 'extract-links'],
  csv: ['bulk-qr', 'csv-json', 'stats', 'table-csv'],
  files: ['rename', 'checksum', 'duplicate-files', 'file-type', 'file-info', 'compare-files', 'file-lock', 'folder-size'],
  archive: ['unzip', 'browse-zip'],
  fields: ['lorem', 'marks', 'age-cutoff', 'wifi-qr', 'contact-qr', 'upi-qr'],
} satisfies Record<string, Id[]>
for (const [kind, ids] of Object.entries(inputs)) for (const id of ids as Id[]) {
  test(`local utility: ${id}`, async ({ page }) => {
    await page.goto(`/#/${id}`)
    await expect(status(page)).not.toHaveAttribute('data-state', 'loading')
    if (kind === 'image') await selectFiles(page, [photo])
    if (kind === 'pair') await selectFiles(page, [photo, fx(id === 'bulk-images' ? 'landscape-orient6.jpg' : 'landscape.png')])
    if (kind === 'text') await input(page).fill(id === 'markdown' ? `# ${LEAK_MARKER}\n![test](https://example.com/1)\n<img src="/never.png">` : text)
    if (kind === 'csv') await input(page).fill(id === 'table-csv' ? csv.replaceAll(',', '\t') : csv)
    if (kind === 'files') await selectFiles(page, ['rename', 'duplicate-files', 'compare-files'].includes(id) ? [photo, fx('landscape.png')] : [photo])
    if (kind === 'archive') {
      const buffer = Buffer.from(zipSync({ 'nested/one.txt': new TextEncoder().encode(text) }))
      await page.locator('.drop input').setInputFiles({ name: `${LEAK_MARKER}.zip`, mimeType: 'application/zip', buffer })
    }
    switch (id) {
      case 'annotate': await page.getByRole('button', { name: 'Add mark' }).click(); break
      case 'bulk-images': await page.getByLabel('Longest side (px)').fill('20'); break
      case 'text-diff': await page.getByLabel('Revised text').fill('Revised'); break
      case 'replace':
        await choose(page, 'Search mode', 'Regular expression (regex)')
        await page.getByLabel('Find', { exact: true }).fill('R(e)d')
        await page.getByLabel('Replace with').fill('Gr$1en')
        break
      case 'age-cutoff':
        await page.getByLabel('Date of birth').fill('2008-02-29')
        await page.getByLabel('Cutoff date').fill('2026-03-01')
        break
      case 'file-lock':
        await page.getByLabel('Password', { exact: true }).fill(LEAK_PASSWORD)
        await page.getByLabel('Confirm password').fill(LEAK_PASSWORD)
        break
      case 'wifi-qr':
        await page.getByLabel('Network name (SSID)').fill(LEAK_MARKER)
        await page.getByLabel('Wi-Fi password').fill(LEAK_PASSWORD)
        break
      case 'contact-qr': await page.getByLabel('Full name').fill(LEAK_MARKER); break
      case 'upi-qr':
        await page.getByLabel('Payee name').fill(LEAK_MARKER)
        await page.getByLabel('UPI ID').fill('example@bank')
        break
    }
    await run(page)
    await expect(status(page)).toHaveAttribute('data-state', 'done', { timeout: 1500 })
    await expect(page.locator('.results a.download').first()).toBeVisible()
    if (id === 'replace') await expect(result(page)).toHaveValue(/Green/)
    if (id === 'numerals') await expect(result(page)).toHaveValue(/123/)
    if (id === 'encoding') {
      await expect(page.locator('.use-in a[href="#/word-count"]')).toHaveCount(1)
      await choose(page, 'Save as', 'UTF-16 LE')
      const file = await runAndDownload(page)
      expect(readFileSync(file.path).toString('utf16le')).toBe(`\ufeff${text}`)
      await expect(page.locator('.use-in a[href="#/word-count"]')).toHaveCount(0)
    }
    if (id === 'age-cutoff') await expect(result(page)).toHaveValue(/18 completed years/)
    if (id === 'file-lock') {
      await expect(page.getByLabel('Password', { exact: true })).toHaveValue('')
      const encrypted = await downloadResults(page)
      expect(readFileSync(encrypted.path).includes(LEAK_MARKER)).toBe(false)
      await selectFiles(page, [encrypted.path])
      await choose(page, 'Action', 'Decrypt')
      await page.getByLabel('Password', { exact: true }).fill(LEAK_PASSWORD)
      const plain = await runAndDownload(page)
      expect(readFileSync(plain.path)).toEqual(readFileSync(photo))
    }
    if (id === 'markdown') await expect(page.locator('.prose img, .prose a')).toHaveCount(0)
    if (id === 'split-image') await expect(page.locator('.results a.download')).toHaveCount(4)
    if (id === 'strip-exif') {
      const png = readFileSync((await downloadResults(page)).path)
      expect(png.includes('eXIf')).toBe(false)
      expect((await loadImage(png)).width).toBe(40)
    }
    if (id === 'bulk-images') {
      const webp = await page.evaluate(() => document.createElement('canvas').toDataURL('image/webp').startsWith('data:image/webp'))
      const ext = webp ? 'webp' : 'jpg'
      const zip = readZip((await downloadResults(page)).path)
      expect(Object.keys(zip)).toEqual([`photo-001.${ext}`, `photo-002.${ext}`])
      for (const bytes of Object.values(zip)) {
        const image = await loadImage(Buffer.from(bytes))
        expect(Math.max(image.width, image.height)).toBe(20)
        expect(Buffer.from(bytes).includes('Exif\0\0')).toBe(false)
      }
    }
  })
}

test('HEIC conversion uses a real phone format or reports an unavailable browser decoder', async ({ page }) => {
  await openTool(page, 'heic-to-jpg')
  await selectFiles(page, [fx('landscape.heic')])
  const canDecode = await page.evaluate(async bytes => {
    const photo = new Blob([Uint8Array.from(bytes)], { type: 'image/heic' })
    const bitmap = await createImageBitmap(photo).catch(() => null)
    bitmap?.close()
    return !!bitmap
  }, [...readFileSync(fx('landscape.heic'))])
  await run(page)
  if (!canDecode) {
    await expect(status(page)).toContainText('cannot decode')
    await expect(page.locator('a.download')).toHaveCount(0)
    return
  }
  const file = await downloadResults(page)
  expect(readFileSync(file.path).subarray(0, 3)).toEqual(Buffer.from([255, 216, 255]))
  const jpg = await loadImage(file.path)
  expect([jpg.width, jpg.height]).toEqual([40, 20])
})

test('paste JSON → CSV → stats preserves text, signed numbers and in-tab results', async ({ page }) => {
  await page.goto('/')
  await page.getByRole('button', { name: 'Paste text' }).click()
  await page.getByLabel('Paste text').fill(JSON.stringify([{ name: LEAK_MARKER, value: -7 }, { name: 'B', value: 19 }]))
  await page.locator('.suggest a').first().click()
  await expect(page.getByLabel('JSON to CSV')).toBeChecked()
  await run(page)
  await expect(result(page)).toHaveValue(/'-7/)
  await useResult(page, 'stats')
  await run(page)
  await expect(result(page)).toHaveValue(/Mean: 6\b/)
})

test('invalid UTF-8 or cancelling a replacement text file keeps the edited draft and previous download', async ({ page }) => {
  await openTool(page, 'case')
  const picker = page.locator('.drop input')
  await picker.setInputFiles({ name: 'original.txt', mimeType: 'text/plain', buffer: Buffer.from('original') })
  await expect(input(page)).toHaveValue('original')
  await input(page).fill('edited draft')
  await run(page)
  const download = page.locator('.results a.download')
  const previous = await download.getAttribute('href')
  await picker.setInputFiles({ name: `${LEAK_MARKER}.txt`, mimeType: 'text/plain', buffer: Buffer.from([0xe9]) })
  await expect(status(page)).toContainText('Text encoding')
  await expect(status(page)).not.toContainText(LEAK_MARKER)
  await expect(input(page)).toHaveValue('edited draft')
  await expect(page.locator('.files .name')).toHaveText('original.txt')
  await expect(download).toHaveAttribute('href', previous!)
  // Deliver the pending read after Escape, independent of the machine's disk speed.
  await page.evaluate(() => {
    File.prototype.arrayBuffer = () => new Promise(resolve => {
      document.addEventListener('finish-read', () => resolve(new TextEncoder().encode('replacement').buffer), { once: true })
    })
  })
  await picker.setInputFiles({ name: 'new.txt', mimeType: 'text/plain', buffer: Buffer.from('replacement') })
  await expect(page.getByRole('button', { name: 'Cancel reading' })).toBeVisible()
  await page.keyboard.press('Escape')
  await page.evaluate(() => document.dispatchEvent(new Event('finish-read')))
  await expect(status(page)).toContainText('Cancelled')
  await expect(input(page)).toBeFocused()
  await expect(input(page)).toHaveValue('edited draft')
  await expect(page.locator('.files .name')).toHaveText('original.txt')
  await expect(download).toHaveAttribute('href', previous!)
  expect(readFileSync((await downloadResults(page)).path, 'utf8')).toBe('EDITED DRAFT')
})

test('a signed certificate needs confirmation and the kit checks the final PDF size', async ({ page }) => {
  await openTool(page, 'exam-pack')
  await selectFiles(page, [photo, fx('landscape.png'), fx('signed-like.pdf'), fx('scan-guj.png')])
  await page.getByLabel('Certificate PDF maximum KB').fill('1')
  await run(page)
  await expect(status(page)).toContainText('A certificate is signed')
  await page.getByLabel('If a certificate is signed').check()
  await page.getByLabel('Find paper edges').check()
  const files = readZip((await runAndDownload(page)).path)
  const pdf = files['certificates.pdf']!
  await expect(page.locator('.results')).toContainText('Over the 1 KB limit')
  await expect(page.locator('.results')).toContainText(`Final PDF: ${pdf.length} bytes`)
  expect((await PDFDocument.load(pdf)).getPageCount()).toBeGreaterThan(1)
})

test('exam pack uses form dimensions and reports missed ranges before ZIP download @mobile', async ({ page }) => {
  await page.goto('/#/applications')
  await page.locator('.drop input').setInputFiles([photo, fx('landscape.png'), fx('three-pages.pdf'), fx('two-pages.pdf')])
  await page.locator('.suggest a[href="#/exam-pack"]').click()
  await expect(page.locator('.files li')).toHaveCount(4)
  await page.getByLabel('Photo width (px)').fill('300')
  await page.getByLabel('Photo height (px)').fill('375')
  await expect(page.locator('.utility-options .preview img')).toHaveCount(2)
  const out = await runAndDownload(page)
  await expect(page.locator('.results')).toContainText('Below minimum')
  const zip = readZip(out.path)
  const jpg = await loadImage(Buffer.from(zip['photo.jpg']!))
  const sig = await loadImage(Buffer.from(zip['signature.jpg']!))
  expect([jpg.width, jpg.height, sig.width, sig.height]).toEqual([300, 375, 300, 100])
  expect((await PDFDocument.load(zip['certificates.pdf']!)).getPageCount()).toBe(5)
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
})

test('paste → QR → read code in the same tab without opening the text @mobile', async ({ page }) => {
  await page.goto('/')
  await page.getByRole('button', { name: 'Paste text' }).click()
  await expect(page.getByLabel('Paste text')).toBeFocused()
  await page.getByLabel('Paste text').fill(text)
  await page.locator('.more-categories summary').click()
  await page.getByRole('link', { name: 'QR codes' }).click()
  await expect(page).toHaveURL(/#\/qr$/)
  await expect(page.getByLabel('Paste text')).toHaveValue(text)
  await page.locator('.tools a[href="#/make-qr"]').click()
  await expect(input(page)).toHaveValue(text)
  await run(page)
  await useResult(page, 'read-qr')
  await run(page)
  await expect(result(page)).toHaveValue(text)
  page.once('dialog', d => void d.accept())
  await page.getByRole('button', { name: 'Clear', exact: true }).click()
  await expect(page.locator('.files li, .results, .preview img')).toHaveCount(0)
})

test('PDF table → CSV cleanup → PNG chart', async ({ page }) => {
  await openTool(page, 'tables')
  await selectFiles(page, [fx(`${LEAK_MARKER}-table.pdf`)])
  await expect(page.getByLabel('Row 2, column 1')).toBeVisible()
  await run(page)
  await expect(page.locator('.use-in > ul a')).toHaveText(['Clean CSV', 'Chart from CSV', 'Column statistics'])
  await useResult(page, 'clean-csv')
  await expect(input(page)).toHaveValue(/Quantity/)
  await run(page)
  await useResult(page, 'chart')
  await page.getByLabel('Value column').fill('Quantity')
  const out = await runAndDownload(page)
  expect((await loadImage(out.path)).width).toBeGreaterThan(1000)
})

test('split → rejoin → ZIP preserves arbitrary binary data', async ({ page }) => {
  await openTool(page, 'split-file')
  await selectFiles(page, [photo])
  await choose(page, 'Unit', 'Bytes')
  await page.getByLabel('Part size').fill('24')
  await run(page)
  const middle = page.locator('.result-files input[type=checkbox]').nth(1)
  await middle.uncheck()
  await expect(page.locator('.use-in a[href="#/join-files"]')).toHaveCount(0)
  await middle.check()
  await useResult(page, 'join-files')
  await run(page)
  await useResult(page, 'zip')
  const out = await runAndDownload(page)
  expect(Buffer.from(Object.values(readZip(out.path))[0]!)).toEqual(readFileSync(photo))
})

test('split file ZIP parts fit on disk under their download names and can be rejoined', async ({ page }) => {
  await openTool(page, 'split-file')
  await page.locator('.drop input').setInputFiles({
    name: 'a'.repeat(246) + '.txt', mimeType: 'text/plain', buffer: Buffer.from('ABCD'),
  })
  await choose(page, 'Unit', 'Bytes')
  await page.getByLabel('Part size').fill('2')
  const zip = await runAndDownload(page)
  const entries = readZip(zip.path)
  const base = 'a'.repeat(243) + '.txt'
  const names = Object.keys(entries)
  expect(names).toEqual([`${base}.part001`, `${base}.part002`])
  const links = page.locator('.results a.download')
  expect(await links.evaluateAll(els => els.map(el => el.getAttribute('download')))).toEqual(names)
  // A ZIP can be readable in memory even when its entries cannot be created on disk.
  const paths = names.map(name => {
    const path = join(dirname(zip.path), name)
    writeFileSync(path, entries[name]!)
    return path
  })
  await openTool(page, 'join-files')
  await expect(page.getByLabel('Output name (optional)')).toBeVisible()
  await selectFiles(page, paths)
  const joined = await runAndDownload(page)
  await expect(page.locator('.results a.download')).toHaveAttribute('download', base)
  expect(readFileSync(joined.path, 'utf8')).toBe('ABCD')
})

test('Gujarati image OCR → editable text', async ({ page }) => {
  await openTool(page, 'image-to-text')
  await selectFiles(page, [fx('scan-guj.png')])
  await choose(page, 'Language', 'Gujarati')
  await run(page)
  await expect(result(page)).toHaveValue(/ગુજરાત/)
  await useResult(page, 'word-count')
  await expect(input(page)).toHaveValue(/ગુજરાત/)
})

test('study scan → straighten, reduce shadows and review Gujarati before saving a searchable PDF', async ({ page }) => {
  await openTool(page, 'photo-scan')
  await selectFiles(page, [fx('scan-guj.png')])
  await choose(page, 'Perspective', 'Find the document and straighten it')
  await page.getByRole('slider', { name: 'Shadow removal' }).press('ArrowRight')
  await run(page)
  await useResult(page, 'ocr')
  await choose(page, 'OCR language', 'Gujarati')
  await run(page)
  await page.locator('.ocr-words summary').click()
  await expect(page.locator('.ocr-words')).toContainText('ગુજરાત')
  expect((await readPdfTexts((await downloadResults(page)).path))[0]).toContain('ગુજરાત')
})
