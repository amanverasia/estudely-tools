import { expect, type Page } from '@playwright/test'
import { LEAK_MARKER, LEAK_PASSWORD, choose, fx } from './helpers'

// One entry per tool: which fixtures to select and how to fill the options.
// Shared by the privacy, offline and persistence specs. Secrets (passwords) go
// into the real password inputs so the tests can prove they never leave.
export interface ToolCase {
  id: string
  files: string[]
  fill(page: Page): Promise<void>
  secrets: string[]
}

const none = async () => {}
const sample = fx(`${LEAK_MARKER}.pdf`)
const workspace = fx(`${LEAK_MARKER}-workspace.pdf`)

export const TOOL_CASES: ToolCase[] = [
  { id: 'merge', files: [fx(`${LEAK_MARKER}.pdf`), fx('two-pages.pdf')], fill: none, secrets: [] },
  { id: 'split', files: [fx(`${LEAK_MARKER}.pdf`)], fill: async p => { await choose(p, 'Split', 'Every N pages'); await p.getByLabel('Pages per file').fill('2') }, secrets: [] },
  { id: 'extract', files: [fx(`${LEAK_MARKER}.pdf`)], fill: async p => { await p.getByLabel('Pages to keep').fill('3,1') }, secrets: [] },
  { id: 'delete', files: [fx(`${LEAK_MARKER}.pdf`)], fill: async p => { await p.getByLabel('Pages to delete').fill('2') }, secrets: [] },
  { id: 'reorder', files: [fx(`${LEAK_MARKER}.pdf`)], fill: async p => { await p.getByRole('button', { name: 'Move earlier: page 3' }).click() }, secrets: [] },
  { id: 'rotate', files: [fx(`${LEAK_MARKER}.pdf`)], fill: none, secrets: [] },
  { id: 'images-to-pdf', files: [fx(`${LEAK_MARKER}.png`), fx('landscape-orient6.jpg')], fill: none, secrets: [] },
  { id: 'pdf-to-images', files: [fx(`${LEAK_MARKER}.pdf`)], fill: async p => { await choose(p, 'Resolution', 'Screen (72 dpi)') }, secrets: [] },
  { id: 'ocr', files: [fx(`${LEAK_MARKER}-scan.pdf`)], fill: none, secrets: [] },
  { id: 'watermark', files: [fx(`${LEAK_MARKER}.pdf`)], fill: async p => { await p.getByLabel('Text', { exact: true }).fill(`${LEAK_MARKER} DRAFT`) }, secrets: [] },
  { id: 'page-numbers', files: [fx(`${LEAK_MARKER}.pdf`)], fill: none, secrets: [] },
  { id: 'compress', files: [fx(`${LEAK_MARKER}-photos.pdf`)], fill: async p => { await choose(p, 'Image quality', 'Low (smallest file)') }, secrets: [] },
  {
    id: 'protect', files: [fx(`${LEAK_MARKER}.pdf`)],
    fill: async p => { await p.getByLabel('Password', { exact: true }).fill(LEAK_PASSWORD); await p.getByLabel('Confirm password').fill(LEAK_PASSWORD) },
    secrets: [LEAK_PASSWORD],
  },
  {
    id: 'unlock', files: [fx('encrypted.pdf')],
    fill: async p => { await p.getByLabel('Password', { exact: true }).fill(LEAK_PASSWORD) },
    secrets: [LEAK_PASSWORD],
  },
  { id: 'organise', files: [sample], fill: async p => { await p.getByRole('button', { name: 'Reverse' }).click() }, secrets: [] },
  { id: 'crop', files: [sample], fill: none, secrets: [] },
  { id: 'resize', files: [sample], fill: async p => { await choose(p, 'Orientation', 'Landscape') }, secrets: [] },
  { id: 'n-up', files: [sample], fill: none, secrets: [] },
  { id: 'booklet', files: [sample], fill: none, secrets: [] },
  { id: 'interleave', files: [sample, fx('two-pages.pdf')], fill: none, secrets: [] },
  { id: 'split-bookmarks', files: [workspace], fill: none, secrets: [] },
  { id: 'blank-pages', files: [workspace], fill: async p => { await expect(p.getByLabel('Blank pages to remove')).toHaveValue('2') }, secrets: [] },
  { id: 'pdf-to-text', files: [sample], fill: none, secrets: [] },
  { id: 'inspect', files: [workspace], fill: none, secrets: [] },
  { id: 'metadata', files: [sample], fill: async p => { await p.getByLabel('Title', { exact: true }).fill(`${LEAK_MARKER} edited`) }, secrets: [] },
  { id: 'extract-images', files: [fx(`${LEAK_MARKER}-photos.pdf`)], fill: none, secrets: [] },
  { id: 'attachments', files: [workspace], fill: none, secrets: [] },
  { id: 'flatten', files: [workspace], fill: none, secrets: [] },
  {
    id: 'fill-forms', files: [workspace], secrets: [],
    fill: async p => { await p.getByLabel('Full name').fill(`New ${LEAK_MARKER}`); await p.getByLabel('Confirmed').check() },
  },
  {
    id: 'editor', files: [sample], secrets: [],
    fill: async p => {
      await p.getByLabel('Text', { exact: true }).fill(`Edited ${LEAK_MARKER}`)
      await p.getByRole('button', { name: 'Add text', exact: true }).click()
    },
  },
  {
    id: 'image-watermark', files: [sample], secrets: [],
    fill: async p => {
      await p.getByLabel('Watermark image', { exact: true }).setInputFiles(fx(`${LEAK_MARKER}.png`))
      await expect(p.getByAltText('Watermark image preview')).toBeVisible()
    },
  },
  { id: 'compare', files: [sample, fx('two-pages.pdf')], fill: none, secrets: [] },
  {
    id: 'deskew', files: [sample], secrets: [],
    fill: async p => {
      await p.getByLabel('Pages to straighten').fill('2')
      await choose(p, 'Finish', 'Straighten, then greyscale clean-up')
    },
  },
  { id: 'photo-scan', files: [fx(`${LEAK_MARKER}.png`), fx('landscape-orient6.jpg')], fill: none, secrets: [] },
  {
    id: 'submission', files: [sample, fx('landscape.png')], secrets: [],
    fill: async p => { await p.getByLabel('Fit all pages to A4').check(); await choose(p, 'Target size', '200 KB') },
  },
  {
    id: 'workflows', files: [sample, fx('landscape.png')], secrets: [LEAK_PASSWORD],
    fill: async p => {
      await p.getByRole('button', { name: 'Document prep' }).click()
      await p.getByRole('button', { name: 'Add password', exact: true }).click()
      await p.getByLabel('Password', { exact: true }).fill(LEAK_PASSWORD)
      await p.getByLabel('Confirm password').fill(LEAK_PASSWORD)
    },
  },
  { id: 'reader', files: [sample], fill: async p => { await p.getByRole('button', { name: 'Next page' }).click() }, secrets: [] },
  {
    id: 'search', files: [sample, fx('two-pages.pdf')], secrets: [],
    fill: async p => {
      await p.getByLabel('Find text', { exact: true }).fill(LEAK_MARKER)
      await p.getByRole('button', { name: 'Search', exact: true }).click()
      await expect(p.locator('.pdf-find-status')).toContainText('3 matching pages')
    },
  },
  {
    id: 'duplicates', files: [fx(`${LEAK_MARKER}-duplicate.pdf`)], secrets: [],
    fill: async p => { await p.getByRole('button', { name: 'Select exact matches' }).click() },
  },
  { id: 'split-size', files: [sample], fill: none, secrets: [] },
  { id: 'split-spreads', files: [sample], fill: none, secrets: [] },
  { id: 'contact-sheet', files: [sample], fill: none, secrets: [] },
  { id: 'bookmarks', files: [workspace], fill: async p => { await p.getByLabel('Bookmark title').fill(`Chapter ${LEAK_MARKER}`) }, secrets: [] },
  { id: 'tables', files: [fx(`${LEAK_MARKER}-table.pdf`)], fill: async p => { await p.getByLabel('Row 2, column 1').fill(LEAK_MARKER) }, secrets: [] },
  { id: 'repair', files: [fx(`${LEAK_MARKER}-damaged.pdf`)], fill: none, secrets: [] },
]

export const caseFor = (id: string) => TOOL_CASES.find(c => c.id === id)!
