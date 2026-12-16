# Estudely Tools — roadmap

Free, local and account-free. Process inputs and pass results between tools in the same tab. Fetch only same-origin app assets. Keep offline use opt-in and cache only app files, never user data.

Check a tool off after verifying its workflow. Each route has one checklist entry; related modes, formats and presets stay together. The stages below set priorities, not a target tool count.

**Current build: 128 tools.** The [01 Prompt design](docs/designs.html) opens with four Quick picks. Search the full directory, choose **More → All tools**, or use **More → Workflows**. See [tool limits](docs/TOOLS.md) and [verification notes](docs/PROGRESS.md).

Recent improvements:

- [Editable size requests](docs/features/taskSearch.md), [Home file previews](docs/features/homePreview.md), [exact application limits](docs/features/portalLimits.md) and [lower-memory batches](docs/features/batchMemory.md).
- [Settings-only presets](docs/features/workflowPresets.md), [bulk personalisation](docs/features/personalise.md) and [optional scan checks](docs/features/scanQuality.md).

## Inherited PDF toolkit

### Organise, read and compare

- [x] Merge PDFs (`#/merge`) — combine documents in a chosen order.
- [x] Split PDF (`#/split`) — split by page ranges or every N pages.
- [x] Extract pages (`#/extract`) — save a selection as a new PDF.
- [x] Delete pages (`#/delete`) — remove unwanted pages.
- [x] Reorder pages (`#/reorder`) — drag pages or use move controls.
- [x] Rotate pages (`#/rotate`) — turn selected pages or whole documents.
- [x] Organise pages (`#/organise`) — insert, duplicate and rearrange pages across documents.
- [x] N-up PDF (`#/n-up`) — fit multiple pages on one sheet.
- [x] Booklet maker (`#/booklet`) — arrange pages for folding and printing.
- [x] Interleave PDFs (`#/interleave`) — alternate pages from two sources.
- [x] Split by bookmarks (`#/split-bookmarks`) — save bookmarked sections separately.
- [x] Remove blank pages (`#/blank-pages`) — review likely blanks before removal.
- [x] Compare PDFs (`#/compare`) — inspect changed, added and missing pages.
- [x] PDF workflows (`#/workflows`) — run a preset or arrange custom steps.
- [x] PDF reader (`#/reader`) — zoom, search and save the current page.
- [x] Search across PDFs (`#/search`) — collect matching pages from several documents.
- [x] Find duplicate pages (`#/duplicates`) — review similar pages and choose copies to remove.
- [x] Split by size (`#/split-size`) — group consecutive pages under a requested KB limit where possible.
- [x] Split book scans (`#/split-spreads`) — separate two-page spreads into reading order.
- [x] Contact sheet (`#/contact-sheet`) — print numbered page thumbnails.

### Convert, scan and extract

- [x] Images to PDF (`#/images-to-pdf`) — combine pictures into one document.
- [x] PDF to images (`#/pdf-to-images`) — export pages as PNG or JPEG.
- [x] Make searchable (`#/ocr`) — add a text layer using English, Hindi or Gujarati OCR, one language per run. Review for recognition errors.
- [x] PDF to text (`#/pdf-to-text`) — export selectable text.
- [x] Extract images (`#/extract-images`) — save embedded pictures.
- [x] Extract attachments (`#/attachments`) — save embedded files.
- [x] Photo to scan (`#/photo-scan`) — correct perspective and clean up document photos.
- [x] Submission-ready PDF (`#/submission`) — combine photos and PDFs, fit to A4 and check a size limit.
- [x] Extract tables (`#/tables`) — select a table, review the cells and export CSV.

### Edit and repair

