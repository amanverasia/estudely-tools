import { join } from 'node:path'
import { expect, test, type Page } from '@playwright/test'
import { choose, cspViolations, expectInjectionBlocked, fx, LEAK_MARKER, openTool, run, runButton, selectFiles, status, watchNetwork } from './helpers'

const workspace = (page: Page) => page.getByRole('dialog', { name: 'Task workspace' })
const trigger = (page: Page) => page.getByRole('button', { name: /^Workspace \(\d+\)$/ })
const keep = (page: Page) => page.getByRole('button', { name: 'Keep in workspace', exact: true })
const input = (page: Page) => page.getByLabel('Input text', { exact: true })
const source = `MiXeD <img src="/${LEAK_MARKER}">`

async function textFile(page: Page) {
  await openTool(page, 'case')
  await page.locator('.drop input').setInputFiles({
    name: `${LEAK_MARKER}-${'a'.repeat(90)}.txt`, mimeType: 'text/plain', buffer: Buffer.from(source),
  })
  await expect(input(page)).toHaveValue(source)
  await run(page)
  await expect(trigger(page)).toHaveCount(0)
  await keep(page).press('Enter')
  await expect(workspace(page).getByRole('button', { name: 'Close' })).toBeFocused()
}

async function branch(page: Page, id: string, dirty = true) {
  const dialog = workspace(page)
  const link = dialog.locator(`.use-in a[href="#/${id}"]`)
  if (!await link.isVisible()) await dialog.locator('.use-in summary').click()
  if (dirty) page.once('dialog', d => void d.accept())
  await link.press('Enter')
  await expect(page).toHaveURL(new RegExp(`#/${id}$`))
  await expect(dialog).toHaveCount(0)
}

async function end(page: Page) {
  page.once('dialog', d => void d.accept())
  await workspace(page).getByRole('button', { name: 'Clear all' }).click()
  await expect(status(page)).toContainText('Cleared')
  await expect(trigger(page)).toHaveCount(0)
  await expect(page.locator('ul.files li, .results, a[href^="blob:"], img[src^="blob:"]')).toHaveCount(0)
  await expect(page.locator('body')).not.toContainText(LEAK_MARKER)
}

test('keep, compare repeated runs, remove one and branch from a result and the original at 320px @mobile', async ({ page, baseURL }) => {
  const net = watchNetwork(page), csp = await cspViolations(page)
  await page.setViewportSize({ width: 320, height: 740 })
  await textFile(page)
  const dialog = workspace(page)
  const checks = dialog.getByRole('checkbox')
  await expect(checks).toHaveCount(2)
  await dialog.getByRole('button', { name: 'Preview' }).press('Enter')
  await expect(dialog.locator('pre')).toHaveText(source.toUpperCase())
  await checks.first().press('Space')
  await dialog.getByRole('button', { name: 'Compare' }).press('Enter')
  await expect(dialog.locator('pre')).toHaveText([source, source.toUpperCase()])
  await expect(dialog).toContainText('First difference: byte 2')
  await expect(dialog.locator('img, iframe, object')).toHaveCount(0)
  expect(await dialog.evaluate(el => el.scrollWidth <= el.clientWidth &&
    document.documentElement.scrollWidth <= innerWidth &&
    [...el.querySelectorAll('button, .choice, a')].every(node => {
      const { height, width } = node.getBoundingClientRect()
      return !height || (height >= 44 && width >= 44)
    }))).toBe(true)
  await page.keyboard.press('Escape')
  await expect(keep(page)).toBeFocused()
  await choose(page, 'Convert to', 'Lowercase')
  await run(page)
  await keep(page).click()
  await expect(checks).toHaveCount(3)
  await expect(checks.last()).toBeChecked()
  await dialog.getByRole('button', { name: /Remove case\.txt \(file 2\)/ }).click()
  await expect(checks).toHaveCount(2)
  await expect(dialog.getByRole('button', { name: /Remove case\.txt/ })).toBeFocused()
  page.once('dialog', d => void d.dismiss())
  await dialog.getByRole('link', { name: 'Clean whitespace' }).click()
  await expect(dialog).toBeVisible()
  await branch(page, 'whitespace')
  await expect(input(page)).toHaveValue(source.toLowerCase())
  await trigger(page).click()
  await checks.last().uncheck()
  await checks.first().check()
  await branch(page, 'word-count')
  await expect(input(page)).toHaveValue(source)
  await trigger(page).click()
  await end(page)
  await expect(input(page)).toHaveValue('')
  for (const request of net.requests) {
    expect(new URL(request.url).origin).toBe(new URL(baseURL!).origin)
    expect(['GET', 'HEAD']).toContain(request.method)
    expect(request.postData).toBeNull()
  }
  expect(JSON.stringify([net.requests, net.pageUrls, page.url()]).toLowerCase()).not.toContain(LEAK_MARKER.toLowerCase())
  await expectInjectionBlocked(net)
  expect(await csp.violations()).toEqual([])
  expect(csp.consoleProblems).toEqual([])
  expect(csp.pageErrors).toEqual([])
  expect(await page.evaluate(async () => [
    ...Object.keys(localStorage).filter(k => k !== 'theme'), ...Object.keys(sessionStorage),
    ...await caches.keys(), ...await navigator.serviceWorker.getRegistrations(),
    ...(typeof indexedDB.databases === 'function' ? await indexedDB.databases() : []),
  ])).toEqual([])
  net.stop()
})

