import { test, expect, type Page } from '@playwright/test'
import { choose, fx, LEAK_MARKER, openTool, readZip, run, runAndDownload, selectFiles, status, watchNetwork } from './helpers'
import { readFileSync } from 'node:fs'

// Leaving a tool, dropping files outside the dashed box, and the notices link.

async function dropOn(page: Page, selector: string, path: string, name = 'dropped.pdf') {
  const bytes = [...readFileSync(path)]
  await page.evaluate(({ selector, bytes, name }) => {
    const dt = new DataTransfer()
    dt.items.add(new File([new Uint8Array(bytes)], name, { type: 'application/pdf' }))
    for (const type of ['dragover', 'drop']) document.querySelector(selector)!.dispatchEvent(new DragEvent(type, { bubbles: true, cancelable: true, dataTransfer: dt }))
  }, { selector, bytes, name })
}

test('PDFs dropped on the heading or a selected name are added once without replacing the page', async ({ page }) => {
  await openTool(page, 'merge')
  await selectFiles(page, [fx('two-pages.pdf')])
  await expect(page.locator('.run-row')).toBeHidden()
  await page.evaluate(() => { (window as unknown as { __kept: boolean }).__kept = true })
  await dropOn(page, 'main h1', fx('three-pages.pdf'))
  await expect(page.locator('ul.files li')).toHaveCount(2)
  await expect(page.locator('.run-row')).toBeVisible()
  await dropOn(page, 'ul.files li .name', fx('two-pages.pdf'), 'last.pdf')
  await expect(page.locator('ul.files .name')).toHaveText(['two-pages.pdf', 'dropped.pdf', 'last.pdf'])
  await expect(page.locator('ul.files .meta')).toHaveText([/2 pages$/, /3 pages$/, /2 pages$/])
  expect(await page.evaluate(() => (window as unknown as { __kept?: boolean }).__kept)).toBe(true) // same document, no navigation
})

test('ZIP accepts drops on rows and their children, respects the run lock and preserves drag order', async ({ page }) => {
  await openTool(page, 'zip')
  await selectFiles(page, [fx('two-pages.pdf')])
  await dropOn(page, 'ul.files li', fx('three-pages.pdf'), 'row.pdf')
  await dropOn(page, 'ul.files li .name', fx('two-pages.pdf'), 'nested.pdf')
  const list = page.locator('ul.files')
  const names = list.locator('.name')
  await expect(names).toHaveText(['two-pages.pdf', 'row.pdf', 'nested.pdf'])
  // Dispatch in the same turn as Run, before the first archive read can finish.
  const locked = await list.evaluate(ul => {
    document.querySelector<HTMLButtonElement>('.run-row .primary')!.click()
    const busy = ul.getAttribute('aria-busy') === 'true' && !ul.querySelector('button:enabled, [draggable=true]')
    const dataTransfer = new DataTransfer()
    dataTransfer.items.add(new File(['locked'], 'locked.txt'))
    const drop = new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer })
    ul.querySelector('.meta')!.dispatchEvent(drop)
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }))
    return { busy, handled: drop.defaultPrevented }
  })
  expect(locked).toEqual({ busy: true, handled: true })
  await expect(status(page)).toHaveText('Cancelled.')
  await expect(list).toHaveAttribute('aria-busy', 'false')
  await list.evaluate(ul => {
    const from = ul.firstElementChild!, to = ul.lastElementChild!.querySelector('.name')!
    const dataTransfer = new DataTransfer()
    const fire = (target: Element, type: string) => target.dispatchEvent(new DragEvent(type, { bubbles: true, cancelable: true, dataTransfer }))
    fire(from, 'dragstart'); fire(to, 'dragover'); fire(to, 'drop'); fire(from, 'dragend')
  })
  const order = ['row.pdf', 'nested.pdf', 'two-pages.pdf']
  await expect(names).toHaveText(order)
  const archive = readZip((await runAndDownload(page)).path)
  expect(Object.keys(archive)).toEqual(order)
  expect(archive['row.pdf']).toEqual(new Uint8Array(readFileSync(fx('three-pages.pdf'))))
})

