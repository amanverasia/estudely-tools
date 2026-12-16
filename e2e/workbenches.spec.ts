import { readFileSync } from 'node:fs'
import { expect, type Page, test } from '@playwright/test'
import { choose, cspViolations, expectInjectionBlocked, LEAK_MARKER, openTool, run, runAndDownload, status, useResult, watchNetwork } from './helpers'

const input = (page: Page) => page.getByRole('textbox', { name: 'Input text', exact: true })
const output = (page: Page) => page.getByRole('textbox', { name: 'Result text', exact: true })
const checks = new WeakMap<Page, () => Promise<void>>()

test.beforeEach(async ({ page, baseURL }) => {
  const net = watchNetwork(page), csp = await cspViolations(page)
  let logged = false
  page.on('console', message => { if (message.text().includes(LEAK_MARKER)) logged = true })
  checks.set(page, async () => {
    expect(logged).toBe(false)
    expect(net.requests.length).toBeGreaterThan(0)
    for (const request of net.requests) {
      expect(new URL(request.url).origin).toBe(new URL(baseURL!).origin)
      expect(['GET', 'HEAD']).toContain(request.method)
      expect(request.postData).toBeNull()
      expect(JSON.stringify(request)).not.toContain(LEAK_MARKER)
    }
    expect([...net.pageUrls, page.url()].join('\n')).not.toContain(LEAK_MARKER)
    await expectInjectionBlocked(net)
    expect(await csp.violations()).toEqual([])
    expect(csp.consoleProblems).toEqual([])
    expect(csp.pageErrors).toEqual([])
    expect(await page.evaluate(async () => [
      ...Object.keys(localStorage).filter(key => key !== 'theme'), ...Object.keys(sessionStorage),
      ...await caches.keys(), ...await navigator.serviceWorker.getRegistrations(),
      ...(typeof indexedDB.databases === 'function' ? await indexedDB.databases() : []),
    ])).toEqual([])
  })
})
test.afterEach(async ({ page }) => { await checks.get(page)?.() })

test('JSON Validate rejects malformed UTF-8 but preserves valid accents and literal replacement characters', async ({ page }) => {
  await openTool(page, 'json-workbench')
  await choose(page, 'Action', 'Validate')
  const picker = page.locator('.drop input')
  const file = { name: `${LEAK_MARKER}.json`, mimeType: 'application/json' }
  await picker.setInputFiles({ ...file, buffer: Buffer.from('{"name":"café"}', 'latin1') })
  await expect(status(page)).toContainText(/UTF-8.*Text encoding/)
  await expect(status(page)).not.toContainText(LEAK_MARKER)
  await expect(input(page)).toHaveValue('')
  await expect(page.locator('.files li, .results')).toHaveCount(0)
  const json = '{"name":"café","literal":"\uFFFD"}'
  await picker.setInputFiles({ ...file, buffer: Buffer.from(`\uFEFF${json}`) })
  await expect(input(page)).toHaveValue(json)
  expect(readFileSync((await runAndDownload(page)).path, 'utf8')).toBe(json)
})

test('CSV editor rejects a non-UTF-8 Home handoff and accepts the original after explicit conversion', async ({ page }) => {
  const csv = 'name,n\ncafé,1'
  const file = { name: `${LEAK_MARKER}.csv`, mimeType: 'text/csv', buffer: Buffer.from(csv, 'latin1') }
  await page.goto('/')
  await page.locator('.drop input').setInputFiles(file)
  await page.locator('.suggest a[href="#/csv-editor"]').click()
  await expect(status(page)).toContainText(/UTF-8.*Text encoding/)
  await expect(status(page)).not.toContainText(LEAK_MARKER)
  await expect(input(page)).toHaveValue('')
  await expect(page.locator('.files li, .results')).toHaveCount(0)
  await openTool(page, 'encoding')
  await page.locator('.drop input').setInputFiles(file)
  await expect(page.getByLabel('UTF-8 or BOM', { exact: true })).toBeChecked()
  await run(page)
  await expect(status(page)).toContainText('could not be decoded')
  await choose(page, 'Read from', 'Windows-1252')
  await run(page)
  await expect(output(page)).toHaveValue(csv)
  await useResult(page, 'csv-editor')
  await expect(page.getByLabel('Row 1, column 1')).toHaveValue('café')
  expect(readFileSync((await runAndDownload(page)).path, 'utf8')).toBe('"name","n"\r\n"café","1"\r\n')
})

