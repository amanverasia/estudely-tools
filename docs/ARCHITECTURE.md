# Architecture

How tools.esdy.cc is put together and why. Facts here come from the code (`src/`, `public/_headers`, `wrangler.jsonc`) and the decisions in [DECISIONS.md](DECISIONS.md). The verified results are in [PROGRESS.md](PROGRESS.md).

## Overview

```
Cloudflare Workers Static Assets (dist/, public/_headers, no Worker script)
  │ Same-origin GET/HEAD for app files
  ▼
Browser tab
  ├─ Main thread: shell, hash router, directory, PDF and utility pages
  │    ├─ Lazy families: images, applications, text, files, QR, data
  │    ├─ Find & replace ──► disposable text worker
  │    ├─ File list, controls, previews, SVG editor, image decoding, reports
  │    ├─ Task, batch and workflow runners, same-tab handoff, Blob URLs, ZIP
  │    ├─ pdf.js ──────────► shared pdf.js worker (pages and text)
  │    ├─ Page images ─────► Tesseract worker (English, Hindi or Gujarati)
  │    └─ OpsClient: typed requests, progress and results via postMessage
  └─ Ops worker (ops.worker.ts)
       ├─ pdf-lib: pages, overlays, forms, metadata, inspection, OCR text layer
       ├─ Scan correction, image and attachment extraction, JPEG compression
       └─ qpdf-wasm: AES-256 encryption, decryption, optimisation and repair
```

Nothing in this diagram crosses the network except the static files. There is no server-side code path for documents.

## Modules