- [x] Add watermark (`#/watermark`) — stamp text on pages.
- [x] Page numbers (`#/page-numbers`) — position numbers in headers or footers.
- [x] Compress PDF (`#/compress`) — adjust image quality and compare actual file sizes. Savings depend on the file.
- [x] Crop PDF (`#/crop`) — change visible edges; hidden content remains in the file.
- [x] Resize PDF (`#/resize`) — fit pages to a different paper size.
- [x] Edit metadata (`#/metadata`) — update title, author, subject and keywords.
- [x] Flatten forms (`#/flatten`) — make supported fields part of the page.
- [x] Fill PDF forms (`#/fill-forms`) — complete fields and save a copy.
- [x] PDF editor (`#/editor`) — add text, images, shapes, highlights and freehand marks.
- [x] Image watermark (`#/image-watermark`) — place a logo or picture on pages.
- [x] Deskew scans (`#/deskew`) — straighten tilted pages.
- [x] Edit bookmarks (`#/bookmarks`) — organise headings and set page destinations.
- [x] Repair PDF (`#/repair`) — try to recover readable pages from a damaged document.

### Inspect and protect

- [x] PDF inspector (`#/inspect`) — inspect page sizes, properties, encryption and embedded features.
- [x] Add password (`#/protect`) — require a password to open the PDF.
- [x] Remove password (`#/unlock`) — save an unlocked copy using the known password.

## Current build

### Stage 1 · Images

- [x] Compress image (`#/compress-image`) — preview JPEG or WebP quality and compare actual sizes.
- [x] Resize image (`#/resize-image`) — scale by pixels, percentage or physical dimensions at a chosen DPI.
- [x] Image converter (`#/convert-image`) — export JPEG, PNG or WebP; read AVIF where the browser can decode it.
- [x] Crop image (`#/crop-image`) — frame a free crop or use a preset aspect ratio.
- [x] Target image size (`#/target-size`) — try to fit a JPEG within a custom KB range and report the result.
- [x] Bulk image processor (`#/bulk-images`) — strip original metadata, resize, convert to WebP where available, rename sequentially and save a ZIP.
- [x] HEIC to JPG (`#/heic-to-jpg`) — convert phone photos where the browser can decode HEIC.
- [x] Remove metadata (`#/strip-exif`) — rebuild pixels without original EXIF, camera or GPS tags.
- [x] Image metadata (`#/image-info`) — inspect dimensions, camera, dates and location tags.
- [x] Watermark photos (`#/stamp-images`) — stamp text or a logo on one photo or a batch.
- [x] Compare images (`#/compare-images`) — compare side by side, use a slider and export pixel differences.
- [x] Stitch images (`#/stitch-images`) — join pictures horizontally or vertically.
- [x] Screenshot editor (`#/annotate`) — mark up with arrows, text, highlights and blur.
- [x] Image to text (`#/image-to-text`) — run English, Hindi or Gujarati OCR, one language at a time, and review the recognised text for mistakes.
- [x] Colour palette (`#/palette`) — extract dominant colours and HEX values.
- [x] Image splitter (`#/split-image`) — divide an image into rows and columns.
- [x] Favicon generator (`#/favicon`) — generate square PNG icons from 16 to 512 px.
- [x] Rotate & flip (`#/rotate-image`) — turn or mirror pictures.
- [x] Remove background (`#/background`) — opt into a local colour model, check the edges and save transparent PNG.

### Stage 1 · Applications & exams

