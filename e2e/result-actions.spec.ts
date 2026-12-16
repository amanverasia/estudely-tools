import { readFileSync } from 'node:fs'
import { expect, test } from '@playwright/test'
import { downloadResults, fx, LEAK_MARKER, openTool, run, selectFiles, watchNetwork } from './helpers'

test('copy a JPEG as PNG, cancel sharing its new name and still download the JPEG @mobile', async ({ page }) => {
  const net = watchNetwork(page)
  await openTool(page, 'compress-image')
  // Exercise the browser's real ClipboardItem, codecs and File. Intercept only
  // the OS boundary so the test never changes a clipboard or opens a share sheet.
  const calls = await page.evaluateHandle(() => {
    const seen: unknown[] = []
    Object.defineProperties(navigator, {
      clipboard: { value: {
        async write(items: ClipboardItem[]) {
          const image = await createImageBitmap(await items[0]!.getType('image/png'))
          seen.push({ types: items.flatMap(i => [...i.types]), width: image.width, height: image.height })
          image.close()
        },
      } },
      canShare: { value: ({ files }: ShareData) =>
        files?.length === 1 && files[0] instanceof File && files[0].type === 'image/jpeg' },
      share: { value: async (data: ShareData) => {
        const file = data.files![0]!
        seen.push({ keys: Object.keys(data), name: file.name, size: file.size })
        throw new DOMException('Dismissed', 'AbortError')
      } },
    })
    return seen
  })
  await selectFiles(page, [fx(`${LEAK_MARKER}.png`)])
  await run(page)
  const row = page.locator('.result-files li')
  const message = row.locator('.result-actions [role=status]')
  expect(await calls.jsonValue()).toEqual([])
  const copy = row.getByRole('button', { name: 'Copy image' })
  await copy.press('Enter')
  await expect(message).toHaveText('Image copied.')
  await expect(copy).toBeFocused()
  await row.getByRole('button', { name: /^Rename / }).click()
  const name = row.getByRole('textbox', { name: 'File name' })
  await name.fill('new-photo')
  await name.press('Enter')
  const share = row.getByRole('button', { name: 'Share', exact: true })
  await share.press('Enter')
  await expect(message).toHaveText('Sharing cancelled.')
  await expect(share).toBeFocused()
  expect(await page.locator('.result-files').evaluate(list => list.scrollWidth <= list.clientWidth)).toBe(true)
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
  const saved = await downloadResults(page)
  expect(saved.name).toBe('new-photo.jpg')
  expect(await calls.jsonValue()).toEqual([
    { types: ['image/png'], width: 40, height: 20 },
    { keys: ['files'], name: saved.name, size: readFileSync(saved.path).length },
  ])
  expect(JSON.stringify([net.requests, net.pageUrls, page.url()])).not.toContain(LEAK_MARKER)
  net.stop()
})
