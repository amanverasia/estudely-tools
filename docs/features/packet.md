# Application checks and exam preparation

## Application packet · `#/packet`

1. Select 1–30 files, including any that might be the wrong type. The three initial roles are examples: a required photograph and signature, and an optional certificates PDF. Add, rename, move or remove roles to match the form. Each role takes one file.
2. Open **Assign file** to check the suggestions. They use the file order and declared types. The numbers distinguish files with the same name. Choosing a file already in use swaps the assignments. Choose **None** to leave a role empty. Manual assignments and corrected copies stay with the role when files move. **Assign in file order** pairs the first file with the first role, and so on.
3. Open **Edit rules**. Choose one or more of JPEG, PNG, WebP and PDF. Set image width and height in pixels, PDF page width and height in millimetres, minimum and maximum pages, and size limits in KB or exact bytes. Blank limits are skipped. Equal page limits mean an exact count. If either an image or a PDF is allowed, the corresponding dimension rules apply.
4. Choose **Run**. The checklist compares the expected and actual values for each rule. Required omissions, extra files, unreadable files and incorrect file labels appear together. An omitted optional file is separate from a supplied file that fails. The text download includes the checklist, roles and filenames.

### Fix one item

- **Correct file label and recheck** changes only the name and declared type of a copy. It is offered when the detected format is allowed but the file under review is mislabeled.
- **Make JPEG**, **Make PNG** or **Make WebP** uses the role’s dimensions. Fit on white preserves the whole image; centre crop trims the edges. A PDF can supply a single selected page as a picture. Check that page before using it: other pages, interactive fields and selectable text are not part of the image.
- **Make PDF and recheck** can turn an image into a page or keep specific original PDF pages. Enter `all`, a page number or a list such as `1, 3-5`. Other pages are omitted. Pages fit the requested paper size without stretching. A single specified side uses the first kept page’s proportions. An oversized PDF gets a compression attempt.

Corrections start from the original to avoid repeatedly encoding a copy. Page selections and framing stay with that file and role while other items are fixed. A correction is measured before it replaces the previous copy; **Cancel** or Escape stops the run. **Use original instead** discards that role’s copy. Assigning a different file resets its corrections. The downloads contain corrected copies and `packet-checklist.txt`; keep the other originals. The number in a corrected filename identifies the role even after reordering.

## Exam application kit · `#/exam-pack`

The first two images are the photo and signature. Other images and PDFs become one certificates PDF in selection order. Use the file list to move them. The kit checks for at most 300 certificate images before reading them, including on recheck. PDFs do not count toward this image limit. The defaults are JPEG at 413 × 531 px and 20–50 KB, JPEG at 300 × 100 px and 10–20 KB, and an optional certificates PDF with a 500 KB maximum.

Enter the settings directly, or paste labelled instructions and choose **Preview requirements**:

> Photograph: 200 × 230 pixels, JPEG, 20–50 KB. Signature: 140 × 60 pixels, 10–20 KB. Certificates: PDF, maximum 500 KB.

The local parser recognises English role labels, `x`, `×`, `*` or `by` between dimensions, `px` or `pixels`, ranges with dashes or `to`, and explicit minimum, maximum or strict upper bounds. It can propose exact bytes or a KB convention. Check any ambiguous units, unapplied numbers and conversions against the form. It recognises qualifiers such as “required certificates” and “certificates: not mandatory”. Conditional or conflicting requirements need review. The parser reads at most 20,000 characters and cannot interpret every form or exception.

Check warnings and proposed values against the original. For example, the signature format is unspecified above. Edit the proposals, leave fields blank to keep existing values or uncheck a section. **Apply reviewed requirements** validates the selected sections together. **Discard requirements** clears the draft. Editing the pasted text invalidates the preview. Neither previewing nor discarding changes kit settings.

**Run** prepares the files and reopens the exact outputs for the checklist before download. Check failures even if the ZIP is available. **Fix photo**, **Fix signature** or **Fix certificates** returns to that part’s settings. Adjust framing or [signature cleanup](signature.md), or choose a replacement source just for that part. A certificate replacement replaces the whole certificate selection. **Use original selection** restores that part’s original inputs. **Recheck kit** regenerates changed parts and measures every output again. The kit ZIP contains the selected prepared files.

## Reuse and review

Both tools offer **Export preset** for settings-only JSON. **Import preset** opens a separate review; you can edit the proposed settings or cancel. Applying it keeps the selected files. Check the suggested assignments again: packet roles are rebuilt without your custom names, corrections or manual assignments. In the kit, applying replaces the pasted draft. Give any required confirmations again.

On the checklist, **Check scan quality** examines the file that was measured, including any corrected copy. Where pages correspond, compare against the original. For a multi-page PDF only the displayed sample page is checked. Closing the check or changing the results releases that review. These suggestions can be wrong and do not change the rules, text report or downloads.

## Measurements, limits and privacy

- Checks use file signatures, decoded image orientation and exact byte counts. The default is 1 KB = 1,024 bytes, inclusive. Set a rule to 1,000 bytes per KB, exact bytes or **Fit both KB limits**. A 20–50 KB range that fits both requires 20,480–50,000 bytes. **Under** lowers the allowed maximum by one byte, so exactly 50,000 fails in that example. Check the effective range before processing. **Photo requirements** (`#/check-photo`) remains available for a single picture.
- PDF checks use the displayed visible page after rotation and user-unit scaling. Every page must match within ±0.5 mm, allowing for the inspector’s 0.01-point rounding. This is a structural check; review content and legibility separately. A protected PDF needs an unlocked copy.
- Changing a signed PDF invalidates its signature. Keep the signed original. The tools ask for confirmation before changing a detected signed document. Rebuilding PDFs can lose fields, links and bookmarks. Straightening scans can remove selectable text.
- JPEG tries different qualities; PNG and WebP use fixed encoding settings. File sizes can increase, and compression can lower quality or miss a target. There is no artificial padding to reach a minimum. Browser codecs vary. Canvas output is limited to 16,384 pixels per side and 16,777,216 pixels in total. Peak memory is unmeasured. Meeting the displayed rules does not guarantee acceptance.
- Files, pasted instructions, settings, measurements and copies stay in tab memory. **Clear** or leaving the tool releases the editor’s state and download links. Only same-origin app assets are fetched; the optional offline copy stores app assets only.

Synthetic regression coverage: `src/utilities/packet.test.ts`, `src/utilities/packet-editor.test.ts`, `src/utilities/requirements.test.ts` and `e2e/packet.spec.ts`.
