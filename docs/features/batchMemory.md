# Finishing large batches on a phone

**Bulk image processor** (`#/bulk-images`) processes the selection in order. To keep fewer finished pictures in the tab, check **Work in smaller groups to use less memory**. Set **First photo** and **Last photo** (inclusive), then **Run**. Save the results before changing the range. **Next group** advances by the range length, shortening the last group if needed. For example, after 1–8, the next two pictures in a ten-photo selection are numbered `009` and `010`. The longest side, format, quality and name prefix stay as chosen. Uncheck the option for the whole selection.

**PDF to images** (`#/pdf-to-images`) accepts a list or range in **Pages**. Try `1-8`, save those files, then enter `9-16`. The order in the field is the export order. **Show page previews** opens the picker; arrow keys, Home and End move between pages, and Space or Enter toggles a page. Above 300 pages use the field alone. A run can make at most 300 images. Changing the preview never changes the output resolution.

- Choose 72, 150 or 300 dpi. By default a page over the 16,777,216-pixel canvas limit is reduced and the result notice reports the actual dpi. Uncheck the reduction option to stop instead. A different resolution or JPEG instead of PNG is a separate choice.
- **Stop and keep what’s done** finishes the current PDF page and offers the completed images with a partial-run notice. **Cancel** discards the current run. Run again with the same settings or **Clear** to start over.
- **Download all (.zip)** packages the finished results. To make smaller ZIPs, choose **Select none**, check a group and choose **Download selected (.zip)**. Each file also has its own download link. **Cancel ZIP** (or Escape on either ZIP button) stops preparation without losing results, checkmarks or names. A selected-file rename or selection change also invalidates the old archive. **Save the zip** repeats a completed save without rebuilding it. [Retry failed items](retry.md) still applies to the PDF tools that process several input PDFs.

## What stays in memory

The original selection, completed result Blobs and any explicitly [kept files](workspace.md) still need space. The application does not save document data to browser storage, inspect device memory or send measurements. A very large individual source can still exhaust the browser. The browser controls when released resources are reclaimed.

- The first-photo preview and export share one render slot. Run cancels a queued preview, reuses a finished encoding only for the same file and settings, and removes the preview URL. A native decode or encode already in progress may finish after Cancel; another render waits for its cleanup. Each source bitmap closes immediately after drawing, before encoding. The canvas is reset before metadata cleanup.
- In **PDF to images**, **PDF to text**, **Make searchable** and **Deskew**, the picker starts closed for documents over 24 pages or at least 32 MiB. Its scroll window holds at most 24 thumbnails, each at most 512 pixels on the long side. On Run, the picker releases its URLs and closes the preview document before the export opens its own copy. Reopen the picker to see the selected range. The original input buffer stays usable. Export handles one page at a time, cleaning up each page after use.
- Deskew also waits for the separate before-and-after preview to finish reading the source. Deskew and Make searchable close the export reader before rebuilding the PDF or asking you to review recognised text.
- **Images to PDF** checks the combined image count before reading an addition. It reads orientation and density from the buffered bytes. Ordinary JPEG and PNG inputs go to the worker in a single structured clone. Only a redraw needs a new Blob and a disposable buffer, which transfers to the worker. The original bytes remain available for a second run.
- Stored ZIPs still read each byte for CRC checks, one slice of at most 1 MiB at a time. The archive uses the immutable slices as payload and new buffers for ZIP records. This avoids writing all the payload bytes into new Blobs. Browser-internal copying is unmeasured. Large selections (at least 64 MiB or over 100 items) get a reminder about smaller ZIPs before preparation. Classic ZIP limits, including headers and directory, are checked before any payload read.

## Reproducing the checks

Tested with deterministic Vitest fixtures. The counts below are application-level observations, **not** process memory. Peak memory is unmeasured.

| Synthetic workload | Before | After |
| --- | --- | --- |
| Eight 4096 × 3072 bitmap stand-ins; Run during a delayed preview encode | 2 active bitmaps (25,165,824 pixels), 2 simultaneous encodes | 1 active bitmap (12,582,912 pixels), 1 encode; no source bitmap held during encode |
| Eight 1,048,833-byte results; 8,391,630-byte stored ZIP | 8,391,630 raw bytes passed to Blob constructors | 966 raw bytes (ZIP records); same payload, order and file lengths |
| 100-page simulated picker, then ordered export | The previous grid retained every visited thumbnail until teardown; its open PDF could overlap export | At most 24 live preview URLs even with all cells intersecting; one open document across preview and export |

`npm test -- src/utilities/batch-memory.test.ts src/tools/defs/batch-pages.test.ts src/tools/defs/convert-tools.test.ts src/tools/defs/deskew.test.ts src/tools/defs/ocr.test.ts src/lib/batch-zip.test.ts src/ui/batch-results.test.ts` also exercises cancellation, delayed callbacks, Clear and another run, selected ZIP edits, early finish and the optional resolution limit.

### Browser comparison (2026-12-16)

Tested versions 4 and 5 on the same Mac with Playwright Chromium 159.0.8154.6, Pixel 7 **emulation**. The probe started Run immediately after selection, counted pixels from `createImageBitmap` until `close()` and counted raw buffer bytes passed to `Blob` constructors during archive creation. Both builds produced the same ordered file names and contents, checked by SHA-256 after extracting each ZIP.

