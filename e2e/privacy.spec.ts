import { test, expect, type Page } from '@playwright/test'
import { TOOL_CASES, type ToolCase } from './cases'
import { LEAK_MARKER, LEAK_PASSWORD, cspViolations, expectInjectionBlocked, fx, openTool, runAndDownload, run, selectFiles, status, watchNetwork } from './helpers'

// Spec section 10: network privacy + leakage fixture. Once this file passes on
// chromium, firefox and webkit, the PRIVACY_LINE copy is approved.

function setup(page: Page) {
  return Promise.all([cspViolations(page)]).then(([csp]) => ({ csp, net: watchNetwork(page) }))
}

async function assertPrivate(page: Page, baseURL: string, ctx: Awaited<ReturnType<typeof setup>>, secrets: string[]) {
  const origin = new URL(baseURL).origin
  const net = ctx.net
  const { requests, pageUrls } = net
  expect(requests.length, 'the network watcher saw nothing').toBeGreaterThan(3)
  if (process.env.E2E_DEBUG_NET) console.log(requests.map(r => `${r.method} ${r.resourceType} ${r.url}`).join('\n'))
  expect(requests.some(r => /ops\.worker/.test(r.url)), 'worker traffic is not being observed').toBe(true)
  const needles = [LEAK_MARKER, ...secrets].map(s => s.toLowerCase())
  const encoded = needles.flatMap(n => [n, encodeURIComponent(n), btoa(n)])
  for (const r of requests) {
    expect(new URL(r.url).origin, `cross-origin request: ${r.url}`).toBe(origin)
    expect(['GET', 'HEAD'], `${r.method} ${r.url}`).toContain(r.method)
    const hay = [r.url, r.postData ?? '', ...Object.values(r.headers)].join('\n').toLowerCase()
    for (const n of encoded) expect(hay, `leak of ${n} in ${r.method} ${r.url}`).not.toContain(n.toLowerCase())
    expect(r.postData, `body on ${r.url}`).toBeNull()
  }
  for (const u of [...pageUrls, page.url()]) for (const n of needles) expect(u.toLowerCase()).not.toContain(n)
  await expectInjectionBlocked(net)
  expect(await ctx.csp.violations(), 'securitypolicyviolation events').toEqual([])
  expect(ctx.csp.consoleProblems, 'CSP console messages').toEqual([])
  expect(ctx.csp.pageErrors, 'page errors').toEqual([])
}

async function drive(page: Page, c: ToolCase) {
  await openTool(page, c.id)
  await selectFiles(page, c.files)
  // The marker really is in the page (file name), so a clean network log means something.
  await expect(page.locator('ul.files')).toContainText(c.files[0]!.includes(LEAK_MARKER) ? LEAK_MARKER : 'encrypted')
  await c.fill(page)
  await runAndDownload(page)
  page.once('dialog', d => void d.accept()) // Clear asks first when there are results
  await page.getByRole('button', { name: 'Clear', exact: true }).click()
  await expect(status(page)).toContainText('Cleared')
}

for (const c of TOOL_CASES) {
  test(`no document data leaves the browser: ${c.id}`, async ({ page, baseURL }) => {
    const ctx = await setup(page)
    await drive(page, c)
    await assertPrivate(page, baseURL!, ctx, c.secrets)
  })
}

// Non-Latin text goes through the canvas path (main thread), which must be as quiet as the rest.
test('no document data leaves the browser: watermark in Devanagari (canvas path)', async ({ page, baseURL }) => {
  const ctx = await setup(page)
  await drive(page, { id: 'watermark', files: [fx(`${LEAK_MARKER}.pdf`)], fill: async p => { await p.getByLabel('Text', { exact: true }).fill('गोपनीय दस्तावेज़') }, secrets: [] })
  await assertPrivate(page, baseURL!, ctx, [])
})

test('no document data leaves the browser: failing runs (wrong password, mismatched passwords)', async ({ page, baseURL }) => {
  const ctx = await setup(page)
  await openTool(page, 'unlock')
  await selectFiles(page, [fx('encrypted.pdf')])
  await page.getByLabel('Password', { exact: true }).fill(`${LEAK_MARKER}-WRONG`)
  await run(page)
  await expect(status(page)).toContainText("didn't open the PDF")

  await openTool(page, 'protect')
  await selectFiles(page, [fx(`${LEAK_MARKER}.pdf`)])
  await page.getByLabel('Password', { exact: true }).fill(LEAK_PASSWORD)
  await page.getByLabel('Confirm password').fill(`${LEAK_PASSWORD}-different`)
  await run(page)
  await expect(status(page)).toContainText('don’t match')

  await openTool(page, 'merge')
  await selectFiles(page, [fx('not-a-pdf.pdf'), fx(`${LEAK_MARKER}.pdf`)], { wait: false })
  await expect(status(page)).toContainText("couldn't be read as a PDF") // refused when added

  await assertPrivate(page, baseURL!, ctx, [LEAK_PASSWORD, `${LEAK_MARKER}-WRONG`])
})
