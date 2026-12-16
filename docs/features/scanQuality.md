# Check scan quality

Choose **Check scan quality** to look for visual problems before saving. The check uses a small preview, so a warning can be wrong and an unflagged page can still be hard to read. It never changes a file, decides a checklist verdict, certifies readability or blocks a download.

## Photo to scan · `#/photo-scan`

1. Select photos or choose **Take a photo**. Use **Previous photo** and **Next photo** to pick the sheet. The check uses the existing **Before** and **After** previews for just this photo; it does not scan the batch.
2. Choose **Check scan quality**. Compare the **Original** and **Corrected preview** notes. **Zoom comparison** enlarges the same relative area in both previews. Pick any of the nine areas by touch or keyboard. A cropped or straightened sheet may have moved relative to the original.
3. **Straighten with corners** opens the current photo’s outline or returns to its active corner. Drag, tap a corner then its new position, or use the arrow keys (Shift for a larger step). Include all the writing and some margin. Manual outlines belong to individual photos, even if names match or you move files. The controls labelled **Adjust all photos** affect the entire batch.
4. An edit clears the old findings. Once the new preview is ready, choose **Recheck corrected preview**. Changing photos closes the check. To retake, use **Take a photo**, move the new photo into position, then remove the old selection. **Run** still uses the chosen settings and order. Check the saved PDF; edge detection, page sizing and fine detail can differ from this preview.

## Application review · `#/packet` and `#/exam-pack`

Run the [application checklist](packet.md), then choose **Check scan quality** in the relevant file’s row. It checks the file represented by the measurements, including the prepared or corrected copy. Where one original corresponds to that copy, compare them side by side. For a single preview, zoom shows the whole picture alongside the detail.

- A PDF starts on page 1. The page buttons offer the first, middle and last pages, without repeats. Only the selected page is rendered and checked. Other pages are **not** covered by its findings. Switching pages or rows discards the old comparison.
- Use **Recheck scan quality** for another look. After a correction, replacement or kit recheck, choose **Check scan quality** on the new result. Review any failed file rules separately. The downloadable checklist and ZIP do not include quality advice.
- **Cancel scan check** stops the pending check; **Close scan check** releases the comparison. A skipped check (for example, a protected PDF or missing offline files) says nothing about the document’s quality. Try a smaller or unlocked copy, or reload online to get missing app files.

## What the hints mean

| Hint | Inspect and try |
| --- | --- |
| Likely underexposure | Most of the paper looks dark. Move into even light and avoid casting a shadow. |
| Possible glare | A patch is very bright, or pale marks stand out poorly against white. Turn off the flash and use indirect light. |
| Possible blur | Changes across strokes are spread out. Hold the camera still, tap to focus and retake. Zoom cannot restore detail. |
| Possible tilt | Lines look slanted. Align the corners or use Deskew scans on a copy of the PDF. |
| Possible cut edge | Several marks approach the indicated side. Widen the crop or retake. A crop cannot recover writing outside the photo. |
| Uncertain | Small, sparse or busy previews can lack enough distinct strokes to assess blur or tilt. Check the original, especially faint handwriting, blank forms, borders, signatures and photographs. |

These are estimates from brightness, local contrast, page margins and the alignment of dark pixels. They cannot distinguish every intentional diagonal from tilt, white paper from glare, or a naturally dark photo from poor lighting. PDF samples show the visible page, including any text and graphics. There is no OCR or automatic classification of page contents.

## Bounds and privacy

Application review checks JPEG, PNG or WebP headers before decoding (first 256 KiB; 16 MiB file, 16,384 pixels per side and 16,777,216 pixels total). The PDF sample uses an 8 MiB file limit, a 12-megapixel limit per embedded image and a 4 MiB pdf.js canvas resizing budget. Only one comparison is open at a time. Application previews are drawn one at a time with an 800-pixel long-edge cap. Photo to scan reuses its own working previews. Analysis uses at most two samples with a 480-pixel long edge in a disposable worker. Each check has a 15-second timeout. A native image decode already in progress may finish after cancellation; the late bitmap is closed.

Only app assets are requested. Files, preview pixels and findings stay in the tab. Changing the input, clearing or leaving releases the review. Peak memory is unmeasured.

Synthetic coverage: `src/lib/scan-quality.test.ts`, `src/ui/scan-quality.test.ts` and `e2e/scan-quality.spec.ts`. On physical phones, compare a clean sheet with a tilted, dark, blurred, reflective or clipped retake. Check whether the indicated area helps identify what to redo, especially for handwriting and mostly blank forms. Device usability remains to be verified separately from emulation.