| Synthetic input | Output payload | Raw bytes passed to Blob constructors during ZIP creation, version 4 → version 5 |
| --- | ---: | ---: |
| Eight 4096 × 3072 JPEGs, default bulk settings | 8 images, 2,749,952 bytes | 2,750,934 → 982 |
| Pages 1–12 of `big-100p.pdf`, 150 dpi PNG | 12 images, 555,882 bytes | 557,512 → 1,630 |

The peak number of decoded photo pixels held by the app fell from 25,165,824 (two bitmaps) to 12,582,912 (one). ZIP payloads still occupy space; the smaller counts represent new ZIP records, not smaller downloads. Both workflows completed, cancelled without offering partial results, cleared and produced two fresh results on a second run. Browser-internal copies and peak process memory are unmeasured.

### Stress run (2026-12-16)

**Local audit build, Linux.** After `npm run verify`, `npm run e2e:stress -- --workers=1` generated both fixture sets from scratch and passed all 33 checks. The batch tests exported eight 4096 × 3072 JPEGs at a 1,600-pixel longest side or all 100 pages of `big-100p.pdf` as PNG. Each ZIP had the expected number of non-empty entries.

Each cell shows **elapsed seconds / sampled peak MiB** for one run. Timing includes selection, processing and download, plus checking the ZIP entries for batches. The [Linux sampler](../../e2e/mem.ts) sums proportional set size across the test worker’s child processes and their descendants at the start, every 150 ms and at the end. Short peaks can be missed. Where proportional measurements are unavailable, the resident-size fallback can count shared memory more than once. These results describe this build on one host. Emulation does not measure phone memory.

| Playwright project | 8 photos | 100 pages, 150 dpi | 100 pages, 300 dpi |
| --- | ---: | ---: | ---: |
| Chromium 156 | 1.05 / 346 | 2.05 / 311 | 3.56 / 333 |
| Firefox 157 | 0.69 / 594 | 2.19 / 701 | 4.29 / 787 |
| WebKit 27.2 | 1.52 / 593 | 5.57 / 549 | 18.35 / 578 |
| Pixel 7 emulation (Chromium) | 1.05 / 334 | 1.99 / 301 | 3.10 / 330 |
| iPhone 15 emulation (WebKit) | 1.63 / 577 | 5.42 / 528 | 18.22 / 551 |

The desktop tests also used synthetic image-heavy PDFs. Each browser passed a small-file warning control without recording a measurement.

| Operation (seconds / sampled peak MiB) | Chromium 156 | Firefox 157 | WebKit 27.2 |
| --- | ---: | ---: | ---: |
| Merge two 114.5 MiB PDFs | 0.97 / 1,408 | 1.12 / 2,281 | 0.96 / 2,533 |
| Split 114.5 MiB every 10 pages | 0.95 / 973 | 1.77 / 1,983 | 0.94 / 1,575 |
| Add password to 114.5 MiB | 1.63 / 1,078 | 2.49 / 2,212 | 1.76 / 1,965 |
| Export pages 1–5 of 114.5 MiB as PNG at 150 dpi | 0.64 / 806 | 1.76 / 1,650 | 1.55 / 1,268 |
| Rotate 237.5 MiB | 1.11 / 1,775 | 4.15 / 3,018 | 1.12 / 3,064 |

**Version 5, macOS 27.2.1.** All 33 checks passed with one worker. Each elapsed time below covers one synthetic run from selection through download and ZIP entry checks. The photo run used eight 4096 × 3072 JPEGs with a 1,600-pixel longest side for output. Both PDF runs exported all 100 pages of `big-100p.pdf` as PNG. Each ZIP contained the expected number of non-empty files.

| Playwright project | 8 photos | 100 pages, 150 dpi | 100 pages, 300 dpi |
| --- | ---: | ---: | ---: |
| Chromium 159 | 1.26 s | 2.13 s | 5.88 s |
| Firefox 157 | 0.65 s | 2.26 s | 5.45 s |
| WebKit 27.2 | 1.63 s | 3.83 s | 9.04 s |
| Pixel 7 emulation (Chromium) | 1.19 s | 2.11 s | 5.83 s |
| iPhone 15 emulation (WebKit) | 1.21 s | 3.78 s | 9.31 s |

The macOS desktop projects also ran the large-PDF workloads and the small-file control. Peak memory was unmeasured on macOS.

### Repeating the workloads

After `npm run build`, run `npm run e2e:stress -- --workers=1` for the full stress suite. It generates the ordinary and large synthetic fixtures itself. For just the batch cases, run `node scripts/make-e2e-fixtures.mjs`, then `STRESS=1 npx playwright test e2e/batch-memory.spec.ts --project=mobile-chrome --workers=1` and repeat for `mobile-safari`.

The ordinary cases exercise real browser encodes with a delayed callback, Cancel → Clear → Run, group numbering, keyboard navigation and ZIP cancellation. The desktop projects also check leaving during the last ZIP read. The opt-in cases run eight synthetic 4096 × 3072 JPEGs through the default 1,600-pixel fit with JPEG output, and `big-100p.pdf` through PNG at 150 and 300 dpi. They check ZIP entry counts and report project, browser version, completion and elapsed time. Process-tree sampling is Linux-only. Repeat on the same host and settings when comparing builds.

Emulation does not test physical device memory pressure, native file pickers or Safari’s save flow. On a mid-range Android phone and an iPhone, follow [the device checklist](../DEVICE-TEST.md), especially sections 3, 4 and 6. Record the model, OS, browser, workload, completion or last page reached, cancellation and second-run outcome. Physical-device results are pending.
