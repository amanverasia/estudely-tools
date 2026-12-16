import { expect, test, type Page } from '@playwright/test'
import { PDFDocument } from 'pdf-lib'
import { cspViolations, expectInjectionBlocked, fx, LEAK_MARKER, LEAK_PASSWORD, openTool, readZip, run, runAndDownload, selectFiles, status, watchNetwork } from './helpers'

const retry = (page: Page) => page.getByRole('button', { name: 'Retry failed items', exact: true })
const links = (page: Page) => page.locator('.results a.download')

async function clear(page: Page) {
  page.once('dialog', d => void d.accept())
  await page.getByRole('button', { name: 'Clear', exact: true }).click()
  await expect(status(page)).toContainText('Cleared.')
  await expect(page.locator('ul.files li, a[href^="blob:"]')).toHaveCount(0)
  await expect(retry(page)).toBeHidden()
}

async function selectedZip(page: Page) {
  const [download] = await Promise.all([
    page.waitForEvent('download'),
    page.getByRole('button', { name: 'Download selected (.zip)' }).click(),
  ])
  return readZip(await download.path())
}

test('retry only the failed PDF with a fresh password, preserving edits and rebuilding the selected ZIP @mobile', async ({ page, baseURL }) => {
  const csp = await cspViolations(page)
  const net = watchNetwork(page)
  const other = `${LEAK_MARKER}-other`
  // Give the middle input a different password using the real tools.
  await openTool(page, 'protect')
  await selectFiles(page, [fx(`${LEAK_MARKER}.pdf`)])
  await page.getByLabel('Password', { exact: true }).fill(other)
  await page.getByLabel('Confirm password').fill(other)
  const middle = await runAndDownload(page)
  await clear(page)

  await openTool(page, 'unlock')
  await expect(page.locator('h1')).toHaveText('Remove password')
  await selectFiles(page, [fx('encrypted.pdf'), middle.path, fx('encrypted-classic.pdf')])
  const password = page.getByLabel('Password', { exact: true })
  const downloads: string[] = []
  page.on('download', d => downloads.push(d.suggestedFilename()))
  await password.fill(LEAK_PASSWORD)
  await run(page)
  await expect(links(page)).toHaveText(['encrypted-unlocked.pdf', 'encrypted-classic-unlocked.pdf'])
  await expect(page.locator('.results .notice')).toContainText('File 2:')
  await expect(page.locator('.results .notice')).not.toContainText(LEAK_MARKER)
  await expect(password).toHaveValue('')
  await expect(retry(page)).toBeEnabled()
  expect(await retry(page).evaluate(button => button.getBoundingClientRect().height)).toBeGreaterThanOrEqual(44)
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)

  await page.getByRole('button', { name: 'Rename encrypted-unlocked.pdf' }).click()
  await page.getByRole('textbox', { name: 'File name' }).fill('kept')
  await page.getByRole('button', { name: 'Apply', exact: true }).click()
  await page.getByRole('checkbox', { name: 'Select encrypted-classic-unlocked.pdf' }).uncheck()
  const before = await selectedZip(page)
  expect(Object.keys(before)).toEqual(['kept.pdf'])

  await retry(page).click()
  await expect(status(page)).toContainText('Re-enter')
  await expect(password).toBeFocused()
  await password.fill(`${LEAK_MARKER}-wrong`)
  await retry(page).click()
  await expect(status(page)).toHaveAttribute('data-state', 'done')
  await expect(links(page)).toHaveText(['kept.pdf', 'encrypted-classic-unlocked.pdf'])
  await expect(page.locator('.results .notice')).toContainText("File 2: That password didn't open")
  await expect(password).toHaveValue('')

  // Cancel in the same task that starts the worker, independent of its speed.
  await password.fill(other)
  await retry(page).evaluate(button => {
    if (!(button instanceof HTMLButtonElement)) throw new Error('Missing retry button')
    button.click()
    const cancel = [...document.querySelectorAll<HTMLButtonElement>('.run-row button')].find(b => b.textContent === 'Cancel')
    if (!cancel || cancel.hidden) throw new Error('Missing Cancel')
    cancel.click()
  })
  await expect(status(page)).toHaveText('Cancelled.')
  await expect(password).toHaveValue('')
  await expect(links(page)).toHaveText(['kept.pdf', 'encrypted-classic-unlocked.pdf'])
  await password.fill(other)
  await retry(page).press('Enter')
  const recovered = `${LEAK_MARKER}-protected-unlocked.pdf`
  await expect(links(page)).toHaveText(['kept.pdf', recovered, 'encrypted-classic-unlocked.pdf'])
  await expect(password).toHaveValue('')
  await expect(retry(page)).toBeHidden()
  await expect(page.locator('.results .notice')).toHaveCount(0)
  await expect(page.locator('.result-batch')).toContainText('2 of 3 selected')
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
  const after = await selectedZip(page)
  expect(downloads).toEqual(['esdy-unlock.zip', 'esdy-unlock.zip'])
  expect(Object.keys(after)).toEqual(['kept.pdf', recovered])
  expect(after['kept.pdf']).toEqual(before['kept.pdf'])
  expect((await PDFDocument.load(after[recovered]!)).getPageCount()).toBe(3)
  await clear(page)
  await expect(page.locator('body')).not.toContainText(LEAK_MARKER)
  for (const request of net.requests) {
    expect(new URL(request.url).origin).toBe(new URL(baseURL!).origin)
    expect(['GET', 'HEAD']).toContain(request.method)
    expect(request.postData).toBeNull()
  }
  expect(JSON.stringify([net.requests, net.pageUrls, page.url()])).not.toContain(LEAK_MARKER)
  await expectInjectionBlocked(net)
  net.stop()
  expect(await csp.violations()).toEqual([])
  expect(csp.consoleProblems).toEqual([])
  expect(csp.pageErrors).toEqual([])
})

test('changing settings requires a fresh batch, and Clear forgets a partial run at 320px', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 700 })
  await openTool(page, 'rotate')
  await selectFiles(page, [fx('three-pages.pdf'), fx('two-pages.pdf')])
  const pages = page.getByRole('textbox', { name: 'Pages', exact: true })
  await pages.fill('3')
  await run(page)
  await expect(retry(page)).toBeVisible()
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
  await pages.fill('all')
  await expect(retry(page)).toBeHidden()
  await expect(status(page)).toContainText('Settings changed')
  await expect(links(page)).toHaveCount(1)
  await run(page)
  await expect(links(page)).toHaveCount(2)
  await pages.fill('3')
  await run(page)
  await expect(retry(page)).toBeEnabled()
  await clear(page)
})