| Layer | Files | Role |
| --- | --- | --- |
| App shell | `main.ts`, `shell.ts`, `router.ts`, `theme.ts`, `dom.ts`, `styles.css`, `public/theme-init.js` | Hash routes (`#/`, `#/about`, `#/<tool-id>`), theme (system → light → dark), DOM helper `h()` |
| Views | `views/home.ts`, `views/about.ts`, `views/tool-page.ts`, `views/utility-page.ts` | Home and category directories, privacy information, PDF frame and lazy utility frame |
| Directory | `tools/catalog.ts`, `ui/tool-list.ts`, `ui/tool-palette.ts`, `ui/continue.ts` | 128 unique IDs, categories, input requirements and compatible in-memory handoffs. Category membership can overlap. `#/recipes` is the workflows collection; `#/workflows` remains the PDF builder. |
| Utilities | `utilities/types.ts`, `views/utility-page.ts`, `utilities/` | 83 utilities in six families. `loadUtility` splits out substantial editors, calculators and media tools. Each `Setup` binds the controls and returns an `Operation`. Its `run` resolves to the same `OutSpec[]` as the PDF frame. |
| Language | `i18n/`, `shell.ts`, `tools/search.ts` | Local strings, mixed-script search terms, English fallback and tab-only language choice. Routes and OCR settings are independent of the display language. |
| Tool registry | `tools/registry.ts`, `tools/types.ts`, `tools/policy.ts`, `tools/defs/<id>.ts` | 45 metadata rows. `import.meta.glob` loads each definition on demand. The policy classifies effects, previews and document-information controls. |
| UI parts | `ui/*.ts` | Tool directory and palette, dropzone, file and page controls, reader, layers, scan and table previews, workflow fields, live status, results and offline control |
| Job layer | `job/task.ts`, `job/ops-client.ts`, `job/workflow.ts`, `job/pipeline.ts`, `lib/handoff.ts` | In-memory files and URLs, cancellable worker client, sequential batch runs, multi-step PDF preparation and a one-use slot for `File` objects |
| Worker | `worker/protocol.ts`, `worker/ops.worker.ts`, `worker/extensions.ts` | Typed requests and results. Jobs run in order. `merge`, `splitPdf` and `compressImages` post `{ id, progress }` for `onProgress` without settling the request. The protocol derives extension argument and result types from named exports. |
| PDF logic | `lib/pdf-ops.ts`, `lib/pdf-safety.ts`, `lib/page-workspace.ts`, `lib/document-tools.ts`, `lib/editor-ops.ts`, `lib/pdf-replace-pages.ts` | Byte operations for page copies and layouts, document inspection, extraction, forms, overlays and scan replacement |
| Image intake | `lib/image.ts`, `lib/editor-image.ts`, `lib/scan-image.ts`, `lib/scan-pixels.ts` | Decode and encode on the main thread. Deskew and Photo to scan transfer one decoded image at a time to `processScan` in the ops worker for detection, perspective correction, rotation and clean-up. Images to PDF embeds ordinary JPEG/PNG directly and redraws mirrored JPEGs and other decodable formats as PNG. |
| Rendering | `lib/render.ts`, `lib/fit-scale.ts`, `lib/open-pdf.ts` | pdf.js on the main thread. `render.ts` is browser-only; the pure parts are split out so they can be tested in Node |
| OCR | `lib/ocr-engine.ts`, `lib/ocr-lines.ts`, `lib/ocr-text.ts`, `lib/pdf-ocr.ts`, `lib/pdf-ocr-font.ts`, `tools/defs/ocr.ts` | See [OCR](#ocr) below |
| Search and review | `lib/search-pages.ts`, `lib/table-extract.ts`, `lib/page-match.ts`, `lib/page-match-render.ts` | Bounded text search, spatial grouping for CSV, page alignment and rendered duplicate suggestions |
| Print and navigation | `lib/print-tools.ts`, `lib/print-tools-options.ts`, `lib/bookmark-editor.ts` | Size-bounded copies, spread geometry, labelled grids and local outline destinations |

## Directory and utility lifecycle

The Prompt homepage shows four Quick picks. Category links route to the same directory component with a different initial list. The inline search and keyboard dialog both use `searchTools` across the full catalog. `tools/search.ts` indexes names, aliases, descriptions and collections, preserves conversion direction and tolerates a single typo when literal search fails. An empty palette promotes the five most recent valid tool IDs (tab memory only); ordinary search ignores visit order. The shell moves the dialog launcher between the search field and the header. Closing the directory aborts its document listeners.

Home suggests tools from MIME types, extensions and sizes without reading file contents. Add files uses a separate picker, so cancelling it leaves the current selection intact. The expanded list edits positions rather than names, preserving repeated picks. Each edit recomputes the suggestions and the ordered handoff. Pasted text is inspected locally for hints such as a table, JSON records, a URL or a Markdown heading. The handoff uses a temporary `File`, so the same text can become a QR, a document, a dataset or an archive entry. A category link also passes the editor draft through the one-use slot (`takeIntake`). Search terms and selection details stay out of the route.

**Inspect my files** explicitly loads `lib/inspection.ts`. Its bounded checks report findings by selection index; `ui/inspection.ts` passes compatible, ordered subsets of the original files. A new selection or leaving Home aborts outstanding work and drops the report.

**Preview** uses the bounded workspace preview machinery on one selected item without adding it to the workspace. File positions distinguish duplicates. Directory and palette size suggestions carry only a numeric request and bounds on explicit acceptance. The handoff is consumed once. Subsequent edits live in the destination controls.

The utility frame keeps the original `File` handles. It reads one text file of at most 4 MiB into the editor; the encoding converter can re-read the original bytes. File splitting uses Blob slices; joining uses Blob composition. ZIP browsing reads the directory. Extraction checks uncompressed sizes and CRCs and emits binary downloads with flat, unique names. File checksums and `.esdy` encryption use Web Crypto.

The page, editor, run and saved results have separate lifetimes. `selection` refreshes input-dependent controls. A replacement text file only takes over after a successful read. Cancelling or failing that read preserves the previous file, draft and result links. Editor abort cancels debounced previews and revokes their URLs. Cancelling or replacing a job prevents stale output from reaching `Task.setOutputs`. Editing options discards old links. Regular expression work runs in `worker/text.worker.ts`, terminated on cancellation, completion or timeout.

`pixels.ts` handles canvas bounds, encoding and JPEG size measurement for both image and application tools. `utilities/crop.ts` maps drag, pinch, keyboard and numeric controls into the oriented source image. While moving, the frame shows a thumbnail. The debounced preview uses the same crop and encoder as the final result. Replacing the photo resets the frame and releases the thumbnail and preview URL.

The exam kit assigns the first two images to the photo and signature. `lib/exam-files.ts` checks the remaining image count before reading certificate bytes. PDFs keep their positions without using image slots. `readPdf` counts and inspects PDF certificates before `runPipeline`. Image OCR shares the PDF recognition engine. QR generation/decoding, chart drawing, EXIF inspection and the certificate pipeline load on demand.

`utilities/portal-limits.ts` turns each convention into inclusive integer byte bounds before encoding or comparing. Fitting both KB conventions takes the larger minimum and smaller maximum. A strict maximum subtracts one byte. `packet-checklist.ts` receives the exact measured file for optional scan review, including any corrected copy. Interactive details use the result lifetime (`Run.resultSignal`), so a recheck, edit, Clear or navigation also cancels their work. Visual advice is separate from `assess` and the text report.

Application presets rebuild roles from validated rules, then reassign the selected originals. Applying an exam preset resets pasted instructions. In PDF workflows an explicit application resets signed-document consent and invalidates prior results. Presets serialize allowed settings rather than controls or `File` objects. **Bulk personalisation** takes one template via normal intake and a separate CSV in its editor. Its lazy entry is part of both Applications and Workflows offline.

`requirements.ts` parses application instructions for explicit review. Packet checks compare actual file measurements against rules. Signature adjustment uses the same fitted canvas for the preview and export. Photo, OMR and written sheets share physical page geometry. For **Tool chains**, the step specifications define accepted inputs, cardinality, settings, order checks and recipe import/export. `Operation.validate` prevents invalid runs before locking the form. Review dialogs are cancellable independently of the inert controls. See [application packets](features/packet.md), [print sheets](features/print-sheets.md) and [chains](features/chains.md).

**Start camera** in the code reader uses a video-only stream; `Editor.acceptFiles` feeds a matching still through normal selection. All tracks stop when capture ends, including late grants. Other tools’ camera file pickers are independent. The audio tool checks duration and channel count before decoding, reads PCM and float WAV samples directly and uses Web Audio for other codecs, resampling and preview. It writes the selected sample range as PCM WAV. The JSON and background removal tools terminate dedicated workers on cancellation. Only background removal explicitly requests `/models/matte.json`.

## PDF processing and fidelity

- **Copy.** `copyKept` temporarily detaches cross-page references, file attachments and associated files, copies pages, retargets supported internal links and drops orphan page objects. When copying a subset, `pdf-page-resources.ts` checks retained pages, nested forms and annotation appearances for uses of shared images and forms. It keeps uncertain resources. `saveCopy` flushes and prunes unreachable objects. Organise and Interleave group copies by source before assembling the output.
- **Page selection.** Organise starts with the first PDF. `form.updateFiles` makes new sources available for insertion without losing edits. Removing or reordering sources resets the workspace. Remove blank pages preselects candidates from `findBlankPages`. `page-content.ts` joins decoded streams and handles supported 8-bit PNG and TIFF predictors. Pages with unexpected operators, annotations or uncertain decoding are kept. The user can narrow the list before Run. `removeBlankPages` checks the selection again and refuses to remove every page.
- **Print.** Split by size grows a candidate range, then bisects the gap to the first oversized range. It returns the actual measured bytes, with progress by page. Split book scans copies both halves together and changes their media and crop boxes in displayed coordinates. The hidden content remains. Resize, N-up, Contact sheet and Booklet use `page-layout.ts` to place pages from one copy per source, sharing resources. A long-edge booklet turns the whole back sheet, including padding. Rebuilding can lose annotations, interactive fields, bookmarks and accessibility tags.
- **Scan.** Photo to scan detects paper edges or accepts four normalised points keyed by the in-memory input ID. Deskew replaces changed pages with images and copies the rest. Both use `processScan` for tone and geometry adjustments. `scan-preview.ts` coalesces changes against an 800-pixel preview, ignoring stale replies without terminating the shared worker. A full-resolution pass uses the selected settings at Run.
- **Edit.** Crop takes rotation and `/UserUnit` into account. The editor keeps page-local selections, additions in paint order and undo history in memory. The Layers list is front first. Snapping and alignment operate on displayed bounds. `preparePageForDrawing` isolates mutable content arrays and resource maps before drawing over a page. Neither cropping nor covering an area removes underlying data. Fill and Edit metadata compare against the initial browser controls and send only changes. Fill saves choice export values and draws labels. Flatten omits hidden and print-only widgets and rejects changing visibility. Metadata edits affect Info, not XMP. Edit bookmarks converts an outline to ordered title/page/level entries, then writes linked Unicode outlines with local whole-page destinations.
- **Read.** PDF reader renders only the current page. Search streams pdf.js text items, retaining counts and short excerpts rather than a document index. The reader lends its open document; collection search opens files sequentially. Export sends only needed sources and page references to `organisePages`. Extract tables groups positioned words by row and column within a region. The editable CSV preview quotes every cell and by default prefixes possible spreadsheet formulas with an apostrophe.
- **Compare.** Smart matching uses text and/or visual fingerprints to align ordered pages around insertions and deletions. Above 200 pages per PDF, pairing falls back to page number. The visual pass checks the first 200 pairs and returns at most 50 difference images (64 MiB total). Find duplicate pages suggests similar pages and checks equal-size candidates for matching rendered pixels. Nothing is preselected.
- **Inspect and recover.** The inspector asks the worker for `inspectDocument`, distinct from the intake safety check. Encryption revision and permissions may be visible even when text, metadata, form values and attachments cannot be read. Repair tries a qpdf rewrite. On structural failure for an unprotected file it tries a sequential pdf-lib reconstruction and another qpdf rewrite. The worker reopens the result with pdf-lib for a page count. Structural success does not guarantee content fidelity.
- **Compress.** `pdf-compress.ts` and `canvas-codec.ts` re-encode eligible pictures in the ops worker, keeping replacements only when smaller. Quality, dpi and grayscale apply to that step. `optimizePdf` tries a qpdf rewrite. A KB target can trigger lower-quality and lower-resolution attempts from the original bytes; it is not guaranteed. The first-file preview compares page 1 and file sizes before optional metadata removal.

### Workflows and submission

`job/workflow.ts` processes a **batch** independently per file. `job/pipeline.ts` instead produces **one PDF** from an ordered, mixed selection. `lib/submission.ts` counts each image as one page, calculates the starting page of each source and validates destinations before processing. Optional form flattening runs before combining. Contiguous image groups are converted together, with a separate scan mode. Each step consumes the previous step’s PDF in memory and shares the job signal. The builder validates ordering before Run: deskew before OCR, stamps after both, bookmarks after deskew and resize, password last.

Submission skips unnecessary compression, checks the final byte count and optionally inspects each output page for A4. Workflow compression also compares its target against the final download, after any subsequent steps. Generic metadata removal is disabled for these tools and Split by size to avoid invalidating a measurement or reopening encrypted data. `OutSpec.protected` is carried through `Task` for compatible handoffs. No recipe, search term or intermediate file is persisted.

### Controls and accessibility

The shell focuses the new heading after a route change. On category pages the directory heading follows the file bar, so the shell focuses `main` to keep the bar reachable on the next Tab. The shared form uses labelled controls, visible focus rings and a polite status region. Results receive focus when ready. Move buttons provide an alternative to dragging.

The shared page selector synchronises the range field and thumbnails, omitting the grid above 300 pages. One Tab stop covers the picker; arrows, Home and End move focus without changing the selection. PDF to text, PDF to images, Make searchable and Deskew [bound the preview grid](features/batchMemory.md) and drain it through `withBatchRenderer` before opening the export document. Reorder and the selected-file list move the existing row and leave external file drops to the page. Organise shows 60 cards at a time with a roving tab stop and a live selection count. Crop synchronises four numeric margins with a movable box over one preview page. The editor offers keyboard navigation, movement and resizing. See [TOOLS.md](TOOLS.md#working-with-files-and-pages) for shortcuts.

## Watermark text and scripts

`winansi.ts` checks whether Helvetica can encode a stamp. For other scripts, `stamp-image.ts` uses Canvas 2D and the visitor’s fonts, then sends a PNG to the worker. `pdf-stamp.ts` embeds a text watermark once for the chosen pages. Page numbers can require a different image per page; the editor can require one per line. Those images are not selectable text.

## OCR

`tools/defs/ocr.ts` processes selected pages in order:

1. **Render.** By default, skip pages with at least 40 characters of selectable text (`getTextContent`). `renderPageImage` draws each other page as displayed using pdf.js at 300 dpi, capped at about 16.7 MP.
2. **Recognise.** `ocr-engine.ts` starts one Tesseract LSTM worker using same-origin `/ocr/` assets, `workerBlobURL: false` and `cacheMethod: 'none'`. It serialises model changes and allows only `eng`, `hin` and `guj`. Optional orientation detection tries extra turns on doubtful pages and retains a clearly better score. `ocr-lines.ts` drops words scored below 20 and records word boxes and line baselines.
3. **Review.** An optional dialog pauses the run. `ocr-text.ts` maps corrected words back to existing boxes where possible and estimates positions for rewritten lines. Recognition, orientation and positioning can be wrong.
4. **Write.** The ops worker applies accepted page rotations, then `addTextLayer` maps pixel coordinates back to PDF user space. It appends invisible text (`3 Tr`) without repainting the page. `pdf-ocr-font.ts` embeds Tesseract’s GlyphLessFont with a CID font and a ToUnicode mapping so viewers can extract Indic scripts and combining marks. Recognised text can be searched and copied in the results; a separate UTF-8 `.txt` is opt-in, off by default, and requires words to export.

**Cancel** stops waiting and discards results. Tesseract can finish the current page in the background; the next run reuses the engine. `dispose` calls `stopOcrEngine()` when leaving the tool. “Stop and keep what’s done” (`ctx.finish`) finishes the current page, writes a partial result and stops the batch before the next file. Startup and recognition failures map to `OcrLoadError` and `OcrError`.

## Data lifecycle

Document data stays in tab memory. The only application-managed persistence is the `theme` preference and, on request, an offline cache of app assets. Downloads, explicit clipboard copies and files passed to the system share sheet are outside the task.

1. **Select.** Home suggests tools from names and MIME types. The tool page accepts PDFs, images or an ordered mix. “Take a photo” uses a file picker with `capture="environment"`, not a media stream. After checking the image count, a temporary `Task` reads files sequentially. Only a successful intake replaces the previous selection, form and download links. Generation checks prevent late reads after Clear. Only PDFs are inspected. Tools requiring a count call `pageCount` or, for modifying tools, `readPdf`, which returns the count, safety report and lent input buffer in one trip. Remove password, Repair and PDF inspector bypass ordinary page-count intake. Text intake validates UTF-8 before replacing an edited draft. Text encoding can also use the original bytes.
2. **Prepare.** `toolPolicy()` distinguishes `copy`, `rebuild`, `edit`, `read`, `create` and `unlock`. It drives notices, confirmation for detected signatures, previews and whether `stripInfo` is available. `form()` receives files and an abort signal; `WorkerFormTool` also has `ops` for pre-run reads such as metadata, form fields and blank-page candidates. Rebuilding the form aborts pending work and releases preview resources.
3. **Preview and run.** Watermarks and numbers preview the first selected page; compression previews before and after. Rotate, Resize, Crop, N-up and Booklet opt into side-by-side previews, refreshed after a 400 ms pause. Preview uses the first file without creating download links. Run discards prior results and locks inputs. `multiple` passes a set of files together; `batch` uses `runBatch` to read options against each file’s page count, process sequentially and keep successful outputs as Blobs. Early finish keeps completed work. Ordinary worker inputs are copied for reuse. Eligible result buffers are transferred back.
4. **Results.** Where selected, `stripInfo` removes Info and document XMP from PDF results. `Task.setOutputs()` assigns unique names, keeps Blobs and creates object URLs. `ctx.warn` supplies notes and `ctx.detail` supplies local report or review DOM. The result view owns the checked subset and its ZIP. On request `zipBlobs` checks classic ZIP limits including header sizes before feeding 1 MiB slices to fflate. Changing the selection, renaming a selected result or leaving the page aborts a stale archive and revokes its URL. Download links, including the ZIP, target a separate tab with `noopener` if a browser treats the download as navigation. HTML, XML and SVG attachments are offered as binary downloads. Explicit Copy image and Share actions use the browser clipboard (PNG) or file sharing API where available.
5. **Handoff.** Home, its keyboard palette and “Use in another tool” pass `File` objects through `setPending`/`takePending`, never through the hash or storage. `continueWith` filters destinations by selected types, counts and sizes, then promotes up to three actions by source and format. `lib/file-limits.ts` shares size limits with the lazy utility modules. Split file only offers reassembly for a complete set. Non-UTF-8 results from Text encoding skip UTF-8 editors. `File` objects are created on an ordinary click with the latest output names. Make searchable passes only its checked PDFs; optional text files can be saved before navigation. Protected PDFs offer only Remove password and, for a single PDF, PDF inspector. A new tab starts empty.
6. **Clear or leave.** Clear confirms when results exist, aborts intake, resets the form and drops the task. During a run use Cancel first. `main.ts` checks `isDirty()` before in-app navigation and handles `beforeunload`. `router.ts` marks history entries with a numeric position only. Declining Back or Forward restores the previous position without disposing the live view. An explicit handoff carries the results instead. Route disposal also calls `ToolDef.dispose`, terminates the ops worker and removes the view. Memory reclamation belongs to the browser.
7. **Retry and passwords.** [Retry failed items](features/retry.md) reuses successful blobs by stable input ID, preserving edits and checkmarks. Each attempt has a separate outcome map so Cancel can restore prior results. Changing settings or replacing inputs invalidates retry. Batch passwords clear on completion or cancellation. Single-file errors can leave the field available for correction.
8. **Explicit workspace.** [Keep in workspace](features/workspace.md) retains the chosen blobs and optionally originals across routes. The workspace caps total file bytes at 64 MiB and item count at 24. It owns temporary preview and download resources separately from the current task. Workspace branches reuse `continueWith` and the one-use intake slot, confirming replacement of current work including Home drafts. **Clear all** dispatches `tools-clear-workspace` to the current view; both tool frames tear down idle and active workers. Page exit also discards kept files. `beforeunload` checks both active work and kept files.
9. **Handoff compatibility.** `lib/handoff.ts` carries restrictions with the result Blob, next File, buffered PDF input and kept copies by weak identity. A code that might contain a password stays out of the workspace even through another tool. Batch rename preserves the non-UTF-8 flag, the JSON workbench’s flat-record check and split group identity/order. The tags hold no file references, names or text.

## Worker lifecycle and cancellation

- Each tool page creates **one** `OpsClient`, which owns **one** module worker (`ops.worker.ts`). The worker is spawned lazily on the first `warm()` or `run()`.
- The worker dispatches by operation name. `encryptPdf`, `decryptPdf`, `optimizePdf` and `repairPdf` use qpdf. `compressImages` loads its canvas codec separately. Other operations resolve against the pdf-lib modules and `extensions.ts`.
- The worker sends `{ name, message }` and drops library error text that could quote document data. Only `ValidationError` and `UnsupportedTextError` retain their display messages. `OpsClient` rebuilds an `Error`; `userMessage()` maps errors by name because they cross a worker boundary.
- Aborting a pending `OpsClient.run()` terminates the worker and rejects all pending calls (`CancelledError`), including a pdf-lib save that cannot otherwise be interrupted. The next call respawns and re-warms the worker, reusing any qpdf wasm bytes kept by the client. Main-thread loops check their signals separately.
- pdf.js uses a separate shared worker. Cancellation destroys a pending document load or cancels the active render, then releases the canvas. Editor and Crop also cancel a superseded page preview while keeping the open document for the new page.
- A worker crash (`onerror`) rejects pending calls the same way.
- Each qpdf job creates a **new** qpdf instance (`lib/qpdf-ops.ts` calls the factory per run), and the instance is discarded afterwards.

## Warm-up and offline processing

An open tool can process files offline once the assets needed for that operation are loaded:

- **Engine warm-up.** The tool page loads its definition alongside `ops.warm()` for the registry’s `pdf` and/or `qpdf` parts. **Try again** starts a fresh worker after a failed import and retains the pending selection. Some helpers still load on first use. Make searchable warms the chosen OCR language (English by default). With a selective offline copy it warms only saved languages; Run can request an unsaved model online. The workflow loads OCR only when the step runs. A full offline copy includes all three recognition languages.
- **qpdf wasm kept in memory.** qpdf-wasm fetches its `.wasm` every time it creates an instance. Chromium's offline mode blocks cached responses too, so the "fetch once and rely on the HTTP cache" approach fails offline. Instead, the worker fetches the wasm once and serves it from memory through `serveFromMemory()` (`lib/memory-fetch.ts`). Every later instance gets the bytes from memory and never touches the network.
- **One shared pdf.js worker.** `render.ts` starts one `PDFWorker` (`warmRenderer()`) and reuses it for every document. A worker that already runs does not download its script again. A worker that fails to start is not reused.
- **Tool chunks.** PDF definitions and utility families load on demand. If a chunk cannot be loaded, the page asks the visitor to check their connection and reload.
- **pdf.js data files.** `RecordingBinaryDataFactory` (`lib/pdfjs-data.ts`, `useWorkerFetch: false`) fetches standard fonts, cMaps and wasm decoders on demand, keeping them in memory. `warmRenderer()` also tries two Foxit serif fonts. The shared render helper notices resource failures during rendering and throws `MissingResourceError`. ICC profiles fetched separately by pdf.js are not tracked by this helper.
- **Cold start.** Only “Make available offline” registers `public/sw.js`. The [offline graph](features/offline.md) maps built assets to collections, engines and languages, counting shared files once. `scripts/precache.mjs` writes the versioned allowlist. The worker caches selected app files and their inventory, never documents. The matte model is separate even for the full app. Updates wait for old tabs to close; removal unregisters the worker and deletes its caches. See [PRIVACY.md](PRIVACY.md) and [offline decisions](DECISIONS.md#offline-copy).

## Headers, CSP and isolation

`public/_headers` is applied by Workers Static Assets. The policy is:

| Header | Value (summary) | Why |
| --- | --- | --- |
| `Content-Security-Policy` | `default-src 'self'`; `script-src 'self' 'wasm-unsafe-eval'`; `worker-src 'self'`; `connect-src 'self'`; `img-src 'self' blob:`; `style-src 'self'`; `font-src 'self'`; `object-src 'none'`; `base-uri 'none'`; `form-action 'none'`; `frame-ancestors 'none'` | Allows local previews and WebAssembly compilation without JavaScript `eval`. `connect-src` restricts fetches to this origin. |
| `Cross-Origin-Opener-Policy` | `same-origin` | Together with COEP, enables cross-origin isolation (`e2e/headers.spec.ts`) |
| `Cross-Origin-Embedder-Policy` | `require-corp` | As above. The repo does not record which feature needs it |
| `Cross-Origin-Resource-Policy` | `same-origin` | Other sites cannot embed the files |
| `Referrer-Policy` | `no-referrer` | No referrer leaves the page |
| `X-Content-Type-Options` | `nosniff` | |
| `Permissions-Policy` | `camera=(self), microphone=(), geolocation=(), interest-cohort=()` | Allows a [camera request](features/scanner.md) only on this origin. The browser controls permission. |
| `Cache-Control` | `no-cache` for pages; `/assets/*` immutable for a year; `/pdfjs/*` and `/ocr/*` `no-cache` (ETag revalidation) | Vite output is content-hashed, so it can be cached forever. pdf.js data and OCR engine files are not hashed, so they are revalidated on every use to never mix versions after an upgrade |

The tests read `public/_headers` and assert that the served CSP is exactly that text. A missing `.js` path returns 404, never `index.html` (`wrangler.jsonc` sets `not_found_handling: "none"`).

The UI uses radio groups instead of `<select>` (WebKit reports an inline-style CSP violation for `<select>`). See [PRIVACY.md](PRIVACY.md#choice-controls-are-radio-groups-no-select).

## Wrangler and hosting

`wrangler.jsonc` declares only static assets (`directory: ./dist`), the `tools.esdy.cc` custom-domain route for `tools-esdy`, and observability off. There is no `main` entry, no bindings, and no Worker script. [RELEASE.md](RELEASE.md) lists the checks that keep it that way.

## How to add a tool

**Utility:** add a unique ID and intake bounds in `src/tools/catalog.ts`, implement the family `Setup` in `src/utilities/` and add coverage in `e2e/utilities.spec.ts`. Reuse the common controls, cancellation signal, result frame and worker client. Check the keyboard path, narrow layouts, privacy, same-tab destinations and offline assets. Update [the checklist](../todo.md) and follow steps 7–9 below.

**PDF tool:** keep these steps in order; the e2e entries depend on the definition file.

1. **Engine code.** If the tool needs a new PDF operation, write it as a pure function in `src/lib/`, with unit tests next to it (`*.test.ts`).
2. **Worker contract.** Export ordinary PDF operations by name from `src/worker/extensions.ts`. For custom dispatch (e.g. qpdf, codecs or progress), update `OpArgs`/`OpResult` in `src/worker/protocol.ts` and `src/worker/ops.worker.ts`.
3. **Registry and policy.** Add the id to `ToolId` in `src/tools/types.ts`, an effect in `src/tools/policy.ts` and a row in `src/tools/registry.ts`. Set `accept`, `multiple` or `batch`, file-count bounds, `warm` and `needsPageCount` for the workflow. Check previews, notices and handoffs.
4. **Definition file.** Default-export a `ToolDef` (or `WorkerFormTool` for pre-run worker reads) from `src/tools/defs/<id>.ts`. `form()` builds labelled, keyboard-operable controls. `read(pageCount?)` validates options, `run()` returns `OutSpec[]`. Honour abort signals and clean up any previews. The glob picks up the definition automatically.
5. **Unit test.** Test the engine function and the defs file (for example in `src/tools/defs/*.test.ts`, following `page-tools.test.ts`).
6. **E2E entries.**
   - Add one entry to `TOOL_CASES` in `e2e/cases.ts` (files, `fill()`, secrets). This also adds the tool to the network-privacy spec, `e2e/privacy.spec.ts`, which loops over every case.
   - Add functional tests in `e2e/tools.spec.ts` or `e2e/expanded-tools.spec.ts`, cross-tool flows in `e2e/workflows.spec.ts` and relevant accessibility and error cases in `e2e/a11y.spec.ts` and `e2e/errors.spec.ts`.
   - Add the tool to `OFFLINE_TOOLS` in `e2e/offline.spec.ts` if it should work offline, and to the list in `e2e/persistence.spec.ts` if it holds document data.
   - Add any new fixture to `scripts/make-e2e-fixtures.mjs` or `tests/fixtures/`. Fixtures must be synthetic.
7. **Privacy check.** Confirm the tool sends no document data (the privacy spec must pass), and that any new user-facing error avoids echoing names or contents.
8. **Docs.** Update [README.md](../README.md), [TOOLS.md](TOOLS.md) (table, options and limits), [PRIVACY.md](PRIVACY.md) (evidence) and the About page. Report only measurements actually taken.
9. **Verify.** `npm run verify`, then `npm run e2e` on all browser projects. Record the results in [PROGRESS.md](PROGRESS.md).
