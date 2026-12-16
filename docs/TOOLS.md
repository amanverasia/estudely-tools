# Tools

All 128 tools run in the browser. Open `#/<id>` directly or use `#/all`. The directory in `src/tools/catalog.ts` combines 45 PDF definitions with 83 utilities. **Bold** marks defaults. See [browser results](#browser-results) for verification and [measurements](#measurements) for historical performance data.

## Starting a task

The homepage starts with **Application photo**, **Merge PDFs**, **Image to text** and **Create ZIP**. Choose **More → All tools** for the full list or **More → Workflows** (`#/recipes`) for multi-step tools. Search by name or task from any category. Try `join PDF` or `PDF to JPG`. Enter opens the first match.

In either search, try `compress photo to 35 KB`, `signature 10–20 KB` or `PDF under 500 KB`. Review the [proposed tool, units and bounds](features/taskSearch.md). **Use these settings** fills in editable controls once, with compatible selected files. A maximum alone adds no minimum. **Under** excludes the boundary itself. **Reset size settings** restores the tool’s defaults. You can also open the ordinary result without applying a request.

Ctrl/Command + K opens the keyboard palette, as does `/` outside an editor. With an empty search the five most recent tools in this tab appear first. **Clear history** removes the list. Reloading also resets it.

Select or drop files, paste an image or choose **Paste text** to get suggestions. The file bar shows the selected name and size. **Add files** appends to your selection. For a batch, expand the first name to see each size, move files up or down, or remove a file. **Replace** chooses a new selection. **Clear** forgets the selection and any pasted text. Escape folds the text editor without clearing it.

Switching categories keeps your selection or draft in this tab. **[Preview](features/homePreview.md)** opens one selected image, first PDF page or text excerpt at a time. Close it to return to the list, or choose a tool for that file or a compatible selection. Choose [Inspect my files](features/inspection.md) to look for possible scans, GPS tags, large images, duplicates and mismatched file types. Ordinary file suggestions use names, types and sizes only.

If a link would discard a Home draft, you can stay on the page. Back and Forward also ask before leaving work in a tool. Declining keeps the draft and download links. Opening a text file asks before replacing manual edits. A failed PDF intake or unreadable text file leaves the previous selection and results available.

Choose English, Hindi or Gujarati for the [interface](features/language.md). The choice resets on reload and is independent of the recognition language. **Offline copy** (`#/offline`) lets you save the full app or choose collections and OCR languages.

Use **Run** or Ctrl/Command + Enter. Choose a result’s name to download it. **Rename** changes the name used for saving, sharing and the next tool; the extension stays fixed. Press Enter to apply or Escape to cancel. If there are multiple results, all are selected at first. Check just the ones you want to put in a ZIP or pass to another tool. Save what you need before leaving.

**Use in another tool** shows up to three suggestions. Expand **More compatible tools** for the rest. The choices update when you change your selection. Select every part from **Split file** to see **Rejoin files**. To keep editing a result from **Text encoding**, save it as UTF-8 with or without a BOM.

Batch downloads use classic ZIP. If the archive would reach 4 GiB including its headers, select a smaller group and save the rest separately.

**[Keep in workspace](features/workspace.md)** retains selected results and optionally their originals across tools in this tab. Limit: 24 files and 64 MiB total. Select one for preview, two to compare, or branch to another tool. Clearing a single tool leaves kept files available. **Clear all** ends the task, including any current work. Reload also resets the workspace.

Copy a small text result or, on supported browsers, use **Copy image** to put a PNG on the clipboard. JPEG and WebP results are converted for the clipboard only. **Share** appears when the device can share that file; choose a destination in the system share sheet. The download link is still available if you cancel.

## Images & audio

The tools read one still frame per image. Input formats depend on the browser decoder. Common canvas operations limit a working image to 16,384 pixels per side and 16,777,216 pixels in total. Resize a large image before applying full-resolution effects. JPEG uses white behind transparency. WebP is offered when the browser can encode it. Re-encoding omits original metadata and can increase file size.

In **Crop image**, **Application photo**, **Exam application kit** and **Passport photo maker**, drag the image inside the frame. Pinch with two fingers or use **Zoom in** and **Zoom out**. With the frame focused, use the arrow keys (Shift for larger steps) and `+` or `-`. The numeric fields follow the frame. **Reset crop** centres the photo and restores the initial zoom or crop percentages. In a Crop image batch, the first photo is shown and the same relative settings apply to each image.

| ID | Tool | Controls and result |
| --- | --- | --- |
| `compress-image` | Compress image | **JPEG at 75%** or WebP. Preview the first picture and compare input and output byte counts for each. |
| `resize-image` | Resize image | Pixels, percentage or mm at a chosen density. Match width, fit inside, crop to fill or stretch. Print settings determine physical size. |
| `convert-image` | Image converter | Save JPEG, PNG or WebP. AVIF is an input where decodable. |
| `crop-image` | Crop image | Free width/height percentages or 1:1, 3:4, 3:2 or 16:9. Adjust horizontal and vertical position. |
| `target-size` | Target image size | Try different JPEG quality levels at the original dimensions. Report when actual bytes fall outside the chosen range. No padding. |
| `bulk-images` | [Bulk image processor](features/batchMemory.md) | Bound the longest side (**1,600 px**), never enlarge, re-encode and number files from 001. Smaller groups keep the original numbering. **WebP** where available; otherwise JPEG. |
| `heic-to-jpg` | HEIC to JPG | Encode as JPEG on browsers that can read the source. No remote fallback. |
| `strip-exif` | Remove metadata | Save freshly encoded pixels without original EXIF, camera or location tags. Visible details remain. |
| `image-info` | Image metadata | JSON with names, dimensions, byte counts and readable tags. Missing tags in this report do not prove absence. |
| `stamp-images` | Watermark photos | Add text or a logo. Set opacity, relative width and position. |
| `compare-images` | Compare images | Two equal-size images. Inspect side by side, use the slider, see the changed-pixel count and save an absolute difference map. |
| `stitch-images` | Stitch images | Join pictures in order horizontally or vertically with optional transparent gaps. |
| `annotate` | Screenshot editor | Drag or enter coordinates to add arrows, highlights, blur or text. Undo marks. Save PNG. Blur can leave details readable. |
| `image-to-text` | Image to text | English, Hindi or Gujarati OCR, one language per batch. Save or pass the combined text on for editing. Check for recognition errors. |
| `palette` | Colour palette | Sample visible pixels, group similar colours, show swatches and save up to eight HEX codes. |
| `split-image` | Image splitter | 1–16 rows and columns. Save each tile as PNG, including any remaining edge pixels. |
| `favicon` | Favicon generator | Square centre crop. PNG sizes: 16, 32, 48, 64, 180, 192 and 512 px. |
| `rotate-image` | Rotate & flip | Turn right, left or 180°, or mirror horizontally or vertically. |
| `background` | [Remove background](features/background.md) | Opt in to a 1,877-byte colour model. Adjust the sample, tolerance and edges. Check the mask or transparency and save PNG. Best on plain backgrounds. Larger images reduce to 4,194,304 pixels and 4,096 px per side. |
| `trim-audio` | [Trim audio](features/folders-media.md) | Seek and preview a range in a mono or stereo clip. Input: 16 MiB and 2 minutes, browser-dependent decoding. Output: 48 kHz 16-bit PCM WAV. |

## Applications & exams

The example settings are editable. The default is **1 KB = 1,024 bytes**. For [application size rules](features/portalLimits.md) choose that convention, 1,000 bytes per KB, exact bytes or a range that fits both conventions. For example, 20–50 KB inclusive must be 20,480–50,000 bytes to fit both. “Under 50 KB” lowers that ceiling by one byte. Review the actual measurements and missed targets before saving. Print on the matching paper at 100% without page scaling.

**[Check scan quality](features/scanQuality.md)** in Photo to scan or an application checklist examines a bounded sample on request. Review the indicated areas and recheck after correcting or retaking a scan. These hints can miss problems or flag clear pages. They never decide whether a document passes its format, size or page checks.

| ID | Tool | Controls and result |
| --- | --- | --- |
| `exam-pack` | [Exam application kit](features/packet.md) | First image: photo. Second: signature. Remaining files become one optional certificate PDF in list order (up to 300 certificate images; PDFs do not count toward that limit). Set the rules manually or paste instructions and review them. Check actual outputs, adjust missed targets and recheck without recreating unchanged files. |
| `packet` | [Application packet](features/packet.md) | Assign up to 30 files to editable roles. Compare actual JPEG, PNG, WebP or PDF data against format, pixel, page count, visible page size (±0.5 mm) and KB rules. Check a corrected copy before saving. |
| `form-photo` | Application photo | Frame, position and zoom the crop. **413 × 531 px**, **20–50 KB** JPEG by default. |
| `signature` | [Signature resizer](features/signature.md) | Fit on white without stretching. Compare the original and JPEG while adjusting shadow removal (**90%**) or turn it off. **300 × 100 px**, **10–20 KB** JPEG. |
| `passport` | Passport photo maker | Set mm dimensions, framing and copies. Save one JPEG and a 300 ppi A4 PDF sheet. |
| `check-photo` | Photo requirements | Compare file signature, oriented dimensions and byte count with the requested JPEG, PNG or WebP rules. |
| `photo-signature` | Photo & signature sheet | Centre-crop the first image and fit the second into a 50 × 18 mm signature box on A4 without applying shadow removal. |
| `id-card` | ID card on A4 | Fit front and back without cropping in matching boxes, **85.6 × 54 mm** each. |
| `age-cutoff` | Age eligibility | Compare completed years on a date with an inclusive range. In non-leap years a 29 February birthday advances on 1 March. |
| `marks` | Exam marks | Enter total, correct, incorrect, marks awarded and deduction. Get score, percentage and unanswered count. |
| `photo-sheets` | [Photo sheets](features/print-sheets.md) | 1–50 photos with 1–100 copies each at one common frame size. Paper size, orientation, spacing, crop or fit, guides and overflow preview. Limit: 250 pages and 64 MiB of prepared JPEGs. |
| `personalise` | [Bulk personalisation](features/personalise.md) | One single-page PDF or image (16 MiB) and a separate CSV with headers (1 MiB, 100 data rows, 24 columns). Position up to six fields, preview, edit or skip rows. Save separate PDFs in row order, a ZIP or a combined PDF. The background and text are rasterised. Limit: 32 MiB of PDFs per run. |
| `omr` | [OMR sheets](features/print-sheets.md) | 1–500 questions, 2–8 choices and optional blank candidate fields. A4 practice sheets; reader compatibility is not guaranteed. |
| `answer-sheets` | [Written answer sheets](features/print-sheets.md) | 1–200 numbered questions with individual marks and space in lines or boxes. Each question and its space stay together on A4. |
| `attendance` | [Attendance](features/education.md) | Compare exact counts with a target (**75%**). See consecutive classes needed or absences available and project planned attendance. |
| `eligibility` | [Eligibility checklist](features/education.md) | Check completed years, marks, percentages, inclusive dates and explicit adjustments against your own rules. Missing or invalid inputs are separate from a failed check. |

## Text & writing

Enter text or open a text file of at most 4 MiB. The editor reads UTF-8. For other encodings use Text encoding and choose the original format. Some tools impose smaller limits on the work they do.

| ID | Tool | Controls and result |
| --- | --- | --- |
| `word-count` | Word counter | Words, graphemes, sentences, lines, paragraphs, UTF-8 bytes and reading time. Choose words per minute. |
| `case` | Case converter | Uppercase, lowercase, title or sentence case. |
| `text-diff` | Compare text | Compare two drafts by line. Optionally ignore edge whitespace or show only changes. Limit: 500,000 characters combined. |
| `unique-lines` | Remove duplicate lines | Keep first occurrences, optionally ignoring case or edge whitespace. |
| `sort-lines` | Sort & shuffle lines | Natural ascending or descending order, reverse or shuffle. |
| `whitespace` | Clean whitespace | Trim lines, collapse spaces and tabs, keep or remove blank lines. |
| `unwrap` | Remove line breaks | Join wrapped lines, optionally keep paragraph breaks or join hyphenated words. |
| `replace` | Find & replace | Literal text or Unicode multiline JavaScript regex. First or all matches; capture substitutions. The worker stops after 2.5 seconds. |
| `markdown` | Markdown editor | Preview and export static HTML, or save the Markdown. Raw HTML, links and images display as text. Preview limit: 50,000 characters. |
| `text-pdf` | Text to PDF | Rasterised A4 pages using device fonts, 9–24 pt. No selectable text. Limit: 25 pages and 100,000 characters. |
| `unicode` | Unicode inspector | One row per code point with hexadecimal UTF-8 bytes and UTF-16 units. |
| `invisible` | Invisible characters | Reveal or clean hidden formatting and special spaces. Removing joiners can change letters and emoji. |
| `encoding` | Text encoding | Read original bytes or edited text. Save UTF-8 with or without BOM, UTF-16 LE/BE with BOM, or Windows-1252. |
| `numerals` | Numeral converter | Map English, Devanagari and Gujarati digits without changing other text. |
| `extract-links` | Extract emails & links | List unique email addresses and web links as plain text without visiting them. |
| `lorem` | Lorem ipsum | Choose paragraph and sentence counts and save placeholder text. |

## Files & archives

| ID | Tool | Controls and result |
| --- | --- | --- |
| `zip` | Create ZIP | Stored entries, with duplicate names numbered. Limit: 1,000 files and 256 MiB in total. |
| `unzip` | Extract ZIP | Unencrypted Stored or Deflate entries, flat names, CRC checks. Limit: 1,000 files and 256 MiB uncompressed. No ZIP64 or split archives. |
| `browse-zip` | Browse ZIP | List directory names, sizes and compression methods without checking payloads. Limit: 10,000 entries and an 8 MiB directory. |
| `rename` | Batch rename | Set prefix, suffix, start number and minimum digits. Keep the extensions. Save copies of up to 1,000 files. |
| `checksum` | File checksum | Generate SHA-256, SHA-384 or SHA-512 and optionally compare a hexadecimal digest. Limit: 128 MiB per file. |
| `duplicate-files` | Find duplicate files | Group by size, then SHA-256 for matching sizes. The same checksum limit applies. |
| `file-type` | Identify file type | Read signatures in the first KiB. A match identifies a format, not the validity of its contents. |
| `file-info` | File metadata | Report names, sizes, UTC last-modified times and browser types. |
| `split-file` | Split file | Choose bytes, KiB or MiB per part. Produces at most 1,000 numbered parts. Long names are shortened to fit the part number within 255 UTF-8 bytes. |
| `join-files` | Rejoin files | Concatenate bytes in list order. Check for missing or out-of-order parts before running. |
| `compare-files` | Compare files | Compare two files a chunk at a time. Report the first differing byte or that the files are identical. |
| `file-lock` | Encrypt or decrypt | AES-256-GCM, PBKDF2-SHA-256 with 600,000 iterations, random salt and IV. Original size limit: 64 MiB. Restore using the `.esdy` file and password. |
| `folder-size` | Folder size | Report file and folder subtotals in bytes and percentages. Select a folder to include relative paths. |
| `compare-folders` | [Compare folders](features/folders-media.md) | Pick two folders with 1–5,000 files each. Compare case-sensitive relative paths, filter changes and export JSON. Size-only matches are unverified. Byte checks read at most 512 MiB per side. |
| `chains` | [Tool chains](features/chains.md) | Prepare photos, straighten and recognise scans, turn PDF tables into charts or clean extracted text. Review intermediate choices. 1–100 files, settings-only version 1 recipe JSON up to 16 KiB. |

## QR codes

Generated codes are static PNGs at 512, **1,024** or 2,048 px. Each payload must fit 2,331 UTF-8 bytes. Anyone with the image can read its contents.

| ID | Tool | Controls and result |
| --- | --- | --- |
| `make-qr` | QR code generator | Encode text or a URL. |
| `read-qr` | [Read QR code](features/scanner.md) | Select an image or start the camera. Read one QR code, EAN-13, EAN-8 or UPC-A. Additional formats depend on the browser. The decoded value stays plain text. |
| `wifi-qr` | Wi-Fi QR code | Network name, security, password and hidden-network flag. The password field clears after success. |
| `contact-qr` | Contact QR code | A vCard with full name and optional phone and email. |
| `upi-qr` | UPI QR code | Payee name, UPI ID and optional INR amount. Validate the recipient in the payment app. |
| `bulk-qr` | Bulk QR codes | Up to 100 non-empty first-column values from CSV. Optionally skip the header. |

## Data, tables & finance

CSV and tabular inputs are limited to 2 million characters and 200,000 cells. CSV protection is on by default: possible spreadsheet formulas, including signed numbers, get a leading apostrophe. Chart and statistics tools recognise protected numbers. They reject unsafe integers, underflow and fractions with more than 15 significant digits. Clean CSV can sort larger decimal values without rounding them first.

| ID | Tool | Controls and result |
| --- | --- | --- |
| `clean-csv` | Clean CSV | Trim, deduplicate, filter and sort by column. Review a sample of 20 rows and 12 columns before saving. |
| `csv-json` | CSV ↔ JSON | Convert rows to a JSON array of flat records, keeping CSV cells as strings. Reverse conversion preserves number spellings, rejects duplicate keys and leaves missing or null cells blank. |
| `chart` | Chart from CSV | Choose label and value columns, title and type. Automatic looks for numbers after the label column first. Export a PNG with up to 80 bars or 1,000 line points. |
| `stats` | Column statistics | Count numeric rows and calculate sum, mean, median, minimum and maximum. Reports skipped values. |
| `table-csv` | Table to CSV | Paste tab-separated cells, preview the rows and export CSV. |
| `csv-editor` | [CSV editor](features/workbenches.md) | Detect comma, tab, pipe or semicolon. Edit, move, add and remove rows or columns. 20 undo steps. Limits: 5,000 rows, 64 columns, 50,000 cells, 8,192 characters per cell, 1 million in the input and quoted grid. |
| `json-workbench` | [JSON workbench](features/workbenches.md) | Validate, format, minify and explore a tree. Preserves number spellings and repeated keys. CSV conversion is offered for suitable flat records. Limits: 2 million input characters, 4 million output characters, 50,000 values and 100 levels. |
| `rupees` | [Rupees in words](features/finance.md) | Group lakh/crore digits and spell the rounded rupees and paise. Negative amounts allowed. 14 whole rupee digits; half-paisa rounds away from zero. |
| `gst` | [GST calculator](features/finance.md) | Inclusive or exclusive price with an entered rate (0–100%, four decimal places). Show base, tax, total and CGST/SGST split or IGST. |
| `finance` | [Loans & growth](features/finance.md) | Monthly EMI, two-loan cost comparison with fees, schedule and optional CSV for 1–600 months. Hypothetical SIP and compound growth estimates for 1–50 whole years. |

## PDF tool table

**Batch** means one or more PDFs, processed in turn with the same settings. With multiple files, [Retry failed items](features/retry.md) keeps successes, names and checkmarks in order. Enter cleared passwords again. Editing settings ends retry; **Run** starts over. The other multi-file tools use the files together.

### Organise

| ID | Tool | Input | Controls and result |
| --- | --- | --- | --- |
| `organise` | Organise pages | 1 or more PDFs | Start with the first PDF. Insert blanks or pages from a selected PDF. Move, reverse, rotate, duplicate or delete pages, undo or redo, then export **the whole workspace** or the selection as one PDF. |
| `workflows` | PDF workflows | PDFs and/or images | Combine files, then run a preset (**Applications**, Study notes, Document prep) or build from scratch. Edit, move or remove steps. One final PDF. See [workflows](#workflows). |
| `reader` | PDF reader | 1 PDF | Read one page at a time, **fit page**, fit width, zoom or go full screen. Find selectable text and move between matching pages. **Save current page** creates a one-page PDF. |
| `search` | Search across PDFs | 1 or more PDFs | Search for a phrase, review excerpts and preview pages. **All matches selected**; export the checked pages once each, in file and page order. |
| `merge` | Merge PDFs | 2 or more PDFs | Join every page in file-list order. Use Move up/down or drag to change that order. |
| `split` | Split PDF | 1 PDF | Split **every page**, every N pages (**2**) or after specific pages such as `3, 7`. Must produce 2–500 parts. |
| `split-bookmarks` | Split by bookmarks | 1 PDF | Split at **top-level** or all bookmarks, including nested ones. Needs destinations on at least two different pages. Same-page bookmarks share a part; pages before the first bookmark go in the first part. |
| `split-size` | Split by size | 1 PDF | Split into consecutive PDFs at or below a limit (**1,024 KB**). Measures each saved part, not the ZIP. Stops if a single page is too large. Limit: 500 parts and 256 MiB of combined output. |
| `split-spreads` | Split book scans | 1 PDF | Split **all** or selected pages at **50%** from the displayed left edge. **Left to right** or right to left; hide an optional gutter (**0 mm**). Unselected pages stay whole. Cropped content stays in the file. |
| `extract` | Extract pages | 1 PDF | Keep pages in the order typed (`3,1` puts page 3 first), or select thumbnails in document order. Repeats are kept once. Long page lists may be abbreviated to `-extracted.pdf` in the download name. |
| `delete` | Delete pages | 1 PDF | Choose pages to omit. At least one page must remain. |
| `blank-pages` | Remove blank pages | 1 PDF | Review the proposed list before Run. Deselect any pages to keep. Only listed candidates can be removed. Run checks again, reports removals and refuses to remove every page. |
| `duplicates` | Find duplicate pages | 1 PDF, 2–200 pages | Review pairs of exact rendered matches and possible near duplicates. **Nothing selected**. Check individual later pages or select all exact matches for removal. |
| `reorder` | Reorder pages | 1 PDF | Drag thumbnails, use Move earlier/later or type the complete new order. A typed order overrides the grid and must include each page exactly once. |
| `rotate` | Rotate pages | Batch | Turn **all** or selected pages **90° clockwise**, 180° or 90° anticlockwise relative to their current rotation. |
| `interleave` | Interleave PDFs | 2 PDFs | Alternate groups of **1** or more pages, starting with the first file. Remaining pages from the longer file follow. |
| `n-up` | N-up PDF | 1 PDF | Fit **all** or selected pages in reading order, 2, **4**, 6, 9 or 16 per sheet. **A4** or Letter, **portrait** or landscape. Unused slots stay blank. |
| `booklet` | Booklet maker | 1 PDF | Lay out two pages per landscape side on **A4** or Letter. Pad to a multiple of four and arrange for folding. Match the printer’s duplex flip: **short edge** or long edge (backs turned 180°). |
| `contact-sheet` | Contact sheet | 1 PDF | Arrange **all** or selected pages with original page numbers, **3 columns × 4 rows** (1–10 each), **A4** or Letter, **portrait** or landscape. |
| `compare` | Compare PDFs | 2 PDFs | Original first, revision second. **Smart matching** or by page number. Compare **visual and text**, text only or visual only; coarse, **standard** or fine sensitivity. Get a text report and up to 50 PNG difference maps (64 MiB total). Visual checks cover only the first 200 page pairs at 72 dpi or less. |

### Convert

| ID | Tool | Input | Controls and result |
| --- | --- | --- | --- |
| `images-to-pdf` | Images to PDF | 1–300 images | One page per image in list order. **Same as image**, A4 or Letter; **no margin**, small (18 pt) or normal (36 pt). Switching to fixed paper selects normal margins. Warns above 50 images. An addition exceeding 300 images is declined before files are read. |
| `submission` | Submission-ready PDF | PDFs and/or images | Combine files in order. Optionally fit every page to portrait A4. Target 200 KB, **500 KB**, 1 MB (1,024 KB) or a custom limit. Check the final size and, when requested, every page size. |
| `photo-scan` | Photo to scan | 1–300 images | **Find the document and straighten it**, set four corners per photo or use the whole photo. **Greyscale**, colour or black and white, with **automatic** or no clean-up. Save one PDF in list order at the **corrected photo size**, A4 or Letter. |
| `pdf-to-images` | PDF to images | 1 PDF | Render **all** or selected pages as **PNG** or JPEG (quality 0.9) at 72, **150** or 300 dpi. Warns above 100 pages; limit 300 per run. |
| `pdf-to-text` | PDF to text | Batch | Save existing text from **all** or selected pages as UTF-8 `.txt`, **with page headings** or without. Above 200,000 characters, download the text to read it. Scans with no text layer need OCR first. |
| `ocr` | Make searchable | Batch | Read **all** or selected pages in **English**, Hindi or Gujarati. **Skip pages with text**, **assume upright**, **save without review**, **PDF only**. Options: read existing text again, detect turns, correct words before saving, also export `.txt`. |
| `tables` | Extract tables | 1 PDF | Select an area of one page (**whole first page**), adjust column dividers and edit the preview. Save UTF-8 CSV with **spreadsheet formula protection on**. |
| `extract-images` | Extract images | 1 PDF | Extract embedded image objects once per reference, rather than rendering whole pages. Keep JPEG and JPEG 2000 streams as `.jpg` and `.jp2`; convert other supported pictures to PNG. |
| `attachments` | Extract attachments | 1 PDF | Save readable embedded files from the document or pages, including file-attachment annotations. Repeated references are combined and download names cleaned. |

### Edit

| ID | Tool | Input | Controls and result |
| --- | --- | --- | --- |
| `editor` | PDF editor | 1 PDF | Add text, images, rectangles, ellipses, lines, arrows, highlights and freehand marks. Choose colour, opacity, stroke, fill, text size and weight; turn text or images. Select multiple items, move, align, reorder layers, duplicate, delete, undo or redo. **Snap to guides**. Limit: 2,000 items. |
| `bookmarks` | Edit bookmarks | 1 PDF | Add, rename, retarget, nest, move or delete bookmarks. A parent moves with its children. Explicitly choose Clear all bookmarks to remove an existing outline. |
| `repair` | Repair PDF | 1 PDF | Try to rewrite a damaged PDF and check the page count of the recovered copy. Missing data cannot be recreated. Keep the original and inspect the recovered pages. |
| `crop` | Crop PDF | 1 PDF | Drag the handles or enter the four margins (**10 mm** each, also available in points or percent). Apply to **all** or selected pages. Only the visible area changes. |
| `resize` | Resize PDF | 1 PDF | Resize **all** or selected pages to **A4**, A5 or Letter (**portrait** or landscape), or enter dimensions in mm. **Fit** keeps proportions and can leave blank bands; stretch can distort content. |
| `deskew` | Deskew scans | 1 PDF | Check **all** or selected pages for tilt within 5°, **20°** or in any direction (includes sideways scans). **Straighten only** or add greyscale or black-and-white clean-up. Replaced pages become images. |
| `watermark` | Add watermark | Batch | One line (**DRAFT**) on **all** or selected pages. Size 12–200 (**60**), strength 15/**30**/50%, **diagonal** or horizontal, **gray**, red or blue. |
| `image-watermark` | Image watermark | 1 PDF + image | Overlay a picture on **all** or selected pages. Nine positions (**centre**), width **40%**, margin **36 pt**, strength **30%**, **horizontal** or either diagonal. Keeps the image’s proportions. |
| `page-numbers` | Page numbers | Batch | Number **all** or selected pages in document order. Six positions (**bottom centre**), **`1`**, `1 of N` or `Page 1`, start **1**, size **10** (6–36), margin **28 pt** (8–120). Choose digits and words. N is the last printed number. |
| `fill-forms` | Fill PDF forms | 1 PDF | Edit existing text boxes, checkboxes, radio buttons and choice lists. A choice can display a label and store a different value defined by the form. Only changed fields are filled. Excludes read-only fields, passwords, push buttons and signatures. Some fonts cannot display all characters. |
| `flatten` | Flatten forms | 1 PDF | Turn visible, supported form appearances into fixed page content. Hidden widgets are omitted. Fields with changing visibility can stop the operation. Check unusual appearances before sharing. |
| `metadata` | Edit metadata | 1 PDF | Change title, author, subject, keywords, creator and producer. Clear a box to remove its entry. Only edits update the modification date. Keeps the creation date and leaves XMP untouched. |
| `compress` | Compress PDF | Batch | JPEG quality 50/**70**/85 or custom 1–100; resolution 72/**150**/300 dpi, custom 36–600 dpi or keep as is. Optional grayscale and target size in KB (**0** means no target). Compare the first file’s size and page 1 before Run. |

### Secure

| ID | Tool | Input | Controls and result |
| --- | --- | --- | --- |
| `inspect` | PDF inspector | 1 PDF | Read-only summary and `.txt` report: page sizes, rotations, fonts, permissions, forms, attachments, document information and detected features. Shows encryption revision and permission bits when readable. |
| `protect` | Add password | Batch | Enter and confirm an opening password for AES-256 encryption. Optional owner password, printing (**allowed**, low quality or denied), copying and editing (**allowed** or denied). |
| `unlock` | Remove password | Batch | Write unprotected copies using the known password. Use the owner password for a restricted file that opens without a prompt. Unprotected files are refused. |

## Workflows

Select PDFs and images together in **Submission-ready PDF** or **PDF workflows**. Reorder the list before choosing page ranges. Each image becomes one page. Convert images as they are or choose **Scan photos** for automatic perspective correction and clean-up. For manual corners use **Photo to scan** first. Both tools allow 300 images per run. When forms are detected, flatten supported fields before merging if you need their appearance preserved.

- **Submission-ready PDF** skips compression if the prepared file already fits. It reports the exact final byte count, including any excess. One KB means 1,024 bytes; some sites use 1,000. Check legibility and the receiving site’s other requirements.
- **Applications** fits pages to A4 and tries for 500 KB. **Study notes** adds searchable text, a bookmark per source and page numbers. **Document prep** fits to A4, numbers pages and stamps DRAFT. **Start empty** lets you build your own sequence. Choosing a preset replaces the current steps and settings.
- Each workflow step can appear once. Rotate, deskew, recognise text, resize, add bookmarks, add page numbers, watermark, compress and add a password. Deskew precedes OCR, both precede stamps, bookmarks follow deskew and resize, and encryption goes last. Custom bookmarks use one line per destination, e.g. `1 Introduction` then `> 2 Background`. Page numbers refer to the combined file. Recheck them after moving files.
- The target is compared with the final download, including password overhead. Only the final PDF is offered. A protected result can go to Remove password or PDF inspector.
- In PDF workflows, Application packet and Exam application kit, **Export preset** downloads [reusable settings](features/workflowPresets.md) as JSON. **Import preset** checks the file and shows proposed changes before you apply them. Review them, edit the proposal or cancel. Your selected files stay in place. Provide custom text, passwords, document-specific choices and any required confirmations again. Presets are never saved automatically.

## Working with files and pages

- **Select files** or drop them into the tab. Home suggests tools from the names and types without reading file contents. “Find a tool” searches titles and descriptions. For a group of PDFs, Home distinguishes tools that combine the files, run on each in turn, or use just the first.
- **Shortcuts:** Ctrl/Command + K opens Tools; `/` also opens it outside a text field or reader. Type a task, use the arrows and press Enter. Ctrl/Command + Enter runs the current tool. Escape dismisses the dialog or cancels work or a preview. **Cancel reading** abandons the new selection and keeps previously selected files.
- **PDF reader:** swipe a fitted page or use left/right arrows, Page Up/Down, Home and End. `+`/`−` zoom, `0` fits the page, `F` toggles full screen. Press `/` to find and `[` or `]` to move between matching pages. The displayed image is limited to 2,560 pixels on its longer edge.
- **Search:** case-insensitive, selectable text only, up to 256 characters per query and 5,000 matching pages. The first three hits per page are highlighted. Collection search lists 20 pages at a time. Very large text layers may be skipped with a notice.
- **Extract tables:** drag a region or type percentages. Arrows move the box; Shift + arrows resize it. Ctrl + arrows move between cells. Changing the page, region or dividers replaces edits. Check merged cells, wrapped lines and reading order. Limits: 25,000 text items, 40 columns, 2,000 cells, 4,096 characters per cell and 500,000 per table. Formula protection adds a leading apostrophe to potential formulas.
- **Preview changes** compares the first selected source page with the result of Rotate, Resize, Crop, N-up or Booklet. Print layouts show the first output sheet. The preview refreshes after you pause editing. Only Run creates downloads.
- **Page ranges** start at 1. Use `all`, `1-3, 5, 8-` or a descending range like `5-3`. Decimal digits from other scripts work in the shared range field. A blank field is not `all`. In the thumbnail picker, arrows, Home and End move focus; Space or Enter toggles a page. Tab moves on to the range field. Above 300 pages use the field alone. Reorder has a separate lazy grid.
- **Organise pages:** adding a PDF makes it available under **Insert pages or blanks**. Choose the source and page range, then insert after the selection, at either end or before a page number. Removing or reordering source files resets the workspace. Insert at most 500 blanks at a time. The workspace cannot grow past 10,000 pages or the starting page count, whichever is larger.
- **Organiser keyboard controls:** the grid shows 60 pages at a time. Arrows, Home and End move focus. Space or Enter toggles selection; hold Shift while selecting to extend a range. Escape clears it. Use the toolbar or Ctrl/Command + arrows to move pages. Reverse acts on all pages when none are selected.
- **Crop PDF:** focus the preview and use arrows to move the box, holding Shift for larger steps. Type margins to resize it. Changing the preview page does not change the pages to crop. Use **Crop this page only** to target the page shown. **Reset margins** sets all four to zero.
- **PDF editor:** Shift-click or use Select multiple on the page or in Layers (front first). Move and align the group or change the stacking order. In Layers use arrows to browse, Space to toggle and Enter to select one. In the preview `[` and `]` select items, arrows move, Alt + arrows resize one item, Shift increases the step, Delete removes and Page Up/Down changes page. Ctrl/Command + A selects all, D duplicates, Z undoes, Shift + Z redoes. Check the saved copy against the preview.
- **Batch results:** settings apply to each file. `all` and open-ended ranges use each file’s page count. One failure need not lose the other results. **Stop and keep what’s done** finishes the current file (current page for OCR and PDF to images). Cancel discards the run. Save individual files, **Download all (.zip)** or pick a subset and **Download selected (.zip)**. **Cancel ZIP** stops preparation but keeps the results. On some browsers a second tap saves the prepared ZIP. Changing the selection or renaming a selected result discards the old ZIP.
- **Use in another tool** suggests up to three next steps. **More compatible tools** lists the rest. For example, pass two selected parts of a split to Merge, or pass an extracted table to Clean CSV and Chart from CSV. With Make searchable, download any optional `.txt` files first: only checked PDFs are passed. A new tab starts empty. Changing the file list, running again, clearing or leaving discards previous download links.

## Known limitations

### Documents and fidelity

- **Copies and print layouts.** Merge, Split, Split by bookmarks, Split by size, Split book scans, Extract, Delete, Reorder, Organise, Interleave, reader and search exports, and removal of blank or duplicate pages build a new PDF from kept pages. Form appearances can survive without fillable fields. Web links and notes can survive; supported internal links are retargeted only when their destination is copied. Script and launch actions on copied links are removed. Document-level bookmarks, accessibility tags, page labels, attachments, layers and XFA data do not carry over. Resize, N-up, Contact sheet and Booklet place page content on new sheets; annotations, fields and links on those pages may disappear. Flatten filled forms first if their appearance matters.
- **What remains visible or recoverable.** Shared resources can remain when the app cannot determine which images a kept page needs. Selecting pages does not guarantee removal of all hidden data. Crop changes the PDF’s CropBox. Editor marks and watermarks add content; they do not edit existing text or remove underlying objects. Text under a mark may still be selectable. In-place edits can preserve scripts and actions; the app does not run them. Filling and flattening work on supported AcroForms, not dynamic XFA forms.
- **Document information.** Rebuilt copies keep title, author, subject and keywords when contributing sources agree, set the producer to Estudely Tools and omit document XMP. Some viewers prefer XMP over the entries changed by Edit metadata. Where offered, “Remove the title, author and other document information” removes the Info dictionary and document XMP from PDF results, even from a fallback copy. It does not scrub page content, embedded files or the original.
- **Signatures and passwords.** Edits invalidate existing signatures. The app asks for confirmation when it detects a filled signature on a file to be changed; Remove password gives a general warning instead. Detection is not verification. Apart from Remove password and read-only inspection, PDF tools require an unprotected file. The inspector cannot decrypt protected text, metadata, form values or attachments. Even the page count may be unavailable if the page tree is encrypted. A partial report does not mean those items are absent. Printing, copying and editing restrictions are requests to viewers. If restrictions are set without an owner password, a random one is generated and discarded.
- **Blank pages.** Detection checks drawing commands and annotations. A scan of white paper still contains an image. Pages with images or undecodable content are kept.
- **Comparison and duplicates.** Smart matching aligns pages in order around additions and removals. It can mispair similar pages. If either document exceeds 200 pages, Compare pairs by number. Text checks use existing text; columns may be out of order. Visual differences depend on rendering and sensitivity. Duplicate checks compare page size and rendered pixels at 72 dpi or less, at most 1,024 pixels on the long edge. Even exact rendered matches can differ in fine details or hidden text. Review before removing. Reports and extracted files may contain sensitive text, names and form values.
- **Bookmarks.** Edited outlines use expanded, whole-page links; custom styles and zoom are lost. External actions and unresolved destinations need a local page or removal. Reading stops at 10,000 entries or 4 MiB of encoded titles. Replacing an incomplete outline requires confirmation.

### Images, scans and text

- **Images to PDF** honours JPEG orientation and uses stored print density where usable, otherwise 96 pixels per inch. Mirrored JPEGs are redrawn as PNG when possible; a warning identifies any left mirrored. Other formats (WebP, GIF, BMP, AVIF, TIFF, HEIC/HEIF) depend on browser decoding. Animated files use the first frame. CMYK JPEG colours may look inverted.
- **Extract images** skips inline pictures, CCITT, JBIG2 and other unsupported encodings. Transparency masks may be lost and colours may differ. **PDF to images** renders the visible page instead. Its per-page cap is 16,777,216 pixels; the results identify reduced resolutions. OCR and Deskew also request 300 dpi subject to this cap.
- **Take a photo** requests the rear camera where available; the device may offer a file picker instead. **Photo to scan** scales photos to at most 2,600 pixels on the long side before correction. Check the four corners; drag, tap or nudge with arrows (Shift for larger steps). **Deskew** estimates tilt from lines, so pictures and sparse pages may turn incorrectly. Both tools preview brightness, contrast and shadow removal at a reduced resolution. Check faint marks in the final copy. Straightened or cleaned pages lose selectable text; untouched pages keep their text when copied.
- **Text and numbers.** Editor text, text watermarks and page numbers that fit Helvetica’s WinAnsi set can stay selectable. Other scripts are drawn as PNGs using device fonts and are not searchable. Missing glyphs can appear as boxes; very large stamps may look soft. Numbering offers Latin, Devanagari, Arabic-Indic, Persian, Bengali and Thai digits. Both watermark tools and Page numbers can preview the first selected page of the first PDF before Run.
- **Make searchable** reads one language per run. Pages with at least 40 selectable characters are skipped by default; reading them again may duplicate search hits. Automatic orientation tries extra turns on doubtful pages and can rotate the output. Handwriting, faint print and poor scans can be missed or misread. Low-confidence words are dropped. Review lets you correct the invisible Unicode layer, not the page image. Selection can be approximate after rewrites.
- **OCR results.** Search or copy recognised words by opening “Show recognised words”. The optional `.txt` download is off by default and contains text from pages read, not skipped pages. It is offered only when there are words. If all chosen pages are skipped, the original is offered. Cancel discards the work; “Stop and keep what’s done” finishes the current page and keeps the partial result.
- **Compression** can lose detail. Only eligible pictures that get smaller as JPEG are replaced. Grayscale affects only these replacements; text, drawings and skipped images retain their colours. Masked images, 1-bit scans, CMYK, non-sRGB profiles and some very large images are skipped. Without a worker canvas, only the qpdf rewrite is attempted. Resolution is based on the largest page side, not each picture’s placement. A KB target can trigger lower-quality and lower-resolution retries from the source. The target is a best effort. The tool compares sizes before optional metadata removal and offers the original if no attempt makes it smaller.

### Memory and offline use

The app warns above 100 MiB of selected files. Memory use depends on the device, page dimensions, images and outputs. The [Linux stress measurements](features/batchMemory.md#stress-run-2026-12-16) cover selected synthetic workloads. Try smaller batches or page ranges if a job fails.

An open tool can work offline after its required files have loaded. For a cold start, choose **Make available offline** while online. [Offline copy](features/offline.md) shows the estimated total, incremental downloads, shared engines and saved collections. Choose the full app for all three OCR languages or select just the parts you need. Background removal requires separate model opt-in. **Remove offline copy** deletes the app cache. See [PRIVACY.md](PRIVACY.md).

## Browser results

**Local audit build (2026-12-16).** On Linux, Playwright 1.64.1 ran the full suite against the local build with Chromium 156.0.8078.4, Firefox 157.0, WebKit 27.2 and Pixel 7 and iPhone 15 emulation. **1,684 passed, two expected skips, zero failures or flaky tests.** The skips cover a Firefox HTTP-cache control and starting a replacement worker offline in WebKit. The Add password → Remove password batch handoff that failed on the baseline build passed.

**Additional cold offline PDF check.** After saving only the PDF collection in Chromium on Linux, we closed the tab, cleared the HTTP cache and stopped the local server. A new offline tab rendered both JPEG 2000 images and visible form text. Flatten → N-up kept the images and text and removed the interactive fields. The service worker supplied OpenJPEG WebAssembly. No QuickJS requests were made. The JavaScript decoder fallback and physical printing were not exercised in this check.

**Production (version 5, 2026-12-16):** all 192 Playwright Chromium checks passed on `tools.esdy.cc`, including the seven application workflow improvements, privacy checks and fresh offline saves. A cold Applications tab generated a personalised PDF and checked page two. A cold Workflows tab imported a preset and rotated both pages.

**128 tools · Application workflows, 2026-12-16.** Tested with Playwright Chromium 159, Firefox 157 and WebKit 27.2 on macOS, plus Pixel 7 and iPhone 15 emulation. **1,609 passed, two expected offline skips, zero failures.** Existing full, Applications and Text + QR copies upgraded on loopback in Chromium. See the [batch comparison](features/batchMemory.md#browser-comparison-2026-12-16).

**Production (version 4, 2026-12-16):** all 157 Playwright Chromium checks passed on `tools.esdy.cc`. The full app, selected Text + QR collections and optional background model each saved in a fresh profile and worked from a cold offline tab.

**127 tools · Roadmap, 2026-12-15.** The clean local release run and CI each reported **1,496 passed, two expected offline skips, zero failures**. Tested locally with Playwright Chromium 159, Firefox 157 and WebKit 27.2 on macOS, plus Pixel 7 and iPhone 15 emulation. The release covered the Firefox cold model load, keyboard inspection and signature preview fixes.

**Production (version 3):** 154 Chromium checks passed. Three fresh offline saves failed because Cloudflare changes `robots.txt` after the build. An existing 112-tool offline copy successfully upgraded to all 127 tools.

**Everyday improvements, 2026-12-15.** Tested with Playwright Chromium 159, Firefox 157 and WebKit 27.2 on macOS, plus Pixel 7 and iPhone 15 emulation. The full run passed 1,240 tests with two expected offline skips. After review, 75 focused checks passed on the updated build.

**112 tools · Directory file selection, 2026-12-15.** Tested locally with Playwright Chromium 159, Firefox 157 and WebKit 27.2 on macOS, plus Pixel 7 and iPhone 15 emulation for `@mobile` tests. **1,194 passed, 2 expected offline skips, 0 failures.** Coverage included all 112 tools, file selection across categories, privacy, keyboard navigation, light and dark themes, and starting offline for both PDF and text → QR → ZIP workflows.

**Production (version 2):** all 137 checks in the Playwright Chromium run passed on `tools.esdy.cc`, covering headers, PDF privacy, utilities, the homepage, file replacement in the directory and a cold offline text → QR → ZIP workflow.

**Real devices:** pending. The [device checklist](DEVICE-TEST.md) covers camera permission and focus, touch gestures, folder and file pickers, clipboard delivery, the system share sheet, audible playback, printing and returning from PDF and ZIP saves on iPhone Safari. Browser tests use synthetic streams, intercepted OS actions and mobile emulation.

### Inherited Estudely PDF results

**45-tool release, 2026-12-15.** Tested with Playwright Chromium 156, Firefox 157 and WebKit 27.2 on macOS, plus Pixel 7 and iPhone 15 emulation for `@mobile` tests. The final release run passed 945 tests with two expected offline skips. Coverage included privacy checks for all 45 tools, a cold offline start, switching between Hindi and Gujarati OCR and finding Gujarati text in the result. All 54 live Chromium header and privacy checks passed.

**34-tool expansion, 2026-12-15.** Tested locally with Playwright on macOS: Brave (Chromium 159), Firefox 157 and WebKit, plus Pixel 7 and iPhone 15 emulation for `@mobile` tests. The full run passed 704 tests, including privacy checks for every tool. Two offline controls were skipped because of Firefox HTTP-cache behaviour and WebKit worker startup. After the rendering and keyboard changes, 121 focused checks passed. Follow-up runs with the pinned Chromium 156, Firefox and WebKit passed 72 and 93 checks, including download fallback and repeated ZIP saves. These runs overlap.

**Historical snapshot: Task 13, 2026-10-15**, before compression, OCR, the offline copy and the 34-tool expansion:

| Playwright project | Engine | Task 13 result |
| --- | --- | --- |
| `chromium` (Desktop Chrome) | Chromium | 51 of 51 passed |
| `firefox` (Desktop Firefox) | Firefox | 51 of 51 passed |
| `webkit` (Desktop Safari) | WebKit WPE (Linux build) | 51 of 51 passed |
| `mobile-chrome` (Pixel 7), `mobile-safari` (iPhone 15) | Chromium and WebKit, device emulation | 2 tests tagged `@mobile` on each; 4 passed in total |

The 157 tests covered the original tools, privacy, offline processing after warm-up, persistence, headers, error paths and selected accessibility checks. These are Playwright builds and emulated devices, not real Safari, iOS or Android results.

## Measurements

**128 tools (2026-12-16).** All 33 stress checks passed on the local Linux audit build and separately on the version 5 macOS build. Each of the five Playwright projects exported eight photos and 100-page PNG sets at 150 and 300 dpi through ZIP. See [elapsed times and Linux memory samples](features/batchMemory.md#stress-run-2026-12-16). Peak memory was unmeasured on macOS.

### Historical Task 13 measurements

Second run of the Task 13 suite, with the tools already warmed. Tested with text-only PDFs. Treat these as a rough indication for these inputs, not as a benchmark or a limit.

| Operation (tested with) | Chromium | Firefox | WebKit WPE |
| --- | --- | --- | --- |
| Merge, 3 + 2 pages (1.6 KB output) | 59 ms | 297 ms | 125 ms |
| PDF to PNG, 100 pages at 150 dpi | 2.3 s (zip 4.7 MB) | 3.9 s (zip 2.0 MB) | 10.0 s (zip 2.0 MB) |
| PDF to JPEG, 100 pages at 150 dpi | 2.9 s | 3.9 s | 3.0 s |
| Add password (AES-256), 21 KB, 100-page text PDF | 114 ms | 137 ms | 196 ms |
| Merge, 3 × 100 pages | 211 ms | 242 ms | 294 ms |

PNG zip sizes differ because each browser's encoder differs. Peak memory was **not measured** in this table.

### Large, image-heavy PDFs

Synthetic PDFs of incompressible random-noise images (`node scripts/make-stress-fixtures.mjs`; 28.6, 114.5 and 237.5 MiB). Run with `npm run e2e:stress` on one Linux desktop (8 cores, 31 GB RAM), one run per cell, 2026-10-16. **Peak memory** is the highest sum, sampled every 150 ms, of the proportional memory of every browser process of that test (including workers, WebAssembly and downloads), so it is a lower bound. These numbers describe this machine and this build only. They are not limits, and real phones were not tested.

| Operation (tested with) | Chromium | Firefox | WebKit WPE |
| --- | --- | --- | --- |
| Merge 2 × 114.5 MiB (229 MiB in, 40 pages each) | 5.7 s, peak 1.8 GiB | 4.8 s, peak 2.2 GiB | 3.7 s, peak 2.2 GiB |
| Split 114.5 MiB (40 pages) every 10 pages | 3.2 s, peak 1.2 GiB | 3.7 s, peak 2.2 GiB | 3.4 s, peak 2.0 GiB |
| Add password (AES-256), 114.5 MiB | 3.7 s, peak 1.0 GiB | 4.8 s, peak 1.7 GiB | 4.8 s, peak 2.0 GiB |
| PDF to PNG, pages 1-5 of 114.5 MiB at 150 dpi | 1.2 s, peak 0.9 GiB | 3.0 s, peak 1.4 GiB | 4.5 s, peak 1.3 GiB |
| Rotate 237.5 MiB (83 pages) | 3.8 s, peak 1.8 GiB | 5.2 s, peak 2.3 GiB | 4.9 s, peak 3.3 GiB |

These runs used roughly 8 to 14 times the size of the input at their peak. They informed the 100 MiB warning. They did not measure real phone hardware, inputs over about 240 MiB, many large pages rendered to images or offline image fidelity.
