import { certificateProblem, examFiles } from '../lib/exam-files'
import { isAudio, isImage, isSupported, type FileLike } from '../lib/file-kind'
import { maxAudio, maxDigest, maxEncrypted, maxOutputs, maxPlain, maxTemplate, maxText, maxZipTotal } from '../lib/file-limits'
import { TOOLS } from './registry'
import { makeToolSearch } from './search'
import type { ToolMeta } from './types'

export const categories = {
  all: 'All tools', pdf: 'PDF', images: 'Images & audio', applications: 'Applications & exams',
  text: 'Text', files: 'Files & archives', qr: 'QR codes', data: 'Data, tables & finance', recipes: 'Workflows',
}
export type Category = keyof typeof categories
type Family = Exclude<Category, 'all' | 'pdf' | 'recipes'>
type Intake = 'image' | 'audio' | 'application' | 'file' | 'zip' | 'text' | 'none'
function entry<Id extends string>(id: Id, category: Family, title: string, blurb: string,
  input: Intake, min = 1, max = Infinity) {
  return { id, category, title, blurb, input, min, max }
}
const image = <Id extends string>(id: Id, title: string, blurb: string, min = 1, max = Infinity) =>
  entry(id, 'images', title, blurb, 'image', min, max)
const application = <Id extends string>(id: Id, title: string, blurb: string, count = 1) =>
  entry(id, 'applications', title, blurb, count ? 'image' : 'none', count, count)
const text = <Id extends string>(id: Id, title: string, blurb: string) => entry(id, 'text', title, blurb, 'text', 0, 1)
const file = <Id extends string>(id: Id, title: string, blurb: string, min = 1, max = Infinity) =>
  entry(id, 'files', title, blurb, 'file', min, max)
const qr = <Id extends string>(id: Id, title: string, blurb: string) => entry(id, 'qr', title, blurb, 'none', 0, 0)
const data = <Id extends string>(id: Id, title: string, blurb: string) => entry(id, 'data', title, blurb, 'text', 0, 1)

