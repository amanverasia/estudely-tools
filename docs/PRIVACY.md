# Privacy

Part 1 mirrors the notice on the About page (`src/views/about.ts`). Part 2 maps the claims to code and tests for maintainers.

## Part 1: Public notice

> Processing happens on your device. Your files are not uploaded.

### How it works

Your browser downloads the app and processes files in this tab. It uses pdf.js to read and display pages, pdf-lib to write PDFs, qpdf for passwords, compression and repair, and Tesseract for English, Hindi or Gujarati text recognition.

Select files or paste text on the home page to see matching tools. You can add, remove or reorder files before choosing a tool. Rename and save results individually or select files to save in a ZIP. **Use in another tool** passes selected results to a compatible tool in the same tab. In Make searchable, only PDFs go to the next tool. Save any optional `.txt` files first.

Ordinary file suggestions use names, types and sizes. **Inspect my files** reads selected files locally for possible scans, GPS tags, large images, duplicates and type mismatches. These checks are bounded and can miss things. Changing the selection discards the report.

**Preview** reads one selected file on request. Closing it releases its preview without putting a copy in the workspace. **Use these settings** passes only the proposed size rules and compatible files to the tool in this tab. Search terms and targets stay out of routes and recent-tool history.

### What leaves your device

The app requests only this site’s own files. Cloudflare, our host, sees ordinary connection details such as your IP address and browser type. The app sends no files, file names, passwords, form values, page content or results to a server.

**Copy** puts text or an image on your device’s clipboard. Where available, **Share** opens your device’s share sheet with one result and its current file name. You choose which app receives it.

The app includes no analytics and sets no cookies of its own. Our security policy blocks the measurement script Cloudflare can add. If Cloudflare also adds a report-only policy, your browser may report the address of a blocked script to Cloudflare, without document data.

### What stays on your device

The app remembers your theme. Files, pasted text, folder paths, form entries, search terms, workflow settings, previews, edits and results stay in tab memory. **Clear** removes the current tool’s files and download links. Your browser decides when to free memory. Clear does not delete downloads, clipboard copies or files you shared.

**Keep in workspace** saves selected results and any included originals across tools in this tab (24 files, 64 MiB total). Wi-Fi QR and code-reader results can contain passwords, so they and their in-tab handoffs have no Keep action. **Clear all** ends that task and clears the current tool too. Reloading also empties the workspace and resets the interface language. Exported tool chains contain step settings only. A wrong password can stay in its field for correction. A batch retry requires fresh passwords.

**Take a photo** uses the device’s file picker. In Read QR code, only **Start camera** requests a video stream, without audio. Scanning stops on a match, cancellation, timeout, error, hiding the tab or leaving the tool. Only the matching still becomes a selected image. You can choose an image instead. See [scanner privacy and formats](features/scanner.md).

The Tools menu lists the last five tools opened in this tab. It keeps only tool IDs. Choose **Clear history** in the menu or reload the tab to reset the list.

**Export preset** downloads the supported settings for an application or PDF workflow. Files, names, custom text, instructions, credentials, consent and results are excluded. An import is checked and previewed locally before application. The app keeps no preset library.

### Check before sharing