- [x] Exam application kit (`#/exam-pack`) — review pasted rules, prepare a photo, signature and optional certificates PDF and recheck corrected parts.
- [x] Application packet (`#/packet`) — assign files to rules, inspect actual formats, dimensions, pages and sizes and correct mismatches.
- [x] Application photo (`#/form-photo`) — crop to custom pixel dimensions and check the final JPEG against the requested KB range.
- [x] Signature resizer (`#/signature`) — fit a handwritten signature on white, adjust shadows and try to meet a JPEG size range.
- [x] Passport photo maker (`#/passport`) — specify dimensions in millimetres and lay out copies on A4.
- [x] Photo requirements (`#/check-photo`) — check actual format, dimensions and byte size against the form.
- [x] Photo & signature sheet (`#/photo-signature`) — place both images on one A4 sheet.
- [x] ID card on A4 (`#/id-card`) — arrange front and back scans for printing.
- [x] Age eligibility (`#/age-cutoff`) — check completed years against the allowed range on a cutoff date.
- [x] Exam marks (`#/marks`) — score correct, incorrect and unanswered questions with negative marking.
- [x] Photo sheets (`#/photo-sheets`) — print a batch at a common size on one or more pages.
- [x] Bulk personalisation (`#/personalise`) — position CSV values on a template and save individual or combined PDFs.
- [x] OMR sheets (`#/omr`) — print numbered A4 practice sheets with answer bubbles.
- [x] Written answer sheets (`#/answer-sheets`) — set marks and ruled or blank writing space per question.
- [x] Attendance (`#/attendance`) — project attendance and count classes needed or available to miss.
- [x] Eligibility checklist (`#/eligibility`) — check age, marks, adjustments and event dates against entered rules.

### Stage 2 · Text & writing

- [x] Word counter (`#/word-count`) — count words, characters, sentences and lines; estimate reading time.
- [x] Case converter (`#/case`) — switch between lower, upper, sentence and title case.
- [x] Compare text (`#/text-diff`) — show lines added and removed.
- [x] Remove duplicate lines (`#/unique-lines`) — keep first occurrences in order.
- [x] Sort & shuffle lines (`#/sort-lines`) — sort naturally, reverse or randomise.
- [x] Clean whitespace (`#/whitespace`) — tidy extra spaces, tabs and blank lines.
- [x] Remove line breaks (`#/unwrap`) — join wrapped PDF text while keeping paragraphs.
- [x] Find & replace (`#/replace`) — match literal text or regular expressions.
- [x] Markdown editor (`#/markdown`) — preview Markdown live and export HTML or Markdown.
- [x] Text to PDF (`#/text-pdf`) — print plain text on A4 pages.
- [x] Unicode inspector (`#/unicode`) — inspect characters, code points and UTF-8 bytes.
- [x] Invisible characters (`#/invisible`) — reveal zero-width characters, formatting marks and non-breaking spaces.
- [x] Text encoding (`#/encoding`) — convert UTF-8, UTF-16 and Windows-1252 text files.
- [x] Numeral converter (`#/numerals`) — switch between English, Hindi (Devanagari) and Gujarati digits.
- [x] Extract emails & links (`#/extract-links`) — collect unique addresses and URLs as text.
- [x] Lorem ipsum (`#/lorem`) — generate placeholder paragraphs.

### Stage 2 · QR codes

- [x] QR code generator (`#/make-qr`) — encode text or a URL as a downloadable static code.
- [x] Read QR code (`#/read-qr`) — scan QR codes and barcodes from images or an explicitly started camera without following links.
- [x] Wi-Fi QR code (`#/wifi-qr`) — encode network details for printing.
- [x] Contact QR code (`#/contact-qr`) — create a vCard with name, phone and email.
- [x] UPI QR code (`#/upi-qr`) — encode payee, UPI ID and an optional rupee amount.
- [x] Bulk QR codes (`#/bulk-qr`) — turn the first column of a CSV into a batch of PNG codes.

### Stage 2 · Files & archives

- [x] Create ZIP (`#/zip`) — bundle selected files into one archive.
- [x] Extract ZIP (`#/unzip`) — unpack and save individual entries.
- [x] Browse ZIP (`#/browse-zip`) — list names and sizes without unpacking.
- [x] Batch rename (`#/rename`) — number files in order with a custom prefix and suffix.
- [x] File checksum (`#/checksum`) — generate and verify SHA-256, SHA-384 and SHA-512 digests.
- [x] Find duplicate files (`#/duplicate-files`) — group matching sizes and SHA-256 digests.
- [x] Identify file type (`#/file-type`) — inspect file signatures independently of extensions.
- [x] File metadata (`#/file-info`) — inspect names, byte sizes, modification dates and browser types.
- [x] Split file (`#/split-file`) — produce numbered binary parts.
- [x] Rejoin files (`#/join-files`) — assemble parts byte for byte in the chosen order.
- [x] Compare files (`#/compare-files`) — locate the first differing byte.
- [x] Encrypt or decrypt (`#/file-lock`) — protect a file with a password or open an Estudely encrypted file.
- [x] Folder size (`#/folder-size`) — visualise space used by folders and files.
- [x] Compare folders (`#/compare-folders`) — compare relative paths, verify matching bytes, filter and export a report.
- [x] Tool chains (`#/chains`) — reorder cross-collection steps, review intermediate choices and import or export settings-only recipes.

