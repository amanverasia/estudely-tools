# Tool chains (`#/chains`)

Select 1–100 files in the desired order. Choose a preset or **Start empty**. Each step shows its input, output and current settings. **Add a step** inserts it at the last compatible position. Use **Edit**, **Up**, **Down** and **Remove** with the keyboard or pointer. Each step can appear once. **Run** checks the order, settings, file types, counts and known size limits. Content-dependent checks happen as each step opens its inputs.

| Preset | What happens |
| --- | --- |
| Photo sharing | Resize each image without enlarging (1,600 px longest side by default), strip original metadata, convert to WebP at quality 90, number in order and create one ZIP. Browsers without WebP export use JPEG and report the fallback. |
| Searchable scans | Combine PDFs and photos into one PDF in order, straighten pages, recognise text and compress. Review recognised words before writing the text layer by default. |
| PDF table to chart | Select the page and region in one PDF and correct cells. Trim and deduplicate the CSV, then check label and value columns against a preview. The final download is a PNG. End at Clean CSV instead for a CSV download. |
| PDF to clean text | Read the text layer of one PDF. Review and edit it, join wrapped lines, then remove duplicate lines. Add OCR first for scans. |
| Clean extracted text | Start from a UTF-8 text file. Join wrapped lines, then keep the first occurrence of each line. |

Only the final files become downloads. **Step settings and output sizes** records the configured settings and each step’s output count and bytes. Review edits apply to that run only. Errors identify the failing step. **Cancel** or Escape discards the run, including intermediate results. A browser encoder or OCR worker may finish current work in the background. **Clear** resets the task and releases download links. The original PDF builder remains at `#/workflows`.

## Settings and limits

- **Images:** one result per input, first frame only. Resize and Strip metadata produce PNGs, so run them before Convert images. Canvas output is limited to 16,384 px per side and 16,777,216 pixels. Encoding may increase size. WebP and JPEG accept quality 1–100. JPEG replaces transparency with white. Removing metadata leaves details visible in the picture.
- **Scans:** optional paper-edge detection for photos; check the edges. Choose a tilt range and colour, greyscale or black-and-white finish. Changed pages become pictures and lose selectable text. Rebuilding can remove form fields, links, bookmarks, attachments and accessibility tags. Flatten filled forms first. PDF processing refuses protected or unreadable sources. A detected signature requires fresh agreement before changing the PDF; a change invalidates the signature. Some operations preserve scripts or launch actions; the app does not run them.
- **OCR and compression:** straighten before OCR. Choose English, Hindi or Gujarati, one per run. Check recognition and optional orientation detection; both can be wrong. OCR skips pages with at least 40 selectable characters by default. Reading those pages again can duplicate text. Compression re-saves eligible pictures with JPEG quality 1–100 and a resolution cap of 36–600 dpi. Savings depend on the file. The result shows before and after sizes and keeps the preceding PDF if compression does not reduce it.
- **Tables:** extraction uses the PDF’s text layer, including hidden text. Review one region at a time (40 columns, 2,000 cells, 4,096 characters per cell and 500,000 characters per table). Formula protection starts on; Clean CSV prefixes possible spreadsheet formulas, including signed numbers, with an apostrophe. CSV steps accept one UTF-8 CSV of at most 4 MiB, 2 million characters and 200,000 cells. Choose header handling, trimming, duplicate removal and sorting by the first column. Charts use 1-based column numbers; value column 0 chooses automatically. Blank and non-numeric values are skipped. The chart limit is 80 bars or 1,000 line points.
- **Text:** the reviewer and text-processing steps accept 4 MiB. Unwrap and duplicate removal process at most 100,000 lines. Unwrap can preserve blank-line paragraph breaks and join hyphenated words. Duplicate checks can ignore case and surrounding spaces; blank lines also count.
- **Files:** Rename follows editing, preserves extensions and uses `photo-` for images or `file-` otherwise. Choose the start number (0–999,999,999) and minimum digits (1–9). Create ZIP is last, stores at most 256 MiB uncompressed and numbers duplicate names. Large batches can require substantial memory. Peak memory is unmeasured.

## Recipes and privacy

**Export recipe** downloads a version 1 JSON file on request. **Import recipe** opens a separate local file (16 KiB maximum), validates it before replacing steps and leaves the selected files in place. It never starts a run. Example:

```json
{
  "version": 1,
  "steps": [
    { "kind": "unwrap", "options": { "paragraphs": true, "hyphens": true } },
    { "kind": "unique-lines", "options": { "ignoreCase": false, "trim": true } }
  ]
}
```

The schema in `src/utilities/chains-model.ts` accepts only known steps and exact settings: bounded integers, booleans and fixed choices. Both import and export reject unknown or missing fields, incompatible transitions and duplicate steps. There is no setting for filenames, document content, passwords, signature agreement, free-form text, review edits or results. The tool keeps the working plan and intermediate files in tab memory. Only same-origin app assets are fetched. A saved offline copy contains app assets only.

`src/utilities/chains*.test.ts` covers planning, recipes, cancellation, consent and synthetic text, CSV and archive runs. `e2e/chains.spec.ts` covers browser workflows, review, real downloads, keyboard controls, CSP and storage.