- **Pictures and applications.** An image metadata report can contain GPS coordinates. Re-encoding a still image omits the original tags but leaves visible details. Check the actual bytes, dimensions and legibility of each photo, signature and certificate before submitting it.
- **Application review.** Rules can count 1 KB as 1,000 or 1,024 bytes. Check your form and the actual download. Optional scan checks use a bounded local sample, without OCR or a portal lookup. Advice can be wrong and does not change the checklist verdict.
- **Bulk personalisation.** CSV values, edits and the template stay in this tab. Output pages and file names can identify recipients. Check individual PDFs, the combined document and the selected ZIP entries before sharing them.
- **Personal details.** Review pasted form requirements, age, attendance and eligibility rules yourself. Folder comparison reports include relative paths. Loan schedules, rates and growth projections reflect the figures you enter. Save or share these reports only where you want those details to appear.
- **Text, data and codes.** The Markdown preview and HTML export display raw HTML, links and images as text. Extracted links and decoded QR contents stay as text. A QR image can disclose a Wi-Fi password or contact details. A UPI code encodes what you enter; the app does not verify a payee or initiate payments. CSV exports protect possible formulas by default.
- **Archives and encryption.** ZIP files created here are unencrypted. Extraction removes folders and numbers duplicate names. File encryption uses AES-256-GCM with a password-derived key. The original file name is inside the encrypted payload. The app cannot recover a forgotten password.
- **Hidden content.** Cropping hides content. Editor marks and watermarks cover it. The original content stays in the PDF. Removing document information does not remove page content. Edit metadata changes the document’s Info fields and leaves any XMP metadata in place.
- **Reports and exports.** PDF inspector is read-only. It can report encryption and permissions when the structure is readable, without unlocking the contents. Reports can contain file names, document text or form values. Compare PDFs checks visual differences on the first 200 page pairs only; text comparison uses existing text and can miss changes in scans.
- **Search and tables.** Search uses selectable text. An exact rendered page match can still have different hidden text. Extract tables groups words by position; check the columns and edits before exporting. By default an apostrophe is added before values that could be read as spreadsheet formulas.
- **Recognition.** Make searchable reads one language per run: English, Hindi or Gujarati. Recognition and optional rotation can be wrong. You can correct the invisible text layer before saving, search or copy the words, and opt into a separate `.txt` download. Corrections do not change the page image.
- **Workflows and recovery.** The final result can include data from all selected files. Check the page order, size and readability before sharing. Repair cannot recreate missing content. Splitting book scans changes the visible page boxes and can leave the other half in the PDF.
- **Fidelity.** Rebuilding pages can lose bookmarks, links, attachments, fillable fields and accessibility tags. Shared images can remain even after you remove a page. Flattening makes visible form values part of the page. Dynamic (XFA) forms cannot be filled or flattened here. Straightening or cleaning a scan replaces the changed page with a picture. Text drawn as an image using device fonts cannot be searched. Compression can lose detail and may miss the target size. Optional document information removal still applies if compression returns the original. Large jobs can exhaust browser memory.
- **Signatures and passwords.** Changing a signed PDF invalidates its signature. The app asks for confirmation when it detects one before editing; Remove password gives a general warning. The app cannot verify signatures. Add password uses AES-256. Printing, copying and editing restrictions depend on the viewer. Remove password requires a password you know.

### Offline

An open tool can keep working offline after its files have loaded. Some features, fonts and image decoders load on demand.

Choose collections and recognition languages or the full app, then choose **Make available offline**. The background removal model is a separate choice. Only app assets are saved. **Remove offline copy** deletes the copy. Close all tabs and reopen to use an update. If your browser removes the copy to free space, you can save it again.

### Open-source components

See the third-party notices (`/third-party-notices.txt`).

## Part 2: Internal evidence (not published)

This is a coverage map, not a record of a test run or deployment. See [PROGRESS.md](PROGRESS.md) for recorded results. The Playwright specs use local `wrangler dev` by default. `PDF_BASE_URL` can point them at another origin.

### Claim → check