### Stage 3 · Data & tables

- [x] Clean CSV (`#/clean-csv`) — preview rows, trim values, remove duplicates, sort and filter.
- [x] CSV ↔ JSON (`#/csv-json`) — convert tables to JSON records and back.
- [x] Chart from CSV (`#/chart`) — plot a numeric column as a bar or line chart and export PNG.
- [x] Column statistics (`#/stats`) — summarise a column with sum, mean, median, minimum and maximum.
- [x] Table to CSV (`#/table-csv`) — paste cells copied from a web table or spreadsheet and download CSV.
- [x] CSV editor (`#/csv-editor`) — edit, reorder and undo changes to cells, headers, rows and columns.
- [x] JSON workbench (`#/json-workbench`) — validate, browse, format and minify without rounding numbers or dropping repeated keys.

### Stage 4 · Calculators

- [x] Rupees in words (`#/rupees`) — format Indian-grouped values and spell rupees and paise.
- [x] GST calculator (`#/gst`) — break down inclusive or exclusive prices and split the tax.
- [x] Loans & growth (`#/finance`) — compare EMI schedules including fees, and estimate SIP or compound growth.

### Stage 5 · Audio

- [x] Trim audio (`#/trim-audio`) — seek, preview a precise range and save a PCM WAV.

## Backlog · Stage 1 — images and application preparation

- [ ] AVIF encoding — add an AVIF output option to Image converter and compare quality and file size.

## Backlog · Stage 2 — text, QR codes, barcodes and files

- [ ] Calendar event QR code — encode title, location, start, end and time zone as a static event.
- [ ] Barcode generator — select a symbology, validate the value and save a printable code.

## Backlog · Stage 3 — developer and data tools

### Data & tables

- [ ] CSV to HTML table — create copyable table markup with escaped cell values and column headings.
- [ ] Merge CSV files — align headers, preview mismatches and append rows.
- [ ] Split CSV — divide by row count or by distinct values in a column; keep headers in each part.
- [ ] Dataset comparison — match rows by key and show additions, removals and changed cells.
- [ ] Data cleanup presets — extend Clean CSV to standardise inconsistent dates, numbers, casing and missing values.
- [ ] Column extractor — select and reorder fields for a smaller CSV.
- [ ] Pivot table generator — group rows and columns, then count, sum or average values.
- [ ] Random sample generator — draw a number or percentage of rows without replacement.
- [ ] Local SQL playground — use SQLite WASM in memory to query imported tables and export results.

### Developer

- [ ] JSON diff — compare nested values by path and distinguish added, changed and removed keys.
- [ ] Encoding and decoding — switch between Base64, URL encoding, HTML entities and Unicode escapes.
- [ ] Unix timestamp converter — translate seconds or milliseconds into dates and times across time zones.
- [ ] Identifier generator — create UUIDs, ULIDs and random strings with a chosen length and alphabet.
- [ ] Code formatter — format HTML, CSS, JavaScript and SQL with configurable indentation.
- [ ] JSON ↔ YAML — convert structured values in either direction.
- [ ] XML ↔ JSON — map elements, attributes and text; preview the result before export.
- [ ] Regex tester — highlight matches and capture groups interactively and preview substitutions.
- [ ] JSON to TypeScript — infer interfaces and types from sample records.
- [ ] Mock data generator — choose fields and row count; export synthetic JSON or CSV.
- [ ] Cron builder and explainer — build a schedule, describe it in words and preview upcoming runs.
- [ ] Number base converter — convert between binary, hexadecimal, decimal and octal.

