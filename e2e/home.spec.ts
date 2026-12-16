import { test, expect, type Page } from '@playwright/test'
import { join } from 'node:path'
import { cspViolations, expectInjectionBlocked, fx, status, watchNetwork } from './helpers'

const AXE = join(import.meta.dirname, '..', 'node_modules', 'axe-core', 'axe.min.js')
const homeInput = (page: Page) => page.locator('input[type=file]')
const bar = (page: Page) => page.locator('.prompt-drop')
const suggest = (page: Page) => page.locator('.suggest')

async function serious(page: Page) {
  return page.evaluate(async () => {
    const r = await (window as unknown as { axe: { run(): Promise<{ violations: { id: string; impact: string; nodes: { target: unknown[] }[] }[] }> } }).axe.run()
    return r.violations.filter(v => v.impact === 'serious' || v.impact === 'critical').map(v => `${v.id} (${v.impact}): ${v.nodes.map(n => n.target.join(' ')).join(' | ')}`)
  })
}

test('drop a PDF, pick Rotate, and the file is already loaded on the tool page', async ({ page }) => {
  await page.goto('/#/')
  await expect(page.getByRole('heading', { level: 1, name: 'your files. your tab. no accounts.' })).toBeVisible()
  await homeInput(page).setInputFiles(fx('three-pages.pdf'))
  await suggest(page).getByText('More tools').click() // Rotate is not one of the lead suggestions
  await expect(suggest(page).getByRole('link', { name: 'Rotate pages' })).toBeVisible()
  await suggest(page).getByRole('link', { name: 'Rotate pages' }).click()
  await expect(page).toHaveURL(/#\/rotate$/)
  await expect(page.locator('ul.files li')).toHaveCount(1)
  await expect(page.locator('ul.files')).toContainText('three-pages.pdf')
  await expect(page.locator('.run-row')).toBeVisible()
  await expect(page.getByRole('heading', { level: 1, name: 'Rotate pages' })).toBeVisible()
})

test('a file dropped anywhere on the page is picked up', async ({ page }) => {
  await page.goto('/#/')
  await expect(homeInput(page)).toBeAttached()
  await page.evaluate(() => {
    const dt = new DataTransfer()
    dt.items.add(new File(['%PDF-1.4'], 'dropped.pdf', { type: 'application/pdf' }))
    document.querySelector('h1')!.dispatchEvent(new DragEvent('drop', { dataTransfer: dt, bubbles: true, cancelable: true }))
  })
  await expect(bar(page)).toContainText('dropped.pdf')
  await expect(suggest(page).getByRole('link', { name: 'Split PDF' })).toBeVisible()
})

test('the directory category labels the tools while the file bar shows the actual selection @mobile', async ({ page }) => {
  await page.goto('/#/pdf')
  await expect(page.locator('.tools h1')).toHaveText('PDF tools')
  await expect(bar(page).getByText('Drop files here for tool suggestions')).toBeVisible()
  await homeInput(page).setInputFiles({ name: 'archive.bin', mimeType: 'application/octet-stream', buffer: Buffer.from('test') })
  await expect(bar(page).getByText('archive.bin')).toBeVisible()
  await expect(bar(page)).toContainText('1 file selected · 4 B')
  await expect(bar(page).locator('.drop-hint')).toBeHidden()
  await expect(suggest(page)).not.toContainText('1 file selected')
  await expect(suggest(page).getByRole('link', { name: 'Create ZIP' })).toBeVisible()
  await page.locator('.categories a[href="#/images"]').click()
  await expect(page.locator('.tools h1')).toHaveText('Images & audio')
  await expect(bar(page).getByText('archive.bin')).toBeVisible()
  const [picker] = await Promise.all([page.waitForEvent('filechooser'), bar(page).getByText('Replace').click()])
  await picker.setFiles(fx('landscape.png'))
  await expect(bar(page)).not.toContainText('archive.bin')
  await expect(bar(page).getByText('landscape.png')).toBeVisible()
  await suggest(page).getByRole('link', { name: 'Resize image' }).click()
  await expect(page.locator('.files .name')).toHaveText('landscape.png')
})

test('two PDFs suggest Merge, which opens with both files', async ({ page }) => {
  await page.goto('/#/')
  await homeInput(page).setInputFiles([fx('three-pages.pdf'), fx('two-pages.pdf')])
  await expect(suggest(page).getByRole('link', { name: 'Merge these 2 PDFs' })).toBeVisible()
  await expect(suggest(page)).toContainText('These tools run on each')
  await suggest(page).getByRole('link', { name: 'Merge these 2 PDFs' }).click()
  await expect(page.locator('ul.files li')).toHaveCount(2)
})

test('add, remove and reorder files before carrying them through a category and the palette @mobile', async ({ page, hasTouch }) => {
  await page.goto('/#/')
  await homeInput(page).setInputFiles(fx('three-pages.pdf'))
  const add = bar(page).getByRole('button', { name: 'Add files' })
  const [picker] = await Promise.all([page.waitForEvent('filechooser'), hasTouch ? add.tap() : add.press('Enter')])
  await picker.setFiles([fx('landscape.png'), fx('two-pages.pdf')])
  const summary = bar(page).locator('summary')
  await expect(summary).toContainText('3 files selected')
  if (hasTouch) await summary.tap()
  else await summary.press('Enter')
  const list = bar(page).getByRole('list', { name: 'Selected files' })
  await expect(list.locator('bdi')).toHaveText(['three-pages.pdf', 'landscape.png', 'two-pages.pdf'])
  const remove = list.getByRole('button', { name: 'Remove landscape.png' })
  if (hasTouch) await remove.tap()
  else await remove.press('Space')
  await expect(list.getByRole('button', { name: 'Remove two-pages.pdf' })).toBeFocused()
  await expect(suggest(page).getByRole('link', { name: 'Merge these 2 PDFs' })).toBeVisible()
  const up = list.getByRole('button', { name: 'Move two-pages.pdf up' })
  if (hasTouch) await up.tap()
  else await up.press('Enter')
  await expect(up).toBeFocused()
  await expect(up).toBeDisabled()
  await expect(list.locator('bdi')).toHaveText(['two-pages.pdf', 'three-pages.pdf'])
  await page.keyboard.press('Escape')
  await expect(summary).toBeFocused()
  await expect(list).toBeHidden()
  await page.locator('.categories a[href="#/pdf"]').click()
  await expect(page.locator('.tools h1')).toHaveText('PDF tools')
  await expect(summary.locator('bdi')).toHaveText('two-pages.pdf')
  await page.locator('.open-tools').click()
  const search = page.getByLabel('Search tools', { exact: true })
  await search.fill('Merge PDFs')
  await search.press('Enter')
  await expect(page.locator('ul.files .name')).toHaveText(['two-pages.pdf', 'three-pages.pdf'])
})

test('mixed PDFs and images open together in the selected order', async ({ page }) => {
  await page.goto('/#/')
  await homeInput(page).setInputFiles([fx('three-pages.pdf'), fx('landscape.png')])
  await expect(suggest(page).locator('.suggest-list a')).toHaveText(['Submission-ready PDF', 'PDF workflows'])
  await expect(suggest(page).locator('a[href="#/zip"]')).toHaveCount(1)
  await suggest(page).getByRole('link', { name: 'Submission-ready PDF' }).click()
  await expect(page.locator('ul.files .name')).toHaveText(['three-pages.pdf', 'landscape.png'])
  await expect(page.locator('.run-row')).toBeVisible()
})

test('Clear resets the selection; leaving home hands nothing to the next tool', async ({ page }) => {
  await page.goto('/#/')
  await homeInput(page).setInputFiles(fx('three-pages.pdf'))
  await expect(suggest(page).locator('a').first()).toBeVisible()
  await bar(page).getByRole('button', { name: 'Clear' }).click()
  await expect(homeInput(page)).toBeFocused()
  await expect(bar(page)).not.toContainText('three-pages.pdf')
  await expect(bar(page).getByText('Select files')).toBeVisible()
  await expect(bar(page).locator('.drop-hint')).toBeVisible()
  await expect(suggest(page).locator('a')).toHaveCount(0)
  await page.getByRole('link', { name: 'Merge PDFs' }).click() // a chip, after Clear
  await expect(status(page)).not.toHaveText('Loading tool…')
  await expect(page.locator('ul.files li')).toHaveCount(0)
})

test('directory search carries the chosen PDF to a tool that takes it', async ({ page }) => {
  await page.goto('/#/')
  await homeInput(page).setInputFiles(fx('three-pages.pdf'))
  await expect(suggest(page).locator('a').first()).toBeVisible()
  await page.getByRole('searchbox', { name: 'Find a tool' }).fill('compress')
  await page.locator('.tools').getByRole('link', { name: 'Compress PDF' }).click()
  await expect(page).toHaveURL(/#\/compress$/)
  await expect(page.locator('ul.files li')).toHaveCount(1)
})

test('opening a suggestion in a new tab does not hand the file to the next tool', async ({ page }) => {
  await page.goto('/#/')
  await homeInput(page).setInputFiles(fx('three-pages.pdf'))
  await suggest(page).getByText('More tools').click()
  await suggest(page).getByRole('link', { name: 'Rotate pages' }).click({ modifiers: ['ControlOrMeta'] })
  await expect(page).toHaveURL(/#\/$/)
  await page.getByRole('searchbox', { name: 'Find a tool' }).fill('images to pdf')
  await page.locator('.tools').getByRole('link', { name: 'Images to PDF' }).click()
  await page.goto('/#/merge')
  await expect(page.locator('ul.files li')).toHaveCount(0)
})

test('footer credit and links on every page', async ({ page }) => {
  for (const path of ['/#/', '/#/about', '/#/merge']) {
    await page.goto(path)
    const footer = page.locator('footer')
    await expect(footer).toContainText('made by Aman Verasia · GitHub')
    for (const [name, href] of [['Aman Verasia', 'https://amanverasia.com/'], ['GitHub', 'https://github.com/amanverasia'], ['An Estudely tool', 'https://estudely.com'], ['All tools', 'https://estudely.com/tools/'], ['About Estudely', 'https://estudely.com/about/']] as const) {
      const a = footer.getByRole('link', { name })
      await expect(a).toHaveAttribute('href', href)
      await expect(a).toHaveAttribute('target', '_blank')
      await expect(a).toHaveAttribute('rel', 'noopener noreferrer')
    }
    await expect(footer.getByRole('link', { name: 'about & privacy' })).toHaveAttribute('href', '#/about')
    await expect(page.locator('header a[href*="estudely.com"]')).toHaveCount(0)
    await expect(page.locator('h1')).toHaveCount(1)
  }
})

test('the home flow makes no cross-origin requests and no CSP violations', async ({ page, baseURL }) => {
  const csp = await cspViolations(page)
  const net = watchNetwork(page)
  await page.goto('/#/')
  await homeInput(page).setInputFiles(fx('three-pages.pdf'))
  await suggest(page).getByText('More tools').click()
  await suggest(page).getByRole('link', { name: 'Rotate pages' }).click()
  await expect(page.locator('ul.files li')).toHaveCount(1)
  await expect(page.locator('.run-row')).toBeVisible()
  const origin = new URL(baseURL!).origin
  expect(net.requests.length).toBeGreaterThan(3)
  for (const r of net.requests) {
    expect(new URL(r.url).origin, r.url).toBe(origin)
    expect(['GET', 'HEAD']).toContain(r.method)
    expect(r.postData).toBeNull()
  }
  await expectInjectionBlocked(net)
  expect(await csp.violations()).toEqual([])
  expect(csp.consoleProblems).toEqual([])
  expect(csp.pageErrors).toEqual([])
})

test.describe('accessibility and layout', () => {
  test.beforeEach(async ({ page }) => { await page.addInitScript({ path: AXE }) })
  for (const theme of ['light', 'dark'] as const) {
    for (const width of [1280, 360]) {
      test(`axe: home at ${width}px has no serious/critical issues (${theme})`, async ({ page }) => {
        await page.setViewportSize({ width, height: 800 })
        await page.goto('/#/')
        await expect(page.locator('a.chip').first()).toBeVisible()
        await page.evaluate(t => { document.documentElement.dataset.theme = t }, theme)
        expect(await serious(page), 'empty').toEqual([])
        await homeInput(page).setInputFiles(fx('three-pages.pdf'))
        await expect(suggest(page).locator('a').first()).toBeVisible()
        expect(await serious(page), 'with suggestions').toEqual([])
      })
    }
  }
  test('no horizontal scroll at 320px', async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 700 })
    await page.goto('/#/')
    await expect(page.locator('a.chip').first()).toBeVisible()
    const fits = () => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)
    expect(await fits()).toBe(true)
    const name = `${'long-name-'.repeat(10)}.pdf`
    await homeInput(page).setInputFiles([
      { name, mimeType: 'application/pdf', buffer: Buffer.from('%PDF') },
      { name: 'notes.txt', mimeType: 'text/plain', buffer: Buffer.from('abc') },
    ])
    await expect(bar(page)).toContainText('2 files selected · 7 B')
    await expect(suggest(page).locator('a').first()).toBeVisible()
    expect(await fits()).toBe(true)
    await bar(page).locator('summary').click()
    const list = bar(page).getByRole('list', { name: 'Selected files' })
    await expect(list.locator('bdi')).toHaveText([name, 'notes.txt'])
    expect(await list.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true)
    expect(await bar(page).locator('button:visible, summary, .drop-home strong').evaluateAll(controls =>
      controls.every(el => el.getBoundingClientRect().width >= 44 && el.getBoundingClientRect().height >= 44))).toBe(true)
    expect(await fits()).toBe(true)
    expect(await serious(page), 'expanded selection').toEqual([])
    await list.getByRole('button', { name: 'Remove notes.txt' }).click()
    await expect(bar(page).getByRole('button', { name: 'Clear' })).toBeFocused()
    await expect(bar(page)).toContainText('1 file selected · 4 B')
    expect(await fits()).toBe(true)
  })
})
