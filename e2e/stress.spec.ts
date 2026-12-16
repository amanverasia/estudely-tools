import { test, expect, type Page } from '@playwright/test'
import { appendFileSync, existsSync, mkdirSync, statSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { choose, downloadResults, fx, openTool, selectFiles, status } from './helpers'
import { sampleMemory } from './mem'

// Opt-in stress runs (issue #9): large, image-heavy synthetic PDFs. They are
// tagged @stress and skipped unless STRESS=1 (npm run e2e:stress), and need
// `node scripts/make-stress-fixtures.mjs` first. Each test records wall time
// and sampled peak memory to test-results/stress.jsonl. Numbers describe this
// machine and this build only; they are not limits.
test.describe.configure({ mode: 'serial' })
test.setTimeout(15 * 60_000)

const here = dirname(fileURLToPath(import.meta.url))
const big = (n: string) => join(here, 'fixtures-stress', n)
const resultsFile = join(here, '..', 'test-results', 'stress.jsonl')

async function measure<T>(name: string, projectName: string, inputMiB: number, fn: () => Promise<T>) {
  const mem = sampleMemory()
  const t0 = Date.now()
  let result: T
  try { result = await fn() } finally {
    const peakMiB = mem.stop()
    const rec = { op: name, project: projectName, inputMiB: Math.round(inputMiB), ms: Date.now() - t0, peakMiB }
    console.log('STRESS', JSON.stringify(rec))
    mkdirSync(dirname(resultsFile), { recursive: true })
    appendFileSync(resultsFile, JSON.stringify(rec) + '\n')
  }
  return result
}
const mib = (p: string) => statSync(p).size / 1048576

test.beforeEach(() => {
  test.skip(!existsSync(big('stress-image-30mb.pdf')), 'run node scripts/make-stress-fixtures.mjs first')
})

const largeFileWarning = (page: Page) => page.locator('p.notice').filter({ hasText: /browser’s memory.*fewer files or pages/ })

async function runAndWait(page: Page) {
  await page.locator('button.primary').click()
  const results = page.locator('section.results')
  const err = page.locator('p.status[data-state=error]')
  await expect(results.or(err)).toBeVisible({ timeout: 10 * 60_000 })
  if (await err.isVisible()) throw new Error(`tool reported an error: ${await err.textContent()}`)
}

test('@stress merge two 120 MB image PDFs', async ({ page }, info) => {
  const files = [big('stress-image-120mb.pdf'), big('stress-image-120mb.pdf')]
  await openTool(page, 'merge')
  await measure('merge 2 x 120 MB (240 MB in)', info.project.name, mib(files[0]!) * 2, async () => {
    await selectFiles(page, files)
    await expect(largeFileWarning(page)).toBeVisible()
    await runAndWait(page)
    await downloadResults(page)
  })
})

test('@stress split a 120 MB image PDF every 10 pages', async ({ page }, info) => {
  const f = big('stress-image-120mb.pdf')
  await openTool(page, 'split')
  await measure('split 120 MB, every 10 pages', info.project.name, mib(f), async () => {
    await selectFiles(page, [f])
    await choose(page, 'Split', 'Every N pages')
    await page.getByLabel('Pages per file').fill('10')
    await runAndWait(page)
    await downloadResults(page)
  })
})

test('@stress protect a 120 MB image PDF', async ({ page }, info) => {
  const f = big('stress-image-120mb.pdf')
  await openTool(page, 'protect')
  await measure('protect 120 MB (AES-256)', info.project.name, mib(f), async () => {
    await selectFiles(page, [f])
    await page.getByLabel('Password', { exact: true }).fill('stress-test-pw')
    await page.getByLabel('Confirm password').fill('stress-test-pw')
    await runAndWait(page)
    await downloadResults(page)
  })
})

test('@stress PDF to images, pages 1-5 of a 120 MB image PDF at 150 dpi', async ({ page }, info) => {
  const f = big('stress-image-120mb.pdf')
  await openTool(page, 'pdf-to-images')
  await measure('pdf-to-images 120 MB, 5 pages, 150 dpi', info.project.name, mib(f), async () => {
    await selectFiles(page, [f])
    await page.getByLabel('Pages', { exact: true }).fill('1-5')
    await runAndWait(page)
    await downloadResults(page)
  })
})

test('@stress 250 MB selection shows the large-file warning and still rotates', async ({ page }, info) => {
  const f = big('stress-image-250mb.pdf')
  await openTool(page, 'rotate')
  await measure('rotate 250 MB', info.project.name, mib(f), async () => {
    await selectFiles(page, [f])
    await expect(largeFileWarning(page)).toBeVisible()
    await runAndWait(page)
    await downloadResults(page)
  })
})

test('@stress control: small file shows no large-file warning', async ({ page }) => {
  await openTool(page, 'rotate')
  await selectFiles(page, [fx('three-pages.pdf')])
  await expect(largeFileWarning(page)).toHaveCount(0)
  await expect(status(page)).not.toHaveAttribute('data-state', 'error')
})
