# Finishing large batches on a phone

**Bulk image processor** (`#/bulk-images`) processes the selection in order. To keep fewer finished pictures in the tab, check **Work in smaller groups to use less memory**. Set **First photo** and **Last photo** (inclusive), then **Run**. Save the results before changing the range. **Next group** advances by the range length, shortening the last group if needed. For example, after 1–8, the next two pictures in a ten-photo selection are numbered `009` and `010`. The longest side, format, quality and name prefix stay as chosen. Uncheck the option for the whole selection.

**PDF to images** (`#/pdf-to-images`) accepts a list or range in **Pages**. Try `1-8`, save those files, then enter `9-16`. The order in the field is the export order. **Show page previews** opens the picker; arrow keys, Home and End move between pages, and Space or Enter toggles a page. Above 300 pages use the field alone. A run can make at most 300 images. Changing the preview never changes the output resolution.

- Choose 72, 150 or 300 dpi. By default a page over the 16,777,216-pixel canvas limit is reduced and the result notice reports the actual dpi. Uncheck the reduction option to stop instead. A different resolution or JPEG instead of PNG is a separate choice.
- **Stop and keep what’s done** finishes the current PDF page and offers the completed images with a partial-run notice. **Cancel** discards the current run. Run again with the same settings or **Clear** to start over.
- **Download all (.zip)** packages the finished results. To make smaller ZIPs, choose **Select none**, check a group and choose **Download selected (.zip)**. Each file also has its own download link. **Cancel ZIP** (or Escape on either ZIP button) stops preparation without losing results, checkmarks or names. A selected-file rename or selection change also invalidates the old archive. **Save the zip** repeats a completed save without rebuilding it. [Retry failed items](retry.md) still applies to the PDF tools that process several input PDFs.

## What stays in memory

The original selection, completed result Blobs and any explicitly [kept files](workspace.md) still need space. The application does not save document data to browser storage, inspect device memory or send measurements. A very large individual source can still exhaust the browser. The browser controls when released resources are reclaimed.

- The first-photo preview and export share one render slot. Run cancels a queued preview, reuses a finished encoding only for the same file and settings, and removes the preview URL. A native decode or encode already in progress may finish after Cancel; another render waits for its cleanup. Each source bitmap closes immediately after drawing, before encoding. The canvas is reset before metadata cleanup.
- The PDF picker starts closed for documents over 24 pages or at least 32 MiB. Its scroll window holds at most 24 thumbnails, each at most 512 pixels on the long side. On Run, the picker releases its URLs and closes the preview document before the export opens its own copy. The original input buffer stays usable. Export handles one page at a time, resetting the canvas and cleaning up the page between renders.
- Stored ZIPs still read each byte for CRC checks, one slice of at most 1 MiB at a time. The archive uses the immutable slices as payload and new buffers for ZIP records. This avoids writing all the payload bytes into new Blobs. Browser-internal copying is unmeasured. Large selections (at least 64 MiB or over 100 items) get a reminder about smaller ZIPs before preparation. Classic ZIP limits, including headers and directory, are checked before any payload read.

## Reproducing the checks

Tested with deterministic Vitest fixtures. The counts below are application-level observations, **not** process memory. Peak memory is unmeasured.

| Synthetic workload | Before | After |
| --- | --- | --- |
| Eight 4096 × 3072 bitmap stand-ins; Run during a delayed preview encode | 2 active bitmaps (25,165,824 pixels), 2 simultaneous encodes | 1 active bitmap (12,582,912 pixels), 1 encode; no source bitmap held during encode |
| Eight 1,048,833-byte results; 8,391,630-byte stored ZIP | 8,391,630 raw bytes passed to Blob constructors | 966 raw bytes (ZIP records); same payload, order and file lengths |
| 100-page simulated picker, then ordered export | The previous grid retained every visited thumbnail until teardown; its open PDF could overlap export | At most 24 live preview URLs even with all cells intersecting; one open document across preview and export |