// Only the directory is eager. Engines and controls belong to the lazy family modules.
export const utilities = [
  image('compress-image', 'Compress image', 'Preview JPEG or WebP quality and compare the actual sizes.'),
  image('resize-image', 'Resize image', 'Scale by pixels, percentage or print dimensions at a chosen DPI.'),
  image('convert-image', 'Image converter', 'Convert photos to JPEG, PNG or WebP. Read AVIF where supported.'),
  image('crop-image', 'Crop image', 'Frame a free crop or choose an aspect ratio and adjust the centre.'),
  image('target-size', 'Target image size', 'Try to fit a JPEG in a minimum and maximum KB range.'),
  image('bulk-images', 'Bulk image processor', 'Strip metadata, shrink, convert and rename photos for sharing.'),
  image('heic-to-jpg', 'HEIC to JPG', 'Save phone photos as JPEG on browsers with HEIC decoding.'),
  image('strip-exif', 'Remove metadata', 'Rebuild pixels without the original EXIF, camera tags or GPS.'),
  image('image-info', 'Image metadata', 'Inspect dimensions, camera, dates and any EXIF location tags.'),
  image('stamp-images', 'Watermark photos', 'Put text or a logo on one image or a whole batch.'),
  image('compare-images', 'Compare images', 'View two images side by side, slide between them and save pixel differences.', 2, 2),
  image('stitch-images', 'Stitch images', 'Join pictures horizontally or vertically in order.', 2),
  image('annotate', 'Screenshot editor', 'Mark up a screenshot with arrows, text, highlights and blur.', 1, 1),
  image('image-to-text', 'Image to text', 'Read English, Hindi or Gujarati with local OCR. Check the words for mistakes.'),
  image('palette', 'Colour palette', 'Extract dominant colours and HEX values from an image.', 1, 1),
  image('split-image', 'Image splitter', 'Cut a picture into rows and columns with no missing edge pixels.', 1, 1),
  image('favicon', 'Favicon generator', 'Create a set of square PNG icons from 16 to 512 px.', 1, 1),
  image('rotate-image', 'Rotate & flip', 'Turn pictures or mirror them horizontally or vertically.'),
  image('background', 'Remove background', 'Preview edges and save a transparent PNG. Best with a distinct, plain background.', 1, 1),
  entry('trim-audio', 'images', 'Trim audio', 'Listen to a recording, choose a start and end, and save the clip as WAV.', 'audio', 1, 1),
  entry('exam-pack', 'applications', 'Exam application kit', 'Prepare a photo, signature and optional certificates PDF. Save together as a ZIP.', 'application', 2),
  entry('packet', 'applications', 'Application packet', 'Assign files to requirements, check their format, dimensions and size, and fix mismatches.', 'file', 1, 30),
  application('form-photo', 'Application photo', 'Crop to exact pixels and check the final JPEG against your KB range.'),
  application('signature', 'Signature resizer', 'Fit a handwritten signature on white and try a JPEG size range.'),
  application('passport', 'Passport photo maker', 'Set the size in millimetres and make an A4 photo sheet for printing.'),
  entry('photo-sheets', 'applications', 'Photo sheets', 'Print several photos at exact sizes with copies, margins and cut guides.', 'image', 1, 50),
  entry('personalise', 'applications', 'Bulk personalisation', 'Make certificates, letters or labels from a PDF or image template and a CSV list.', 'application', 1, 1),
  application('check-photo', 'Photo requirements', 'Check the actual format, dimensions and byte size against your application.'),
  application('photo-signature', 'Photo & signature sheet', 'Place a photo and handwritten signature together on A4.', 2),
  application('id-card', 'ID card on A4', 'Arrange front and back scans on one printable sheet.', 2),
  application('age-cutoff', 'Age eligibility', 'Calculate age on a cutoff date and check a range of completed years.', 0),
  application('eligibility', 'Eligibility checklist', 'Check your age, relaxations, dates and marks against the rules you enter.', 0),
  application('marks', 'Exam marks', 'Calculate a score with negative marking and unanswered questions.', 0),
  application('attendance', 'Attendance', 'See how many classes you need to attend or can miss for a target percentage.', 0),
  application('omr', 'OMR sheets', 'Make a printable A4 bubble sheet for multiple-choice practice.', 0),
  application('answer-sheets', 'Written answer sheets', 'Plan ruled lines or blank answer boxes for each question and print on A4.', 0),
  text('word-count', 'Word counter', 'Count words, characters, sentences and lines, and estimate reading time.'),
  text('case', 'Case converter', 'Switch between lower, upper, sentence and title case.'),
  text('text-diff', 'Compare text', 'See lines added or removed between two versions.'),
  text('unique-lines', 'Remove duplicate lines', 'Keep the first occurrence of each line, in order.'),
  text('sort-lines', 'Sort & shuffle lines', 'Order lines naturally, reverse them or shuffle at random.'),
  text('whitespace', 'Clean whitespace', 'Trim spaces and tidy repeated tabs and blank lines.'),
  text('unwrap', 'Remove line breaks', 'Join lines copied from a PDF while keeping paragraph breaks.'),
  text('replace', 'Find & replace', 'Replace literal words or run a regular expression (regex).'),
  text('markdown', 'Markdown editor', 'Preview Markdown as you type and export HTML or Markdown.'),
  text('text-pdf', 'Text to PDF', 'Print plain text on A4 pages using your device’s fonts.'),
  text('unicode', 'Unicode inspector', 'Look up individual characters, code points and UTF-8 bytes.'),
  text('invisible', 'Invisible characters', 'Reveal hidden formatting, non-breaking spaces and zero-width characters.'),
  text('encoding', 'Text encoding', 'Convert between UTF-8, UTF-16 and legacy text files.'),
  text('numerals', 'Numeral converter', 'Switch digits between English, Devanagari (Hindi) and Gujarati.'),
  text('extract-links', 'Extract emails & links', 'Collect unique email addresses and web URLs as plain text.'),
  entry('lorem', 'text', 'Lorem ipsum', 'Generate paragraphs of placeholder text.', 'none', 0, 0),
  file('zip', 'Create ZIP', 'Bundle files into one downloadable archive.', 1, maxOutputs),
  entry('unzip', 'files', 'Extract ZIP', 'Unpack a ZIP and download its files individually.', 'zip', 1, 1),
  entry('browse-zip', 'files', 'Browse ZIP', 'List archive names and sizes without unpacking the files.', 'zip', 1, 1),
  file('rename', 'Batch rename', 'Number files in order with a custom prefix and suffix.', 1, maxOutputs),
  file('checksum', 'File checksum', 'Generate SHA-256, SHA-384 or SHA-512 hashes and verify a digest.'),
  file('duplicate-files', 'Find duplicate files', 'Group files with matching sizes and SHA-256 checksums.', 2),
  file('file-type', 'Identify file type', 'Inspect file signatures without relying on the extension.'),
  file('file-info', 'File metadata', 'See names, exact sizes, last-modified dates and browser file types.'),
  file('split-file', 'Split file', 'Divide a large file into numbered binary parts.', 1, 1),
  file('join-files', 'Rejoin files', 'Join parts byte for byte in the selected order.', 2),
  file('compare-files', 'Compare files', 'Locate the first different byte in two files.', 2, 2),
  file('file-lock', 'Encrypt or decrypt', 'Protect a file with a password or open an Estudely encrypted file.', 1, 1),
  file('folder-size', 'Folder size', 'Compare space used by folders and files.'),
  entry('compare-folders', 'files', 'Compare folders', 'Check two directory trees for added, removed or modified files.', 'none', 0, 0),
  file('chains', 'Tool chains', 'Build a multi-step recipe for photos, scans, PDF tables or text. Import or export settings.', 1, 100),
  entry('make-qr', 'qr', 'QR code generator', 'Encode text or a URL in a static, downloadable QR code.', 'text', 0, 1),
  entry('read-qr', 'qr', 'Read QR code', 'Scan a QR code or barcode from an image or your camera without opening links.', 'image', 1, 1),
  qr('wifi-qr', 'Wi-Fi QR code', 'Share a network name and password on a printed code.'),
  qr('contact-qr', 'Contact QR code', 'Create a vCard for a name, phone number and email.'),
  qr('upi-qr', 'UPI QR code', 'Encode a payee, UPI ID and optional rupee amount.'),
  entry('bulk-qr', 'qr', 'Bulk QR codes', 'Turn the first column of a CSV into a batch of PNG codes.', 'text', 0, 1),
  data('clean-csv', 'Clean CSV', 'Preview a table, trim values, remove duplicates, sort and filter rows.'),
  data('csv-json', 'CSV ↔ JSON', 'Convert a CSV table to JSON records or back.'),
  data('chart', 'Chart from CSV', 'Plot a numeric column as a bar or line chart and export PNG.'),
  data('stats', 'Column statistics', 'Calculate the sum, mean, median, minimum and maximum of a column.'),
  data('table-csv', 'Table to CSV', 'Paste tab-separated cells from a spreadsheet or web page.'),
  data('csv-editor', 'CSV editor', 'Edit a spreadsheet grid, reorder rows and columns, and export a revised CSV.'),
  data('json-workbench', 'JSON workbench', 'Validate, format, minify and explore a JSON tree.'),
  entry('rupees', 'data', 'Rupees in words', 'Format Indian amounts in lakh and crore and spell out rupees and paise.', 'none', 0, 0),
  entry('gst', 'data', 'GST calculator', 'Calculate inclusive or exclusive prices and split CGST, SGST or IGST.', 'none', 0, 0),
  entry('finance', 'data', 'Loans & growth', 'Compare loans and EMI schedules or estimate SIP and compound interest.', 'none', 0, 0),
]

