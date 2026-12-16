import { expect, test } from '@playwright/test'
import { fx } from './helpers'

test('directory Enter opens Images to PDF with the selected JPEGs in order', async ({ page }) => {
  await page.goto('/#/images')
  const files = ['landscape-orient6.jpg', 'landscape-orient1.jpg']
  await page.locator('input[type=file]').setInputFiles(files.map(fx))
  const search = page.getByRole('searchbox', { name: 'Find a tool' })
  await search.fill('jpg to pdf')
  await expect(page.locator('.tool-items a').first()).toHaveAttribute('href', '#/images-to-pdf')
  await search.press('Enter')
  await expect(page).toHaveURL(/#\/images-to-pdf$/)
  await expect(page.locator('ul.files .name')).toHaveText(files)
})

test('palette Enter opens PDF to images with the PDF and leaves the format choice to the user', async ({ page }) => {
  await page.goto('/#/')
  await page.locator('input[type=file]').setInputFiles(fx('three-pages.pdf'))
  await page.keyboard.press('Control+k')
  const palette = page.getByRole('dialog')
  const search = palette.getByRole('searchbox', { name: 'Search tools' })
  await search.fill('pdf to jpg')
  await expect(palette.getByRole('link').first()).toHaveAttribute('href', '#/pdf-to-images')
  await search.press('Enter')
  await expect(page).toHaveURL(/#\/pdf-to-images$/)
  await expect(page.locator('ul.files .name')).toHaveText('three-pages.pdf')
  await expect(page.getByRole('radio', { name: /^PNG/ })).toBeChecked()
})