test('CSV editor: edit a ragged TSV by keyboard, undo, download and continue to statistics @mobile', async ({ page }) => {
  await openTool(page, 'csv-editor')
  const tsv = `Name\tTotal\tNote\r\n${LEAK_MARKER}\t-2\t"old\r\nnote"\r\nB\t8\t=1\r\n\r\nC\t4\r\n`
  await page.locator('.drop input').setInputFiles({
    name: `${LEAK_MARKER}.tsv`, mimeType: 'text/tab-separated-values', buffer: Buffer.from(tsv),
  })
  await expect(page.locator('.csv-info')).toContainText('Detected: Tab')
  await expect(page.locator('.csv-info')).toContainText('Uneven rows')
  const cell = (r: number, c: number) => page.getByRole('textbox', { name: `Row ${r}, column ${c}`, exact: true })
  const action = (name: string) => page.getByRole('button', { name, exact: true }).click()
  await expect(cell(1, 3)).toHaveValue('old\nnote')
  await page.getByLabel('Header, column 2').fill('Score')
  await page.keyboard.press('ArrowDown')
  await expect(cell(1, 2)).toBeFocused()
  await page.keyboard.press('ArrowRight')
  await expect(cell(1, 3)).toBeFocused()
  await cell(1, 3).fill('હા, "one"\nline')
  await page.keyboard.press('Enter')
  await expect(cell(2, 3)).toBeFocused()
  await action('Move row up')
  await expect(cell(1, 3)).toHaveValue('=1')
  await page.keyboard.press('Control+z')
  await expect(cell(2, 3)).toHaveValue('=1')
  await action('Move column left')
  await expect(page.getByLabel('Header, column 2')).toHaveValue('Note')
  await action('Undo')
  await action('Add row')
  await action('Delete row')
  await action('Add column')
  await action('Delete column')
  await expect(page.getByLabel('Protect against spreadsheet formulas')).toBeChecked()
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
  const csv = await runAndDownload(page)
  expect(readFileSync(csv.path, 'utf8')).toBe(
    `"Name","Score","Note"\r\n"${LEAK_MARKER}","'-2","હા, ""one""\nline"\r\n"B","8","'=1"\r\n"","",""\r\n"C","4",""\r\n`)
  await useResult(page, 'stats')
  await run(page)
  await expect(output(page)).toHaveValue(/Count: 3\nSum: 10\b/)
})

test('malformed CSV clears old results, reports the cell and allows a delimiter correction', async ({ page }) => {
  await openTool(page, 'csv-editor')
  await input(page).fill('Id,Grade\n001,12')
  await run(page)
  await input(page).fill(`Id,Grade\n001,"${LEAK_MARKER}`)
  await expect(page.locator('a.download')).toHaveCount(0)
  await run(page)
  await expect(status(page)).toContainText('Record 2, column 2')
  await expect(status(page)).not.toContainText(LEAK_MARKER)
  await input(page).fill('A,B|C\n1,2|3')
  await choose(page, 'Input delimiter', 'Pipe')
  await expect(page.getByLabel('Row 1, column 1')).toHaveValue('1,2')
  await run(page)
  await expect(output(page)).toHaveValue('"A,B","C"\n"1,2","3"\n')
})

test('JSON workbench: private syntax errors, keyboard tree and lossless minify, copy and download @mobile', async ({ page }) => {
  await page.addInitScript(() => {
    Object.defineProperty(navigator, 'clipboard', { value: {
      writeText: async (text: string) => { (window as Window & { copied?: string }).copied = text },
    } })
  })
  await openTool(page, 'json-workbench')
  await input(page).fill(`{\n "name":"${LEAK_MARKER}",\n "score": }`)
  await run(page)
  await expect(status(page)).toContainText('line 3, column 11')
  await expect(status(page)).not.toContainText(LEAK_MARKER)
  await expect(page.locator('.results')).toHaveCount(0)
  const nested = { url: `https://example.invalid/${LEAK_MARKER}`, html: `<img src="/${LEAK_MARKER}">`, note: 'ગુજરાતી' }
  const json = `{"nested":${JSON.stringify(nested)},"n":1,"n":90071992547409931234}`
  await input(page).fill('\n  ' + json + '  \n')
  await choose(page, 'Action', 'Minify')
  const file = await runAndDownload(page)
  expect(readFileSync(file.path, 'utf8')).toBe(json)
  await expect(page.locator('.results')).toContainText('Repeated keys: 1')
  await expect(page.locator('.results')).toContainText('lose precision')
  await expect(page.locator('.use-in a[href="#/csv-json"]')).toHaveCount(0)
  const tree = page.getByRole('region', { name: 'JSON tree' })
  const branch = tree.locator('summary').filter({ hasText: '"nested"' })
  await branch.press('Enter')
  await expect(tree).toContainText(nested.url)
  await expect(tree.locator('img, a, iframe, script')).toHaveCount(0)
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
  await branch.press('Space')
  await expect(tree).not.toContainText(nested.url)
  await page.getByRole('button', { name: 'Copy text', exact: true }).click()
  await expect(page.getByRole('button', { name: 'Copied', exact: true })).toBeVisible()
  expect(await page.evaluate(() => (window as Window & { copied?: string }).copied)).toBe(json)
  await choose(page, 'Action', 'Validate')
  await input(page).fill('  false  ')
  await run(page)
  await expect(output(page)).toHaveValue('  false  ')
  await expect(tree).toContainText('false')
})