export type Utility = typeof utilities[number]
export type Item = ToolMeta | Utility
export const catalog: Item[] = [...TOOLS, ...utilities]
export const itemById = (id: string) => catalog.find(t => t.id === id)
export const family = (t: Item) => 'category' in t ? t.category : 'pdf'
const recipes = new Set(['exam-pack', 'packet', 'personalise', 'bulk-images', 'workflows', 'chains', 'submission', 'photo-scan', 'clean-csv', 'bulk-qr'])
export const inCategory = (t: Item, key: Category) =>
  key === 'all' || family(t) === key || (key === 'recipes' && recipes.has(t.id)) ||
  (key === 'applications' && t.id === 'submission')
export const searchTools = makeToolSearch(catalog, t =>
  `${categories[family(t)]}${recipes.has(t.id) ? ' workflows' : ''}`)
export const isText = (f: FileLike) => f.type.startsWith('text/') || f.type === 'application/json' || /\.(txt|md|csv|tsv|json|xml|log|srt|vtt)$/i.test(f.name)

export function accepts(t: Utility, files: (FileLike & { size: number })[]) {
  if (!files.length || files.length > t.max || files.length < t.min) return false
  switch (t.input) {
    case 'none': return false
    case 'image': return files.every(isImage)
    case 'audio': return files.every(f => isAudio(f) && f.size > 0 && f.size <= maxAudio)
    case 'application': {
      // The CSV list has its own picker. Only hand off the template.
      if (t.id === 'personalise') return files.every(f => isSupported(f) && f.size > 0 && f.size <= maxTemplate)
      if (!files.every(isSupported)) return false
      const { signature, certificates } = examFiles(files)
      return !!signature && !certificateProblem(certificates)
    }
    case 'text': return files.every(f => isText(f) && f.size <= maxText)
    case 'zip': return files.every(f => f.type === 'application/zip' || /\.zip$/i.test(f.name))
    case 'file':
      if (t.id === 'packet') return files.some(isSupported)
      if (t.id === 'chains') return files.every(isSupported) ||
        (files.length === 1 && isText(files[0]!) && files[0]!.size <= maxText)
      if (t.id === 'zip') return files.reduce((total, f) => total + f.size, 0) <= maxZipTotal
      if (t.id === 'checksum' || t.id === 'duplicate-files') return files.every(f => f.size <= maxDigest)
      if (t.id === 'file-lock') return files[0]!.size <= (/\.esdy$/i.test(files[0]!.name) ? maxEncrypted : maxPlain)
      return true
  }
}