`npm test -- src/utilities/batch-memory.test.ts src/tools/defs/batch-pages.test.ts src/lib/batch-zip.test.ts src/ui/batch-results.test.ts` also exercises cancellation, delayed callbacks, Clear and another run, selected ZIP edits, early finish and the optional resolution limit.

### Browser comparison (2026-12-16)

Tested versions 4 and 5 on the same Mac with Playwright Chromium 159.0.8154.6, Pixel 7 **emulation**. The probe started Run immediately after selection, counted pixels from `createImageBitmap` until `close()` and counted raw buffer bytes passed to `Blob` constructors during archive creation. Both builds produced the same ordered file names and contents, checked by SHA-256 after extracting each ZIP.

| Synthetic input | Output payload | Raw bytes passed to Blob constructors during ZIP creation, version 4 → version 5 |
| --- | ---: | ---: |
| Eight 4096 × 3072 JPEGs, default bulk settings | 8 images, 2,749,952 bytes | 2,750,934 → 982 |
| Pages 1–12 of `big-100p.pdf`, 150 dpi PNG | 12 images, 555,882 bytes | 557,512 → 1,630 |

The peak number of decoded photo pixels held by the app fell from 25,165,824 (two bitmaps) to 12,582,912 (one). ZIP payloads still occupy space; the smaller counts represent new ZIP records, not smaller downloads. Both workflows completed, cancelled without offering partial results, cleared and produced two fresh results on a second run. Browser-internal copies and peak process memory are unmeasured.

### Stress run (2026-12-16)

Tested with `npm run e2e:stress -- --workers=1` on macOS 27.2.1. All 33 checks passed. Each elapsed time below covers one synthetic run from selection through download and ZIP entry checks. The photo run used eight 4096 × 3072 JPEGs with a 1,600-pixel longest side for output. Both PDF runs exported all 100 pages of `big-100p.pdf` as PNG. Each ZIP contained the expected number of non-empty files.

| Playwright project | 8 photos | 100 pages, 150 dpi | 100 pages, 300 dpi |
| --- | ---: | ---: | ---: |
| Chromium 159 | 1.26 s | 2.13 s | 5.88 s |
| Firefox 157 | 0.65 s | 2.26 s | 5.45 s |
| WebKit 27.2 | 1.63 s | 3.83 s | 9.04 s |
| Pixel 7 emulation (Chromium) | 1.19 s | 2.11 s | 5.83 s |
| iPhone 15 emulation (WebKit) | 1.21 s | 3.78 s | 9.31 s |

The desktop projects also tested merging two 114.5 MiB image PDFs, splitting one into ten-page groups, protecting one, exporting its first five pages at 150 dpi, rotating a 237.5 MiB PDF and checking a small-file control. These are observations from one host. Peak memory is unmeasured.

### Repeating the workloads

After building and generating the usual synthetic fixtures, run `STRESS=1 npx playwright test e2e/batch-memory.spec.ts --project=mobile-chrome --workers=1` and repeat for `mobile-safari`. The ordinary cases exercise real browser encodes with a delayed callback, Cancel → Clear → Run, group numbering, keyboard navigation and ZIP cancellation. The desktop projects also check leaving during the last ZIP read. The opt-in cases run eight synthetic 4096 × 3072 JPEGs through the default 1,600-pixel fit with JPEG output, and `big-100p.pdf` through PNG at 150 and 300 dpi. They check ZIP entry counts and report project, browser version, completion and elapsed time. Process-tree sampling is Linux-only. Repeat on the same host and settings when comparing builds.

Emulation does not test physical device memory pressure, native file pickers or Safari’s save flow. On a mid-range Android phone and an iPhone, follow [the device checklist](../DEVICE-TEST.md), especially sections 3, 4 and 6. Record the model, OS, browser, workload, completion or last page reached, cancellation and second-run outcome. Physical-device results are pending.