CSV ↔ JSON is in the current build. Colour conversion and CSS generators are shared with Design below.

## Backlog · Stage 4 — calculators, everyday utilities and design

### Finance, India and education

- [ ] Indian financial year — find the April–March financial year and corresponding assessment year for a date.
- [ ] CGPA calculator — combine credits and grade points across subjects or terms.
- [ ] Percentage calculator — calculate a share of a total or a percentage change.
- [ ] Weighted marks — combine scores with different weights and maximum marks.

### Dates, time and random choices

- [ ] Age calculator — show elapsed years, months and days on a chosen date.
- [ ] Date difference — measure calendar days or weeks between dates.
- [ ] Working days — exclude selected weekends and custom holidays.
- [ ] Countdown — show time remaining until a chosen date and time.
- [ ] World clock — compare local dates and times across cities.
- [ ] Timezone meeting planner — compare working hours and daylight-saving changes for a proposed meeting.
- [ ] Stopwatch — start, pause, record laps and reset.
- [ ] Dice roller — choose the number of dice and sides.
- [ ] Coin flip — draw heads or tails.
- [ ] Random picker — draw names or items from a list without repeats.
- [ ] Team generator — shuffle a list into evenly sized groups.

### Maths, units and printing

- [ ] Scientific calculator — evaluate expressions with powers, logarithms and trigonometry.
- [ ] Fraction calculator — simplify, convert and perform arithmetic with fractions.
- [ ] Statistics calculator — summarise a pasted number list, including variance and standard deviation.
- [ ] Ratio calculator — simplify ratios and solve for missing terms.
- [ ] Unit converter — convert length, area, weight, temperature, speed and storage, including decimal and binary units.
- [ ] Electricity cost — estimate energy consumption in kWh and cost from power, usage and tariff.
- [ ] Paper size reference — compare common sheet sizes and orientations in mm and inches.
- [ ] Aspect ratio calculator — simplify image dimensions and scale one side while preserving proportions.
- [ ] DPI, PPI and print size calculator — derive pixel density, convert pixels ↔ mm and check physical print dimensions.

### Design, colour and CSS

- [ ] Colour picker from image — sample a specific pixel and copy its value.
- [ ] Palette generator — create harmonious colours from a chosen base colour.
- [ ] Colour converter — switch between HEX, RGB, HSL and OKLCH.
- [ ] Contrast checker — report text/background contrast and accessibility thresholds.
- [ ] Colour blindness simulator — preview an image or palette with different colour vision deficiencies.
- [ ] Gradient generator — position colour stops, preview linear or radial gradients and copy CSS.
- [ ] CSS shadow generator — preview offsets, blur, spread and layered shadows.
- [ ] CSS border-radius generator — adjust corners independently and copy the rule.
- [ ] CSS unit converter — convert px, rem, em and percentages with explicit reference sizes.
- [ ] SVG optimiser — simplify markup and compare the preview and file size.
- [ ] SVG to PNG — rasterise artwork at chosen dimensions with a transparent or solid background.
- [ ] Icon generator — produce app icon sets with padding, backgrounds and size presets.
- [ ] Placeholder image generator — choose dimensions, text and colours.
- [ ] Social media image resizer — preview and export platform-specific crops and sizes.

## Backlog · Stage 5 — audio, video and GIFs

See [media capabilities and sequencing](docs/features/folders-media.md). Load media engines only when needed. Check codec availability, memory use, cancellation and export on mobile before enabling a format.

### Audio

- [ ] Audio merger — arrange clips in order and join them.
- [ ] Audio converter — choose a supported output format, sample rate and channels.
- [ ] Volume adjuster — preview a gain change and flag clipping.
- [ ] Audio normaliser — adjust a recording to a target level.
- [ ] Speed and pitch changer — adjust tempo and pitch independently.
- [ ] Audio fades — set fade-in and fade-out durations.
- [ ] Silence remover — preview quiet regions using a threshold and minimum duration.
- [ ] Microphone recorder — start, pause, review and save a local recording.
- [ ] Waveform visualiser — zoom and inspect amplitude over time.
- [ ] Audio metadata viewer — inspect tags, duration, codec and channel information.
- [ ] Extract audio from video — save the soundtrack separately.

