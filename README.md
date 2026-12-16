# Estudely Tools

**your files. your tab. no accounts.** Free browser tools for local file processing. Select files, choose a tool and save the result. Your files are not uploaded.

[Open Estudely Tools](https://tools.esdy.cc/) · [Browse all tools](https://tools.esdy.cc/#/all) · [Roadmap](todo.md) · [Privacy](docs/PRIVACY.md)

## What it is

A static single-page app with **128 tools**, including 45 PDF tools. Vite builds the vanilla TypeScript app. Hash routes such as `#/merge` work on a static host. PDF engines, OCR models and utility modules load on demand. Hosting targets Cloudflare Workers Static Assets, without a server-side Worker script or storage bindings.

## Try a workflow

Start with a Quick pick or choose **More → All tools**. Select files or paste text to see suggestions. Preview one file, add, reorder or remove files before choosing a tool. Switching categories keeps your selection in this tab. Try `compress photo to 35 KB` in search or **Ctrl/⌘ + K**. **Use these settings** carries the editable target into the tool. You decide when to run it.

Rename a result, save an individual file or select a batch for a ZIP. **Use in another tool** suggests up to three next steps and lists the other compatible tools. Only selected results travel to the next step. On supported devices you can also copy images or open the system share sheet.

- **Check an application** (`#/packet`): assign files to requirements and check formats, dimensions, bytes and pages. Choose exact bytes, either KB convention or both. In **Exam application kit** (`#/exam-pack`), review pasted instructions, prepare a photograph, signature and certificates, and recheck missed targets. **Check scan quality** offers separate advice on readability.
- **Personalise certificates** (`#/personalise`): position CSV columns on a one-page PDF or image. Review individual rows, correct or skip problems and save separate PDFs or one combined document.
- **Reuse settings**: export a local preset from Exam application kit, Application packet or PDF workflows. Review it before applying it to another selection. Supply text and passwords afresh.
- **Repeat a workflow** (`#/chains`): save a recipe for preparing photos, making scans searchable, charting a PDF table or cleaning extracted text. Exported recipes contain settings only.
- **Share pictures** (`#/bulk-images`): bound the longest side, re-encode without original metadata, number the files and save a ZIP.
- **Chart a PDF table** (`#/tables`): review the extracted cells, pass the CSV to Clean CSV, then choose a column in Chart from CSV.
- **Read a scan** (`#/image-to-text`): choose English, Hindi or Gujarati. Review the recognised words, then use a text tool to clean them up.

## Privacy

The app requests only its own files (same-origin `GET`/`HEAD`). Inputs, passwords, previews, edits, recent tool IDs and results stay in memory in the tab. **Inspect my files** explicitly starts content checks. **Keep in workspace** carries chosen files across tools until **Clear all** or reload. You control downloads, clipboard copies and sharing with other apps. The app remembers your theme. Only **Make available offline** registers a service worker, which caches app files so you can start offline. See [docs/PRIVACY.md](docs/PRIVACY.md) for hosting details and test coverage.

## Directory

| Collection | Tools | Examples |
| --- | ---: | --- |
| `#/pdf` | 45 | Merge, OCR, PDF editor, page layouts, passwords |
| `#/images` | 20 | Resize, crop, compare, convert, remove backgrounds, trim audio |
| `#/applications` | 16 | Exam kit, packet checks, bulk personalisation, print sheets, eligibility, attendance |
| `#/text` | 16 | Compare drafts, Markdown, encoding, numeral conversion |
| `#/files` | 15 | ZIP, batch rename, folder comparison, tool chains, encryption |
| `#/qr` | 6 | Read QR codes and barcodes from pictures or camera, create static codes |
| `#/data` | 10 | CSV editor, JSON workbench, charts, statistics, rupees, GST, loans and growth |

Counts are by primary collection. Applications also links to Submission-ready PDF. `#/recipes` collects multi-step tools, `#/all` opens the complete directory and `#/offline` manages full or selective downloads. Choose collections and OCR languages independently. The optional background removal model has its own switch. English, Hindi and Gujarati interface choices apply for this tab and are independent of OCR.

### PDF tools

- **Organise:** PDF workflows, PDF reader, Search across PDFs, Organise pages, Merge PDFs, Split PDF, Split by bookmarks, Split by size, Split book scans, Extract pages, Delete pages, Remove blank pages, Find duplicate pages, Reorder pages, Rotate pages, Interleave PDFs, N-up PDF, Booklet maker, Contact sheet, Compare PDFs.
- **Convert:** Submission-ready PDF, Images to PDF, PDF to images, Photo to scan, Make searchable, PDF to text, Extract tables, Extract images, Extract attachments.
- **Edit:** PDF editor, Crop PDF, Resize PDF, Deskew scans, Add watermark, Image watermark, Page numbers, Fill PDF forms, Flatten forms, Edit metadata, Edit bookmarks, Compress PDF, Repair PDF.
- **Secure:** PDF inspector, Add password, Remove password.

**PDF workflows** (`#/workflows`) combines PDFs and photos, then runs your chosen steps in order. For example, straighten scans, recognise text, add bookmarks and compress the result. A browser worker writes PDFs with pdf-lib and runs qpdf (WebAssembly) for passwords, compression and repair. pdf.js renders pages and reads text. Tesseract recognises one language at a time in its own worker.

## Before you save

- **Pictures** use one still frame. HEIC decoding and WebP encoding depend on your browser. A file may fall outside the requested size range; check the actual bytes and legibility. Example form settings are editable.
- **QR images** disclose their contents to anyone who can scan them. The reader shows text without opening links. **Encrypt or decrypt** produces an Estudely `.esdy` file and needs the original password to restore it.
- **Organise pages** starts with the first PDF. Insert pages from another selected PDF and use Move buttons or the keyboard to reorder them. **Remove blank pages** lets you review candidates before Run.
- **Submission-ready PDF** can fit pages to A4 and checks the final byte count against your target. Check the result against the receiving site’s requirements. **Split by size** measures each part separately and stops if even a single page exceeds the limit.
- **Make searchable** reads one language per run: English, Hindi or Gujarati. Recognition and optional rotation can be wrong. Review and correct the invisible text layer, search or copy the words, or opt into a separate `.txt` file. Only PDFs pass to another tool.
- **Search across PDFs** and **Extract tables** use existing selectable text. Review the matching pages or edit the CSV preview before saving. Formula protection is on by default.
- **Compress PDF** compares sizes. Custom JPEG quality, resolution (dpi) and grayscale apply to re-saved images. A target in KB is a best effort and may reduce image detail. If compression does not help, the tool offers the original before optional metadata removal.
- **Crop PDF** lets you adjust a box visually or type margins. Cropping hides content; editor marks and watermarks cover it. The original content remains. Changing a signed file invalidates its signature. Rebuilding pages can lose interactive fields, links and accessibility tags.
- **Compare PDFs** can align pages around insertions and deletions. Visual checks cover the first 200 page pairs only. Check suggested duplicate pages before removing them. **Repair PDF** cannot recreate missing content. **PDF inspector** reports encryption and permissions when readable. Removing a password requires the known password.

See [docs/TOOLS.md](docs/TOOLS.md) for controls, keyboard shortcuts, limits and historical measurements. The app does not offer Office conversion, redaction, signing or installation as an app.

## Development

Requires Node 22.19 or later (`.nvmrc` pins 22). No account, API keys or environment file are needed to run the app locally.

```sh
git clone https://github.com/amanverasia/estudely-tools.git
cd estudely-tools
npm ci
npm run dev
```

Open the local URL printed by Vite. The first run copies the PDF and OCR assets and generates third-party notices.

```sh
npm test           # Vitest unit tests (src/**/*.test.ts)
npm run typecheck  # tsc --noEmit
npm run lint       # Biome
npm run build      # assets, notices, typecheck, Vite -> dist/, offline file list
npm run e2e        # build, generate fixtures, Playwright against local `wrangler dev`
npm run verify     # typecheck + lint + test + build + dist limit check
```

Notes:
- Install the browsers with `npx playwright install` before running `npm run e2e`. On a fresh Linux machine use `npx playwright install --with-deps`.
- `public/third-party-notices.txt` is generated by `npm run dev` and `npm run build` (`scripts/notices.mjs`).
- `wrangler dev` is used for local testing only. Never run it with `--remote`.

## Building in public

Use [GitHub Issues](https://github.com/amanverasia/estudely-tools/issues) for bugs and feature requests. Include the tool, browser, steps to reproduce and expected result. Use synthetic examples only. Leave personal files, passwords, network captures and unedited logs out of reports.

Start a branch from `main` and open a [pull request](.github/pull_request_template.md). Include one `Fixes #123` line per completed issue. GitHub closes those issues when the PR merges. `main` requires the `verify` and `e2e` checks. A green merge prepares a build for [separately approved deployment and release](docs/RELEASE.md).

Changes should keep file processing in the tab. See [the development guide](AGENTS.md) and [how to add a tool](docs/ARCHITECTURE.md#how-to-add-a-tool).

## Documentation

- [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md): how the app is built and why
- [docs/DECISIONS.md](docs/DECISIONS.md): design choices and constraints
- [docs/TOOLS.md](docs/TOOLS.md): tools, options, limits, browser matrix and measurements
- [docs/PRIVACY.md](docs/PRIVACY.md): public privacy notice and the evidence for it
- [docs/RELEASE.md](docs/RELEASE.md): release checks and offline updates
- [docs/PROGRESS.md](docs/PROGRESS.md): current status and change log
- [docs/designs.html](docs/designs.html): eight homepage concepts (open locally in a browser)

## Licensing

The source is public for inspection. No open-source licence has been granted for the project’s own code. Third-party components retain their respective licences; see [the generated notices](https://tools.esdy.cc/third-party-notices.txt) or run `npm run build` to generate `public/third-party-notices.txt`.