test('a file dropped on a Reorder thumbnail replaces the document and retires its previous download', async ({ page }) => {
  await openTool(page, 'reorder')
  await selectFiles(page, [fx('three-pages.pdf')])
  await expect(page.locator('ul.page-grid li img').first()).toBeVisible()
  await run(page)
  await expect(page.locator('.results a.download')).toBeVisible()
  await dropOn(page, 'ul.page-grid li img', fx('two-pages.pdf'))
  await expect(page.locator('ul.files .name')).toHaveText(['dropped.pdf'])
  await expect(page.locator('ul.page-grid li')).toHaveCount(2)
  await expect(status(page)).toContainText('the previous one was replaced')
  await expect(page.locator('.results a.download')).toHaveCount(0)
  await page.getByRole('button', { name: 'Remove dropped.pdf' }).click()
  await expect(page.locator('.drop input')).toBeFocused()
})

test('leaving a tool that holds files asks first; staying keeps them', async ({ page }) => {
  await openTool(page, 'merge')
  await selectFiles(page, [fx('two-pages.pdf')])
  const seen: string[] = []
  page.once('dialog', d => { seen.push(d.message()); void d.dismiss() })
  await page.getByRole('link', { name: 'about & privacy' }).click()
  await expect(page).toHaveURL(/#\/merge$/)
  await expect(page.locator('ul.files li')).toHaveCount(1)
  expect(seen[0]).toMatch(/stay only in this tab/)
  expect(seen[0]).not.toMatch(/two-pages/) // never names a file
  page.once('dialog', d => { void d.accept() })
  await page.getByRole('link', { name: 'about & privacy' }).click()
  await expect(page).toHaveURL(/#\/about$/)
})

test('with nothing selected, leaving a tool does not ask', async ({ page }) => {
  await openTool(page, 'merge')
  page.on('dialog', () => { throw new Error('unexpected dialog') })
  await page.getByRole('link', { name: 'about & privacy' }).click()
  await expect(page).toHaveURL(/#\/about$/)
})

test('declining Back or Forward restores the same live task; accepting leaves it once', async ({ page }) => {
  await page.goto('/#/merge')
  await page.locator('.open-tools').click()
  await page.locator('.commands [data-tool=case]').click()
  const input = page.getByLabel('Input text')
  await input.fill(LEAK_MARKER)
  await run(page)
  const link = page.locator('.results a.download')
  const original = await link.getAttribute('href')
  const prompts: string[] = []
  let accept = false
  page.on('dialog', d => {
    prompts.push(d.message())
    void (accept ? d.accept() : d.dismiss())
  })
  await page.goBack()
  await expect.poll(() => prompts.length).toBe(1)
  await expect(page).toHaveURL(/#\/case$/)
  await expect(input).toHaveValue(LEAK_MARKER)
  await expect(link).toHaveAttribute('href', original!)
  expect(await page.evaluate(() => JSON.stringify(history.state))).not.toContain(LEAK_MARKER)
  accept = true
  await page.goBack()
  await expect(page.locator('main h1')).toHaveText('Merge PDFs')
  await selectFiles(page, [fx('three-pages.pdf')])
  accept = false
  await page.goForward()
  await expect.poll(() => prompts.length).toBe(3)
  await expect(page).toHaveURL(/#\/merge$/)
  await expect(page.locator('.files .name')).toHaveText('three-pages.pdf')
  accept = true
  await page.goForward()
  await expect(input).toHaveValue('')
  await expect(link).toHaveCount(0)
  expect(prompts).toHaveLength(4)
  expect(prompts.join('')).not.toContain(LEAK_MARKER)
})

test('a hidden Home draft survives declined links and follows category and compatible palette links', async ({ page }) => {
  await page.goto('/#/')
  await page.locator('.paste-toggle').click()
  const draft = `${LEAK_MARKER}\nsecond line`
  await page.locator('#paste-text').fill(draft)
  await page.locator('.paste-toggle').click()
  expect(await page.evaluate(() => window.dispatchEvent(new Event('beforeunload', { cancelable: true })))).toBe(false)
  const prompts: string[] = []
  page.on('dialog', d => { prompts.push(d.message()); void d.dismiss() })
  await page.locator('.nav-about').click()
  await page.locator('.tools a[href="#/merge"]').click()
  await expect(page.locator('#paste-text')).toHaveValue(draft)
  await page.locator('.categories a[href="#/text"]').click()
  await expect(page.locator('main h1')).toHaveText('Text tools')
  await expect(page.locator('#paste-text')).toHaveValue(draft)
  await page.locator('.open-tools').click()
  await page.locator('.commands [data-tool=merge]').click()
  await expect(page.locator('dialog.commands')).toBeVisible()
  await page.locator('.commands [data-tool=case]').click()
  await expect(page.getByLabel('Input text')).toHaveValue(draft)
  expect(prompts).toHaveLength(3)
  expect(prompts.join('')).not.toContain(LEAK_MARKER)
})

test('Compare text still protects a revised draft after removing the original', async ({ page }) => {
  await openTool(page, 'text-diff')
  await page.locator('.drop input').setInputFiles({ name: 'a.txt', mimeType: 'text/plain', buffer: Buffer.from('before') })
  await expect(page.getByLabel('Input text')).toHaveValue('before')
  await page.getByLabel('Revised text').fill('after')
  await page.locator('ul.files [data-act=remove]').click()
  await expect(page.getByLabel('Input text')).toHaveValue('')
  page.once('dialog', d => void d.dismiss())
  await page.locator('.nav-about').click()
  await expect(page.getByLabel('Revised text')).toHaveValue('after')
  await page.locator('.run-row').getByText('Clear', { exact: true }).click()
  await expect(page.getByLabel('Revised text')).toHaveValue('')
  await page.locator('.nav-about').click()
  await expect(page).toHaveURL(/#\/about$/)
})

test('a replacement text file needs consent only when the draft has edits', async ({ page }) => {
  await openTool(page, 'case')
  const picker = page.locator('.drop input')
  const open = (name: string) => picker.setInputFiles({ name: `${name}.txt`, mimeType: 'text/plain', buffer: Buffer.from(name) })
  const input = page.getByLabel('Input text')
  await open('first')
  await expect(input).toHaveValue('first')
  await open('second')
  await expect(input).toHaveValue('second')
  await input.fill('edited draft')
  await run(page)
  const link = page.locator('.results a.download')
  const original = await link.getAttribute('href')
  page.once('dialog', d => void d.dismiss())
  await open('third')
  await expect(page.locator('p.status')).toHaveText('Cancelled.')
  await expect(input).toHaveValue('edited draft')
  await expect(page.locator('ul.files .name')).toHaveText('second.txt')
  await expect(link).toHaveAttribute('href', original!)
  page.once('dialog', d => void d.accept())
  await open('third')
  await expect(input).toHaveValue('third')
  await expect(link).toHaveCount(0)
})

test('the third-party notices link opens in a new tab', async ({ page }) => {
  await page.goto('/#/about')
  for (const link of await page.getByRole('link', { name: 'third-party notices' }).all()) {
    await expect(link).toHaveAttribute('target', '_blank')
    await expect(link).toHaveAttribute('rel', /noopener/)
  }
})

test('a browser that opens a result instead of saving it keeps the tool tab @mobile', async ({ page, context }) => {
  // Model an ignored `download` with a viewable Blob. A PDF viewer isn't
  // available in every headless engine. Real iPhone Share/Save needs #62.
  await openTool(page, 'pdf-to-text')
  await selectFiles(page, [fx('three-pages.pdf')])
  await run(page)
  const link = page.locator('.results a.download')
  const url = await link.getAttribute('href')
  await link.evaluate(a => a.removeAttribute('download'))
  const [viewer] = await Promise.all([context.waitForEvent('page'), link.click()])
  await expect(viewer.locator('body')).toContainText('Page 3')
  expect(await viewer.evaluate(() => window.opener === null)).toBe(true)
  await viewer.close()
  await expect(page).toHaveURL(/#\/pdf-to-text$/)
  await expect(page.locator('ul.files li')).toHaveCount(1)
  await expect(link).toHaveAttribute('href', url!)
})

test('a multi-part ZIP can be saved again without losing the split results @mobile', async ({ page }) => {
  await openTool(page, 'split')
  await selectFiles(page, [fx('big-100p.pdf')])
  await choose(page, 'Split', 'Every N pages')
  await page.getByLabel('Pages per file').fill('3')
  const out = await runAndDownload(page)
  expect(Object.keys(readZip(out.path))).toHaveLength(34)
  const [again] = await Promise.all([
    page.waitForEvent('download'),
    page.getByRole('button', { name: 'Save the zip' }).click(),
  ])
  expect(again.suggestedFilename()).toBe(out.name)
  expect(await again.failure()).toBeNull()
  await expect(page).toHaveURL(/#\/split$/)
  await expect(page.locator('.results a.download')).toHaveCount(34)
})

test('a result can be used in another tool without downloading it', async ({ page }) => {
  await openTool(page, 'rotate')
  await selectFiles(page, [fx('three-pages.pdf')])
  await runAndDownload(page)
  page.on('dialog', () => { throw new Error('leaving with a handoff must not ask') })
  await page.locator('.use-in').getByRole('link', { name: 'Compress PDF' }).press('Enter')
  await expect(page).toHaveURL(/#\/compress$/)
  await expect(page.locator('ul.files li')).toHaveCount(1)
  await expect(page.locator('ul.files')).toContainText('three-pages-rotated.pdf')
})

test('renaming and selecting split results updates both a previously saved ZIP and the next tool @mobile', async ({ page }) => {
  const net = watchNetwork(page)
  await openTool(page, 'split')
  await selectFiles(page, [fx('three-pages.pdf')])
  const original = readZip((await runAndDownload(page)).path)
  const [first, second, last] = Object.keys(original)
  const results = page.locator('.results')
  await results.getByRole('button', { name: `Rename ${first}` }).click()
  const name = results.getByRole('textbox', { name: 'File name' })
  await name.fill(LEAK_MARKER)
  await name.press('Enter')
  await expect(results.getByRole('link', { name: `${LEAK_MARKER}.pdf` })).toHaveAttribute('download', `${LEAK_MARKER}.pdf`)
  await results.getByRole('checkbox', { name: `Select ${second}` }).uncheck()
  await expect(results.locator('.result-batch')).toContainText('2 of 3 selected')
  const [download] = await Promise.all([
    page.waitForEvent('download'),
    results.getByRole('button', { name: 'Download selected (.zip)' }).click(),
  ])
  const updated = readZip(await download.path())
  expect(Object.keys(updated)).toEqual([`${LEAK_MARKER}.pdf`, last])
  expect(updated[`${LEAK_MARKER}.pdf`]).toEqual(original[first!])
  expect(updated[last!]).toEqual(original[last!])
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
  await results.getByRole('link', { name: 'Merge PDFs' }).click()
  await expect(page.locator('ul.files .name')).toHaveText([`${LEAK_MARKER}.pdf`, last!])
  expect(JSON.stringify([net.requests, net.pageUrls, page.url()])).not.toContain(LEAK_MARKER)
  net.stop()
})

test('Quick picks opens the full directory, an unknown address lists every tool, and #/Merge/ opens Merge', async ({ page }) => {
  await page.goto('/#/')
  await expect(page.locator('.tools a.chip')).toHaveText(['Application photo', 'Merge PDFs', 'Image to text', 'Create ZIP'])
  await page.locator('.more-categories summary').click()
  await page.locator('.categories a[href="#/all"]').click()
  await expect(page).toHaveURL(/#\/all$/)
  await expect(page.getByRole('heading', { level: 1, name: 'All tools' })).toBeVisible()
  await expect(page.getByRole('heading', { level: 2 })).toHaveText([
    'PDF / Organise', 'PDF / Convert', 'PDF / Edit', 'PDF / Secure', 'Images & audio', 'Applications & exams', 'Text', 'Files & archives', 'QR codes', 'Data, tables & finance',
  ])
  await page.locator('.categories a[href="#/pdf"]').click()
  await expect(page.locator('.tools a.chip:visible')).toHaveCount(45)
  await page.goto('/#/nope')
  await expect(page.getByRole('heading', { name: 'No such tool.' })).toBeVisible()
  await expect(page.getByRole('link', { name: 'Compress PDF' })).toBeVisible()
  await page.goto('/#/Merge/')
  await expect(page.getByRole('heading', { level: 1, name: 'Merge PDFs' })).toBeVisible()
})
