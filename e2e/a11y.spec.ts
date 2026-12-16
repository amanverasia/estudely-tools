import { test, expect, type Page } from '@playwright/test'
import { caseFor } from './cases'
import { join } from 'node:path'
import { fx, openTool, selectFiles, run, runButton, tabKey } from './helpers'

const AXE = join(import.meta.dirname, '..', 'node_modules', 'axe-core', 'axe.min.js')

// axe is injected with an init script: the page's CSP (correctly) blocks the
// inline <script> that page.addScriptTag would create, and we keep the CSP on.
test.beforeEach(async ({ page }) => { await page.addInitScript({ path: AXE }) })

async function serious(page: Page) {
  return page.evaluate(async () => {
    const r = await (window as unknown as { axe: { run(): Promise<{ violations: { id: string; impact: string; nodes: { target: unknown[] }[] }[] }> } }).axe.run()
    return r.violations.filter(v => v.impact === 'serious' || v.impact === 'critical').map(v => `${v.id} (${v.impact}): ${v.nodes.map(n => n.target.join(' ')).join(' | ')}`)
  })
}
const setTheme = (page: Page, t: 'light' | 'dark') => page.evaluate(t => { document.documentElement.dataset.theme = t }, t)

for (const theme of ['light', 'dark'] as const) {
  test(`axe: home, about and merge with files have no serious/critical issues (${theme})`, async ({ page }) => {
    await page.goto('/#/')
    await expect(page.locator('a.chip').first()).toBeVisible()
    await setTheme(page, theme)
    expect(await serious(page), 'home').toEqual([])

    await page.goto('/#/about')
    await expect(page.locator('main h1').first()).toBeVisible()
    await setTheme(page, theme)
    expect(await serious(page), 'about').toEqual([])

    await openTool(page, 'merge')
    await selectFiles(page, [fx('three-pages.pdf'), fx('two-pages.pdf')])
    await setTheme(page, theme)
    expect(await serious(page), 'merge with files').toEqual([])
  })
}

test('axe: reorder grid with thumbnails (light)', async ({ page }) => {
  await openTool(page, 'reorder')
  await selectFiles(page, [fx('three-pages.pdf')])
  await expect(page.locator('.page-grid li img')).toHaveCount(3)
  await setTheme(page, 'light')
  expect(await serious(page)).toEqual([])
})

test('axe: a 500-page reorder grid with lazy thumbnails (light)', async ({ page }) => {
  await openTool(page, 'reorder')
  await selectFiles(page, [fx('big-500p.pdf')])
  await expect(page.locator('.page-grid li')).toHaveCount(500)
  await expect(page.locator('.page-grid li img').first()).toBeVisible()
  await setTheme(page, 'light')
  expect(await serious(page)).toEqual([])
})

test('keyboard-only merge with a visible focus indicator on every stop', async ({ page, browserName }) => {
  await openTool(page, 'merge')
  const tab = tabKey(browserName)
  const focusInfo = () => page.evaluate(() => {
    const el = document.activeElement as HTMLElement
    const cs = getComputedStyle(el)
    // The file input is visually hidden; its ring is drawn on the wrapping label.
    const ring = el.matches('input[type=file]') ? getComputedStyle(el.closest('label')!) : cs
    const outlined = ring.outlineStyle !== 'none' && parseFloat(ring.outlineWidth) > 0
    return { tag: el.tagName, text: (el.textContent || el.getAttribute('aria-label') || '').trim().slice(0, 40), outlined }
  })
  const tabUntil = async (pred: (i: { tag: string; text: string; outlined: boolean }) => boolean) => {
    for (let n = 0; n < 40; n++) {
      await page.keyboard.press(tab)
      const i = await focusInfo()
      expect(i.outlined, `no visible focus ring on ${i.tag} "${i.text}"`).toBe(true)
      if (pred(i)) return i
    }
    throw new Error('never reached target by keyboard')
  }
  await page.locator('main').focus()
  await tabUntil(i => i.tag === 'INPUT')
  await page.locator('input[type=file]').setInputFiles([fx('three-pages.pdf'), fx('two-pages.pdf')])
  await expect(page.locator('ul.files li')).toHaveCount(2)
  await expect(runButton(page)).toBeVisible()
  await tabUntil(i => i.text === 'Move up')
  await page.keyboard.press('Enter')
  await tabUntil(i => i.text === 'Run')
  await page.keyboard.press('Enter')
  await expect(page.locator('section.results')).toBeVisible()
  const out = await (async () => {
    // Move through the result by keyboard: the download link is focusable.
    await tabUntil(i => i.tag === 'A' && i.text.endsWith('.pdf'))
    const [d] = await Promise.all([page.waitForEvent('download'), page.keyboard.press('Enter')])
    return d
  })()
  expect(out.suggestedFilename()).toMatch(/merged\.pdf$/)
})