Audio transcription shares the Stage 6 speech-to-text model.

### Video, GIFs and subtitles

- [ ] Video trimmer — choose start and end frames and preview the cut.
- [ ] Video compressor — tune quality and compare actual sizes.
- [ ] Video resizer — scale to new dimensions while retaining proportions.
- [ ] Crop and rotate video — reframe footage and correct orientation.
- [ ] Mute video — export without the audio track.
- [ ] Video speed changer — retime playback and preview the duration.
- [ ] Video frame extractor — save stills at selected timestamps.
- [ ] Video to GIF — turn a clip into a looping animation with size and frame-rate controls.
- [ ] GIF maker — order still images, set frame delays and choose loop behaviour.
- [ ] GIF frame extractor — inspect and save individual frames.
- [ ] Screen recorder — capture a selected display, window or tab and save locally.
- [ ] Webcam recorder — preview and record camera footage with optional microphone audio.
- [ ] Subtitle editor — edit cues alongside playback, shift subtitle timing and flag overlaps.
- [ ] SRT ↔ VTT — convert subtitle files while preserving text and timestamps.

## Backlog · Stage 6 — future on-device AI

Gate each model on redistribution licence, output quality, WASM or WebGPU compatibility, desktop and mobile performance, peak memory and download size. Keep the full static build within the free tier: at most 20,000 files and 25 MiB per asset. Load models on demand from the same origin and include them offline only by choice.

- [ ] Image upscaling — enlarge low-resolution images with a side-by-side preview.
- [ ] Speech-to-text — transcribe selected audio or a microphone recording into editable text.
- [ ] Automatic subtitles — turn timed speech segments into editable caption cues.
- [ ] Text-to-speech — synthesise and save speech using a local voice.
- [ ] Document classification — suggest document categories for review.
- [ ] Offline translation — translate text with a selected language pair.
- [ ] Photo enhancement — preview denoising and detail recovery against the original.
- [ ] Handwriting recognition — turn handwritten scans into text for correction.
- [ ] Document summarisation — produce a local draft summary for review against the source.

## Cross-tool workflows and access

- [x] Same-tab handoffs — pass compatible batches and intermediate results directly between tools; clear them when the task ends.
- [x] Exam kit workflow — check a 20–50 KB JPEG photo, 10–20 KB signature and 500 KB certificate PDF target or custom settings. Show missed targets before packaging the ZIP.
- [x] Certificate preparation — optionally straighten scans, merge certificates in order and try a custom PDF size target. Show actual bytes and flag oversize results.
- [x] Study scans → searchable PDF — correct perspective and shadows, run Gujarati OCR, review recognised words and save a searchable copy.
- [x] Bulk photo sharing — check metadata removal, resizing, WebP conversion where available, sequential naming and ZIP download.
- [x] PDF table → chart — review extracted cells, clean and deduplicate the CSV, plot the selected columns and export PNG.
- [x] Tool discovery — search all categories, suggest compatible tools for dropped files or pasted text and surface workflows alongside individual tools.
- [x] Offline copy — choose the full app or collections and OCR languages, with incremental estimates and a separate background model.
- [x] Batch retries — process failed PDFs again while preserving successful downloads.
- [x] Workspace — explicitly keep, compare, remove or branch from originals and selected results in this tab.
- [x] Inspect my files — start bounded local checks for scans, GPS tags, duplicates, large images and mismatches.
- [x] Language — choose English, Hindi or Gujarati for this tab and search across scripts.
- [x] PDF bookmarks — retain all 45 hash routes, including `#/workflows`, while the original `pdf.esdy.cc` site stays independent.
