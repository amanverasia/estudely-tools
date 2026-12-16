# Inspect my files

Select or drop files in the home or category bar. The usual suggestions use names, browser types, counts and sizes. **Inspect my files** is optional and appears only for file selections, including files pasted from the clipboard. Pasted text drafts use their own suggestions.

Choose **Inspect my files** to start the local checks. The button becomes **Cancel inspection** in the same focus position. A live status and progress bar follow the selection. Each suggestion gives the reason, confidence, numbered originals and compatible next steps. Tab to a link and press Enter to open the tool with just those originals in selection order. Repeated picks and duplicate names keep their distinct positions. Opening another tab carries no files.

Cancel keeps the selection and discards the checks. Replacing, adding, removing or reordering files, switching to a text draft, clearing the selection or workspace, and leaving the view all discard the report and stop the run. A new selection always needs a new click. No tool runs automatically from a finding.

## What the checks mean

| Finding | Evidence and limits | Next step |
| --- | --- | --- |
| Likely scan-only PDF · medium | The first, middle and last pages each draw a picture at least half the page area with a bounding box overlapping at least half the page. A text block, including a hidden text layer, rules out the suggestion. Photos can look like scans; unsampled pages, clipping, tiled images, forms and annotations can change the answer. | **Make searchable**. Choose English, Hindi or Gujarati, one language per run, and check the OCR for mistakes. |
| Protected PDF · high | A password is required or PDF permissions indicate encryption, including owner-only protection. Page checks stop. Inspection never asks for a password. | **Remove password** with the password you know. |
| GPS metadata · high | A valid EXIF latitude and longitude pair was found in a JPEG, PNG or TIFF header. A missing suggestion cannot rule out other location tags or metadata beyond the sample. | **Image metadata** to review, or **Remove metadata** for a copy. If a listed photo has large dimensions, **Bulk image processor** can shrink and strip tags together. |
| Large image · high | Declared width or height over 4,096 pixels or over 12 million pixels in total for JPEG, PNG, GIF, WebP or BMP. Otherwise a recognised image over 5 MiB gets a file-size suggestion. Headers do not prove the browser can decode the picture. | **Resize image** for dimensions or **Compress image** for bytes. Compare the result; savings vary. |
| Duplicate files · high | Same byte count and matching whole-file SHA-256 checksums within each numbered group. Similar names, prefixes and pictures alone do not count. | **Find duplicate files** to review groups. Originals are never deleted. |
| Possible file type mismatch · medium | A recognised header or specific browser type disagrees with a known extension. The check allows common aliases and ignores generic types, unfamiliar extensions and ambiguous containers such as ZIP-based documents. Headers can be misleading. | **Identify file type** for a closer look. |

## Bounds and privacy

- The first 32 files are checked sequentially. Signatures use the first 1 KiB. Image checks read at most the first 256 KiB without decoding a bitmap.
- PDF and duplicate checks share one whole-file read per candidate, with an 8 MiB per-file and 32 MiB combined budget, separate from header reads. Only equal-size candidates are hashed. A skipped file never gets a prefix-based duplicate match.
- At most six PDFs are sampled, with at most three distinct pages each. Each PDF has a disposable PDF.js worker, a 10-second timeout and a 12-million-pixel embedded image limit. Inspection reads drawing instructions in chunks and stops at the first chunk that would exceed 10,000 operations on a page. It retains the graphics transforms and image evidence across chunks, not the page’s operator list. Text rules out a scan immediately. An incomplete, over-budget or timed-out sample cannot produce an OCR recommendation. These limits do not cap all decoder allocations. Peak memory is unmeasured.
- Unreadable, empty, over-budget or complex inputs get short notes by position where a check could not run. Other files can still produce suggestions. A report with no suggestions only describes the checks that completed.
- Inspection loads local application modules and any required same-origin PDF assets on demand. File handles, bytes and observations stay in tab memory. The report omits coordinates, hashes, PDF text and parser errors. Links carry only tool routes; the handoff uses the existing one-use in-memory slot. Cancel stops waiting for browser reads or digests already underway and ignores their late results.

**Maintenance and offline copies.** PDF.js 6.4.299 has no public streaming equivalent of `getOperatorList`. `drawingStream` in `src/lib/inspection-pdf.ts` uses the worker’s internal `GetOperatorList` stream for the original, unedited page. Recheck this adapter on upgrades. If that stream is unavailable, inspection skips the PDF sample rather than switching to a full-page read. The existing lazy `inspection-pdf` import and same-origin PDF.js worker remain in the PDF-capable offline collections. A cold copy without those assets can still run the other checks.

Synthetic cases in `src/lib/inspection.test.ts` include a compressed 24,000-operation page, an unfinished producer, late text, truncation and cancellation during a stalled read. `src/ui/inspection.test.ts` covers selection and handoff behaviour. `e2e/inspection.spec.ts` covers cancelled and restarted reads, keyboard and touch at 320 px, destination intake, protected and scanned PDFs, and privacy checks across requests, URLs, console, storage and CSP.