// Representative forms with their options showing, at desktop and phone width.
const FORMS: [string, string[]][] = [
  ['protect', ['three-pages.pdf']], ['unlock', ['encrypted.pdf']], ['compress', ['photos.pdf']], ['ocr', ['scan.pdf']],
  ['split', ['three-pages.pdf']], ['watermark', ['three-pages.pdf']], ['page-numbers', ['three-pages.pdf']],
  ['organise', ['three-pages.pdf', 'two-pages.pdf']], ['editor', ['three-pages.pdf']], ['crop', ['rotated.pdf']],
  ['image-watermark', ['three-pages.pdf']], ['compare', ['three-pages.pdf', 'two-pages.pdf']],
  ['fill-forms', ['rich.pdf']], ['metadata', ['three-pages.pdf']], ['blank-pages', ['ESDY-LEAK-7f3a9c-workspace.pdf']],
  ['submission', ['three-pages.pdf', 'landscape.png']], ['workflows', ['three-pages.pdf', 'landscape.png']],
  ['reader', ['three-pages.pdf']], ['search', ['ESDY-LEAK-7f3a9c.pdf', 'two-pages.pdf']],
  ['duplicates', ['ESDY-LEAK-7f3a9c-duplicate.pdf']], ['bookmarks', ['ESDY-LEAK-7f3a9c-workspace.pdf']],
  ['tables', ['ESDY-LEAK-7f3a9c-table.pdf']], ['split-spreads', ['three-pages.pdf']],
  ['photo-scan', ['landscape.png']], ['deskew', ['three-pages.pdf']], ['contact-sheet', ['three-pages.pdf']],
  ['exam-pack', ['landscape.png', 'landscape-orient1.jpg', 'two-pages.pdf']],
  ['annotate', ['landscape.png']], ['file-lock', ['landscape.png']],
  ['clean-csv', []], ['make-qr', []], ['replace', []],
  ['chains', ['landscape.png']], ['packet', ['landscape.png', 'two-pages.pdf']],
  ['photo-sheets', ['landscape-orient6.jpg']], ['read-qr', ['landscape.png']], ['csv-editor', []],
]
for (const [id, files] of FORMS) {
  for (const width of [1280, 360]) {
    test(`axe: ${id} form at ${width}px (light and dark)`, async ({ page }) => {
      await page.setViewportSize({ width, height: 800 })
      await openTool(page, id)
      if (files.length) await selectFiles(page, files.map(f => fx(f)))
      else await page.getByLabel('Input text', { exact: true }).fill('Name,Value\nA,1\nB,2')
      if (id === 'fill-forms') await expect(page.getByLabel('synthetic.field')).toBeVisible()
      if (['image-watermark', 'editor', 'blank-pages', 'search', 'duplicates', 'bookmarks', 'tables', 'workflows'].includes(id)) await caseFor(id).fill(page)
      if (id === 'photo-scan') await page.getByRole('button', { name: 'Adjust corners' }).click()
      if (id === 'reader') await expect(page.locator('.reader-stage img')).toBeVisible()
      if (id === 'crop') await expect(page.locator('.crop-stage img')).toBeVisible()
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
      for (const theme of ['light', 'dark'] as const) {
        await setTheme(page, theme)
        expect(await serious(page), `${id} ${theme}`).toEqual([])
      }
    })
  }
}