test('CSV ↔ JSON keeps exact numbers from Home and blocks duplicate keys after editing', async ({ page }) => {
  await page.goto('/')
  await page.getByRole('button', { name: 'Paste text' }).click()
  await page.getByLabel('Paste text').fill('[{"amount":1234567890123456.78,"tiny":1e-400,"change":-0}]')
  await page.locator('.suggest a[href="#/csv-json"]').click()
  await expect(page.getByLabel('JSON to CSV')).toBeChecked()
  expect(readFileSync((await runAndDownload(page)).path, 'utf8')).toBe(
    `"amount","tiny","change"\r\n"1234567890123456.78","1e-400","'-0"\r\n`)
  await input(page).fill(`[{"count":"${LEAK_MARKER}","\\u0063ount":2}]`)
  await run(page)
  await expect(status(page)).toContainText('Repeated keys')
  await expect(status(page)).not.toContainText(LEAK_MARKER)
  await expect(page.locator('.results')).toHaveCount(0)
})

test('Clean CSV sorts exact integers and statistics refuses to round them or count underflow as zero', async ({ page }) => {
  await openTool(page, 'clean-csv')
  await input(page).fill('amount\n9007199254740993\n9007199254740992\n2')
  await choose(page, 'Sort rows', 'Ascending')
  const file = await runAndDownload(page)
  await expect(page.locator('.table-preview td')).toHaveText(['2', '9007199254740992', '9007199254740993'])
  expect(readFileSync(file.path, 'utf8')).toBe('"amount"\r\n"2"\r\n"9007199254740992"\r\n"9007199254740993"\r\n')
  await useResult(page, 'stats')
  await run(page)
  await expect(status(page)).toContainText('precision')
  await expect(page.locator('.results')).toHaveCount(0)
  await input(page).fill('amount\n1e-400\n0')
  await run(page)
  await expect(status(page)).toContainText('precision')
  await expect(page.locator('.results')).toHaveCount(0)
})

test('Automatic chart values prefer the numeric column after the chosen labels', async ({ page }) => {
  await openTool(page, 'chart')
  await input(page).fill('ID,Region,Score\n101,North,7\n102,South,9')
  await page.getByLabel('Label column').fill('Region')
  await run(page)
  await page.getByText('Chart data', { exact: true }).click()
  await expect(page.locator('.table-preview th')).toHaveText(['Label', 'Score'])
  await expect(page.locator('.table-preview td')).toHaveText(['North', '7', 'South', '9'])
})

test('CSV ↔ JSON: hand off only flat JSON records, then edit and chart the converted CSV', async ({ page }) => {
  await openTool(page, 'csv-json')
  await input(page).fill(`Name,Score\n${LEAK_MARKER},11\nB,04`)
  await run(page)
  await useResult(page, 'json-workbench')
  await run(page)
  await expect(output(page)).toHaveValue(/"Score": "04"/)
  await useResult(page, 'csv-json')
  await expect(page.getByLabel('JSON to CSV')).toBeChecked()
  await run(page)
  await useResult(page, 'csv-editor')
  await page.getByLabel('Row 2, column 2').fill('17')
  await run(page)
  await useResult(page, 'chart')
  await expect(input(page)).toHaveValue(/"B","17"/)
  const png = await runAndDownload(page)
  expect(readFileSync(png.path).subarray(1, 4).toString()).toBe('PNG')
})

test('cancelling JSON discards the worker result and a fresh job can finish', async ({ page }) => {
  await openTool(page, 'json-workbench')
  await input(page).fill(JSON.stringify(Array.from({ length: 2000 }, () => LEAK_MARKER)))
  // Issue Cancel in the same turn so a fast worker cannot win a timing race.
  await page.evaluate(() => {
    document.querySelector<HTMLButtonElement>('.run-row .primary')!.click()
    Array.from(document.querySelectorAll<HTMLButtonElement>('.run-row button')).find(b => b.textContent === 'Cancel')!.click()
  })
  await expect(status(page)).toContainText('Cancelled')
  await expect(page.locator('.results')).toHaveCount(0)
  await input(page).fill('[3,4]')
  await run(page)
  await expect(output(page)).toHaveValue('[\n  3,\n  4\n]')
})