test('Clear all during a checksum aborts the read and ignores a late completion', async ({ page }) => {
  await openTool(page, 'checksum')
  await selectFiles(page, [fx(`${LEAK_MARKER}.png`)])
  await run(page)
  await keep(page).click()
  await workspace(page).getByRole('button', { name: 'Close' }).click()
  await page.evaluate(() => {
    File.prototype.arrayBuffer = () => new Promise(resolve => {
      document.addEventListener('complete-read', () => resolve(new ArrayBuffer(1)), { once: true })
    })
  })
  await runButton(page).click()
  await expect(status(page)).toHaveAttribute('data-state', 'busy')
  await trigger(page).click()
  page.once('dialog', d => void d.dismiss())
  await workspace(page).getByRole('button', { name: 'Clear all' }).click()
  await expect(status(page)).toHaveAttribute('data-state', 'busy')
  await end(page)
  await page.evaluate(() => document.dispatchEvent(new Event('complete-read')))
  await expect(runButton(page)).toBeDisabled()
  await expect(page.locator('.results')).toHaveCount(0)
  await expect(status(page)).toContainText('Cleared')
})

test('PDF previews are keyboard accessible and Clear all can stop a worker mid-run', async ({ page }) => {
  await page.addInitScript({ path: join(import.meta.dirname, '..', 'node_modules', 'axe-core', 'axe.min.js') })
  await openTool(page, 'rotate')
  await selectFiles(page, [fx(`${LEAK_MARKER}.pdf`)])
  await run(page)
  await keep(page).press('Enter')
  const dialog = workspace(page)
  await dialog.getByRole('checkbox').first().press('Space')
  await dialog.getByRole('button', { name: 'Compare' }).press('Enter')
  await expect(dialog.locator('canvas')).toHaveCount(2)
  await expect(dialog).toContainText('First difference:')
  expect(await page.evaluate(async () => {
    const { axe } = window as unknown as { axe: { run(): Promise<{ violations: { impact: string; id: string }[] }> } }
    return (await axe.run()).violations.filter(v => ['serious', 'critical'].includes(v.impact)).map(v => v.id)
  })).toEqual([])
  await page.keyboard.press('Escape')
  await expect(page.locator('.workspace canvas')).toHaveCount(0)
  // All three clicks occur in one task, before the worker can reply.
  page.once('dialog', d => void d.accept())
  const busy = await page.evaluate(() => {
    document.querySelector<HTMLButtonElement>('.run-row button.primary')!.click()
    const state = document.querySelector<HTMLElement>('p.status')!.dataset.state
    document.querySelector<HTMLButtonElement>('.workspace-bar button')!.click()
    document.querySelector<HTMLButtonElement>('.workspace-end button')!.click()
    return state
  })
  expect(busy).toBe('busy')
  await expect(status(page)).toContainText('Cleared')
  await expect(page.locator('.workspace canvas, ul.files li, .results, a[href^="blob:"]')).toHaveCount(0)
  await expect(trigger(page)).toHaveCount(0)
})

test('tool Clear preserves a branch through Home; another tab and a reload start empty', async ({ page, context }) => {
  await textFile(page)
  await page.keyboard.press('Escape')
  page.once('dialog', d => void d.accept())
  await page.getByRole('button', { name: 'Clear', exact: true }).click()
  await expect(status(page)).toContainText('Cleared. Files kept in the workspace are still available.')
  await page.locator('.brand').click()
  await expect(page.locator('.prompt-drop')).toBeVisible()
  await page.locator('.paste-toggle').click()
  await page.locator('#paste-text').fill('Unsaved Home draft')
  await trigger(page).click()
  page.once('dialog', d => void d.dismiss())
  await workspace(page).locator('a[href="#/word-count"]').click()
  await expect(workspace(page)).toBeVisible()
  await expect(page.locator('#paste-text')).toHaveValue('Unsaved Home draft')
  await branch(page, 'word-count')
  await expect(input(page)).toHaveValue(source.toUpperCase())
  await page.getByRole('button', { name: 'Clear', exact: true }).click()
  await expect(input(page)).toHaveValue('')
  await expect(trigger(page)).toBeVisible()
  const other = await context.newPage()
  await openTool(other, 'word-count')
  await expect(trigger(other)).toHaveCount(0)
  await expect(input(other)).toHaveValue('')
  await other.close()
  expect(await page.evaluate(() => window.dispatchEvent(new Event('beforeunload', { cancelable: true })))).toBe(false)
  page.once('dialog', d => void d.accept())
  await page.reload()
  await expect(input(page)).toHaveValue('')
  await expect(trigger(page)).toHaveCount(0)
  await expect(page.locator('body')).not.toContainText(LEAK_MARKER)
  expect(await page.evaluate(() => window.dispatchEvent(new Event('beforeunload', { cancelable: true })))).toBe(true)
})