test('axe: tool palette fits a phone viewport and is keyboard searchable', async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 740 })
  await page.goto('/#/')
  await page.locator('.open-tools').click()
  await expect(page.getByRole('dialog', { name: 'Open a tool' })).toBeVisible()
  await expect(page.getByLabel('Search tools', { exact: true })).toBeFocused()
  expect(await page.locator('.commands').evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true)
  for (const theme of ['light', 'dark'] as const) {
    await setTheme(page, theme)
    expect(await serious(page), theme).toEqual([])
  }
})

test('axe: edit a result name and pick a subset at 320px', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 740 })
  await openTool(page, 'split')
  await selectFiles(page, [fx('three-pages.pdf')])
  await run(page)
  const batch = page.locator('.result-files')
  await batch.getByRole('checkbox').first().press('Space')
  await batch.getByRole('button', { name: /^Rename / }).last().press('Enter')
  const input = batch.getByRole('textbox', { name: 'File name' })
  await expect(input).toBeFocused()
  await input.fill('../invalid')
  await input.press('Enter')
  await expect(batch.getByRole('alert')).toHaveText(/valid file name/)
  expect(await batch.evaluate(el => el.scrollWidth <= el.clientWidth && document.documentElement.scrollWidth <= innerWidth)).toBe(true)
  for (const theme of ['light', 'dark'] as const) {
    await setTheme(page, theme)
    expect(await serious(page), theme).toEqual([])
  }
  await input.press('Escape')
  await expect(batch.getByRole('button', { name: /^Rename / }).last()).toBeFocused()
})

test('axe: the offline control on About (light and dark)', async ({ page }) => {
  await page.goto('/#/about')
  await expect(page.locator('p.offline-status')).toBeVisible()
  for (const theme of ['light', 'dark'] as const) {
    await setTheme(page, theme)
    expect(await serious(page), theme).toEqual([])
  }
})

test('axe: offline selections and input-only utilities fit a narrow screen', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 740 })
  for (const id of ['offline', 'compare-folders', 'omr', 'answer-sheets', 'eligibility', 'attendance', 'rupees', 'gst', 'finance']) {
    await page.goto(`/#/${id}`)
    await expect(page.locator(id === 'offline' ? '.offline[data-offline]' : '.utility-options > :first-child')).toBeVisible()
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), id).toBe(true)
    expect(await serious(page), id).toEqual([])
  }
})

test('on a 500-page reorder the Run button is already in view, and the grid has one tab stop', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 800 })
  await openTool(page, 'reorder')
  await selectFiles(page, [fx('big-500p.pdf')])
  await expect(page.locator('.page-grid li')).toHaveCount(500)
  await expect(runButton(page)).toBeInViewport()
  const tabbable = await page.locator('.page-grid button:not([disabled])').evaluateAll(bs => bs.filter(b => (b as HTMLButtonElement).tabIndex === 0).length)
  expect(tabbable).toBe(1) // the first card's Move earlier is off, so only its Move later is a tab stop
})

test('the page picker has one tab stop and keyboard selection updates the range', async ({ page }) => {
  await openTool(page, 'extract')
  await selectFiles(page, [fx('big-100p.pdf')])
  const pages = page.getByRole('option')
  await pages.first().press('Space')
  await page.keyboard.press('End')
  await expect(pages.last()).toBeFocused()
  await page.keyboard.press('Enter')
  await expect(page.getByRole('option', { selected: true })).toHaveCount(2)
  const range = page.getByLabel('Pages to keep')
  await expect(range).toHaveValue('1, 100')
  await page.keyboard.press('Tab')
  await expect(range).toBeFocused()
})

test('an invalid typed order brings its message into view', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 800 })
  await openTool(page, 'reorder')
  await selectFiles(page, [fx('big-500p.pdf')])
  await page.getByLabel('Or type the new order').fill('1,1,2')
  await page.getByLabel('Or type the new order').scrollIntoViewIfNeeded()
  await page.keyboard.press('Enter') // Enter in the field runs the tool
  await expect(page.locator('p.status[data-state=error]')).toBeInViewport()
})