| Scope | Where to look | What the check covers |
| --- | --- | --- |
| PDF app and worker requests | `e2e/privacy.spec.ts`, `e2e/cases.ts`, `e2e/helpers.ts` | Iterates `TOOL_CASES` (one scenario for each of the 45 PDF tools), plus a Devanagari watermark, password errors and an invalid file. Requires observed worker traffic, same-origin `GET`/`HEAD` and no request body. Searches requests and page URLs for the synthetic marker `ESDY-LEAK-7f3a9c` and case secrets; checks for CSP and page errors. |
| Utility requests, storage and handoffs | `e2e/utilities.spec.ts`, `src/utilities/*.test.ts` | Exercises the six additional families, including the text worker, image OCR, QR round-trip, signed certificates, encryption, binary reassembly and PDF table → chart. Checks same-origin requests, methods, bodies, marker, page URLs, CSP, errors, storage keys, cache names and service worker registrations. |
| Response headers and cookies | `e2e/headers.spec.ts` | Compares CSP with `public/_headers`, checks isolation, referrer policy, asset types and caching. Looks for `Set-Cookie` on observed responses and selected paths, and checks `document.cookie` and the browser context’s cookies. |
| App files only | `scripts/manifest-lib.mjs`, `src/manifest.test.ts` | Scans built text for literal remote loads and unexpected hosts. Dynamic requests need the runtime network checks above. |
| Clear and storage | `e2e/persistence.spec.ts`, `src/job/task.test.ts`, `src/views/tool-page.test.ts` | After Clear on selected tools without offline opt-in: no storage keys except `theme`, no enumerable IndexedDB databases, caches or service worker, no Blob links or previews, and no marker in page text, fields or URL. Unit tests cover late file reads and URL revocation. |
| Download fallback | `e2e/navigation.spec.ts`, `src/lib/document-tools.test.ts` | Simulates a browser treating a result link as a navigation, checks the viewer has no opener, and saves the same ZIP twice. Extracted HTML, XML and SVG attachments use a binary download type. The native iPhone save flow needs [device testing](DEVICE-TEST.md#3-processing-and-downloads). |
| Results and explicit actions | `src/ui/results.test.ts`, `src/ui/result-actions.test.ts`, `e2e/navigation.spec.ts`, `e2e/result-actions.spec.ts` | Renames and selection changes invalidate stale archives. Checks ZIP names and handoff order, clipboard PNG conversion, file-only sharing, cancellation and denied permissions. Clipboard writes and share sheets are intercepted in tests; physical devices need separate checks. |
| Recent tools | `src/ui/tool-palette.test.ts`, `e2e/recent-tools.spec.ts` | Only known IDs are kept, in tab memory. Checks an independent tab, clear history, reload and storage keys. |
| Home previews and search settings | `e2e/home-preview.spec.ts`, `e2e/task-search.spec.ts` | Checks literal excerpts, cancellation, matching originals, one-use size settings and the absence of search and file markers in requests, URLs, logs and history. |
| Navigation and replacement | `e2e/navigation.spec.ts`, `e2e/workbenches.spec.ts`, `src/views/tool-page.test.ts` | History entries hold a numeric position only. Checks declined Back and Forward, hidden Home drafts, independent text edits, invalid UTF-8, rejected PDF replacements and continued access to previous results. |
| Application rules and presets | `e2e/portal-limits.spec.ts`, `e2e/workflow-presets.spec.ts`, `src/lib/presets.test.ts` | Compares downloaded bytes to the checklist and checks that exported JSON contains only allowed settings. Invalid or cancelled imports preserve the current task. |
| Personalisation, batch processing and scan advice | `e2e/personalise.spec.ts`, `e2e/batch-memory.spec.ts`, `e2e/scan-quality.spec.ts`, `e2e/offline-selection.spec.ts` | Exercises synthetic lists and designs, cancelled renders and ZIP reads, disposal of stale comparisons, local analysis without OCR and unchanged app-only caches after offline work. |
| Explicit file reads and capture | `e2e/inspection.spec.ts`, `e2e/scanner.spec.ts`, `e2e/headers.spec.ts` | File selection versus explicit inspection, bounded reads and cancellation. A synthetic camera stream exercises capture, teardown and inert decoded text. Camera policy is `camera=(self)`, with microphone and geolocation disabled. |
| Task boundaries | `e2e/retry.spec.ts`, `e2e/workspace.spec.ts`, `e2e/chains.spec.ts` | Failed-only retries, fresh passwords, settings-only recipes, explicit cross-route retention, separate tabs, comparisons, clear while busy and reload. |
| Local tools | `e2e/packet.spec.ts`, `e2e/workbenches.spec.ts`, `e2e/folders-media.spec.ts`, `e2e/finance.spec.ts`, `e2e/education.spec.ts` | Synthetic documents, spreadsheet formulas, inert JSON, folder paths, audio, dates and monetary inputs. |
| Optional model and offline selections | `e2e/background.spec.ts`, `e2e/offline-selection.spec.ts` | Explicit local model loading and offline choices, cold starts, missing assets, changes and recovery. |
| Password fields | `src/tools/defs/convert-tools.test.ts`, `e2e/persistence.spec.ts`, `e2e/workflows.spec.ts` | Checks clearing after success and form teardown, and retaining an incorrect password for retry. The batch test protects two PDFs, checks that the fields clear, passes both to Remove password, then verifies both downloaded PDFs and the cleared input. |
| Same-tab handoff | `src/lib/handoff.test.ts`, `src/views/home.test.ts`, `e2e/utilities.spec.ts`, `e2e/workflows.spec.ts`, `e2e/expanded-tools.spec.ts` | Checks a one-use slot, modified clicks, a pasted draft across categories, cancelled text replacements, all Split results through Rotate to Merge, extracted images to Images to PDF, filled forms to Flatten, and only the PDF after OCR with text export. |
| Inspection, forms and metadata | `src/lib/document-tools.test.ts`, `src/tools/defs/document-tools.test.ts`, `e2e/expanded-tools.spec.ts`, `e2e/tools.spec.ts` | Covers reading encryption details without decrypting, visible and hidden widgets after flattening, choice labels and saved values, untouched fields and Info entries, XMP preservation, and optional removal of title and author on Rotate. |
| Rebuilt PDF pages | `src/lib/pdf-safety.test.ts`, `src/lib/pdf-page-resources.test.ts`, `src/lib/pdf-stamp.test.ts`, `src/lib/page-workspace.test.ts` | Checks omitted file attachments and associated files, isolation of shared drawing containers, conservative blank detection, removal of demonstrably unused images and retention of ambiguous resources. |
| Recognised text | `src/tools/defs/ocr.test.ts`, `src/lib/ocr-text.test.ts`, `e2e/ocr.spec.ts`, `e2e/roadmap.spec.ts` | Exercises corrections, optional `.txt` output, search and an explicit copy action using a mock clipboard. Checks recognition with all three same-origin models and reads the Unicode layer back from downloaded PDFs. |
| Workflows and review | `e2e/roadmap.spec.ts`, `e2e/persistence.spec.ts` | Exercises mixed input order, encrypted handoff, in-memory search, bookmark destinations, camera file intake and CSV formula protection. Checks browser storage for all eleven additional tools. |
| Invalid input and cancellation | `e2e/errors.spec.ts`, `e2e/expanded-tools.spec.ts`, `src/lib/errors.test.ts` | Exercises rejected inputs, cancelling a render before running again, and switching pages rapidly then clearing the editor or crop preview. Engine errors use generic messages; validation messages must be safe to display verbatim. |
| Offline after loading | `e2e/offline.spec.ts`, `e2e/ocr.spec.ts`, `e2e/rendering.spec.ts` | Disables networking after warm-up for Merge, Rotate, Add watermark, Add password, PDF to images, Split book scans, Contact sheet, Repair and OCR. Also exercises missing tools or rendering resources and retries after cancellation. |
| Offline copy | `e2e/offline-copy.spec.ts`, `src/ui/offline.test.ts`, `src/precache.test.ts` | Checks opt-in, a versioned cache of listed assets with one OCR core, all three languages and a completion record, no marker or password in cached URLs or bodies after Add password, removal and recovery after eviction. After an offline restart, exercises Merge → PDF editor → PDF workflows, switching OCR languages, and Find & replace → QR → Read QR → ZIP. |
| Offline updates | `src/offline-worker.test.ts`, `src/ui/offline.test.ts`, `src/manifest.test.ts`, `src/precache.test.ts` | Checks denied storage, missing records and assets, worker changes, validation of HTML and OCR bytes, header-only updates, superseded caches, interrupted saves and cleanup after a successful save. The header fingerprint is build metadata; the worker does not fetch `_headers`. |
| Keyboard and accessibility | `e2e/a11y.spec.ts`, `e2e/home.spec.ts`, `e2e/expanded-tools.spec.ts`, `e2e/crop-framing.spec.ts` | Checks keyboard-only Merge, home selection, result editing, keyboard page selection, focus in Reorder, keyboard reordering in Organise, Crop and editor controls, photo framing and axe scans of Home, About, results, the offline control, selected forms and grids. |

### Scope and implementation notes

- **Hosting.** Local privacy checks allow no CSP violations. In live mode `e2e/helpers.ts` recognises specific blocked Cloudflare script events and requires observed beacon requests to fail. It tolerates report-only events only when it sees the matching Cloudflare policy header. Browser tests cannot establish what the host records about asset requests.
- **OCR.** `src/lib/ocr-engine.ts` uses `/ocr/worker.min.js`, `/ocr/core/` and `/ocr/lang/` with `workerBlobURL: false` and `cacheMethod: 'none'`. `scripts/tesseract-no-cdn.mjs` replaces CDN fallbacks with a missing same-origin path. Tesseract does not use IndexedDB.
- **Offline updates.** `public/sw.js` stores listed app files and an inventory of selected assets in versioned `pdf-esdy-offline-` caches. The cold-start control without a copy skips Firefox because its offline mode can serve the HTTP cache.
- **Test limits.** Synthetic fixtures exercise selected paths. The checks do not measure memory erasure, control saved downloads or the system clipboard, or establish results on real Safari, iOS or Android devices.

### Choice controls are radio groups (no `<select>`)

`src/ui/fields.ts` uses labelled radio groups in a `fieldset`. In Playwright’s WebKit WPE, native `<select>` styling triggered a `style-src-attr` violation. The app keeps the strict CSP.

Keep this notice, `src/views/about.ts` and `PRIVACY_LINE` in `src/copy.ts` in step. Update the evidence map when a workflow or its coverage changes.
