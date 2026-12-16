# Real-device test checklist

Everything so far ran on Playwright desktop browsers, a Linux WebKit build (WPE) and device *emulation*. Real Safari, iOS and Android are **untested**. This is a manual checklist for the owner. Use the live site or a preview URL, and only synthetic PDFs and images (never real documents). Record results in the table at the bottom and, when done, in `docs/TOOLS.md` ("Browser results").

Fixtures: run `node scripts/make-e2e-fixtures.mjs`, then copy files from `e2e/fixtures/` (`two-pages.pdf`, `three-pages.pdf`, `rich.pdf`, `encrypted.pdf`, `landscape-orient6.jpg`, `big-100p.pdf`, `huge-page.pdf`, `scan-hin.pdf`, `scan-guj.pdf`, `ESDY-LEAK-7f3a9c-table.pdf`) to the device. For the large-file check, generate `e2e/fixtures-stress/stress-image-30mb.pdf` and `stress-image-120mb.pdf` with `node scripts/make-stress-fixtures.mjs`.

Devices to cover (minimum): iPhone Safari (current iOS), iPad Safari, one mid-range Android with Chrome, and Safari on a Mac.

## 1. File picker
- [ ] Read QR code: deny camera access and read a saved image. Then allow access and try a synthetic QR code and an EAN-13 label in portrait and landscape. Check focus and the camera-use indicator after a match, Stop, timeout, backgrounding, Clear and navigation. Check for no microphone prompt or automatic restart.
- [ ] Compare two synthetic folders if the browser offers folder selection. Check a nested file and an equal-size change. Verify a clear fallback on browsers without directory pickers.
- [ ] In Photo to scan, use **Take a photo** twice. Note whether it opens the camera or picker. Check orientation, cancelling the picker, appending a capture and selecting the same file again.
- [ ] In Submission-ready PDF, select a PDF, add a photo and change their order. Fit to A4 and compare the reported byte count with the saved file’s size.
- [ ] "Select files" opens the system picker; a PDF can be chosen from Files / Downloads / a cloud provider.
- [ ] Multi-select works for Merge and Images to PDF.
- [ ] In the directory, choose a file, append another with **Add files**, cancel a new pick and reorder the two files. Confirm Merge receives them in the chosen order.
- [ ] Choosing the same file twice in a row still works.
- [ ] Dropping a PDF on the home page (iPad / desktop) works; on phones the picker is the only path and is obvious.
- [ ] A file picked from a cloud provider that has to download first does not hang the page.

## 2. Touch interaction
- [ ] On Home, preview two files with the same name. Close and verify order and focus. Try a photo search for `35 KB` with a file selected. Apply the suggestion, change the limit, reset, then open the same tool normally.
- [ ] Check a dark, tilted or cropped photo and a scanned PDF in application review. Zoom in, compare with the original, retake or correct and recheck. Record whether the indicated region helped and any false warnings on fine handwriting.
- [ ] Place a CSV field on a certificate by touch. Preview long Hindi and Gujarati names and a leading-zero ID. Print one sample at actual size before checking the full batch.
- [ ] Switch the interface to Hindi and Gujarati. Check wrapping and focus with the on-screen keyboard, search in both scripts and confirm that switching languages leaves the current text and OCR choice alone.
- [ ] Check shadow removal and background edges with a synthetic image. Print a 35 × 45 mm photo at actual size and measure it. Check the first and last questions on multi-page OMR and written sheets.
- [ ] In Application photo and Passport photo maker, pinch and drag an orientation-6 JPEG. Lift one finger to keep panning, then scroll outside the frame. Check that the saved image matches the preview. Try **Reset crop** and verify the requested dimensions stay the same.
- [ ] Adjust all four photo corners, move a slider and switch between photos. Reorder and verify each crop stays with its own photo.
- [ ] In PDF editor, select two layers, drag together, align, send behind another item and undo. Check preview and saved page agree.
- [ ] In PDF reader, try full screen, swipe a fitted page, pan a zoomed page, search and return. Check the on-screen keyboard does not cover the active control.
- [ ] Select a table region, correct a cell and check the CSV in the system spreadsheet viewer. Check a value starting with `=` remains text with formula protection enabled.
- [ ] Reorder: the Move earlier / later buttons are large enough to hit, the focus ring is visible with an external keyboard, and page thumbnails do not shift under the finger.
- [ ] Organise pages: select two pages, duplicate, undo and move a page by touch. In PDF editor, place and resize text with a finger. Compare the saved PDF with the preview.
- [ ] No hover-only controls. Radio groups (Resolution, Split, Direction) are easy to tap.
- [ ] Pinch-zoom of the page works and nothing overflows horizontally at 320-390 px width.
- [ ] The theme button cycles system / light / dark and the choice survives a reload.

## 3. Processing and downloads
- [ ] Apply an exam preset to a new set of files. Confirm the fit-both range 20–50 KB means 20,480–50,000 bytes, check the saved sizes and retry one failed item. Try a cancelled import and verify earlier settings and results are still usable.
- [ ] Start with just one offline collection, then add a recognition language. Check the indicated tools after closing all tabs and going offline. Remove a collection and check the retained tools again.
- [ ] Trim a short test WAV. Confirm preview playback starts and ends at the chosen times, stops when leaving the tool and matches the downloaded file. Check a device-native compressed recording separately.
- [ ] After opting into the offline copy, close all tabs and reopen offline. Run Make searchable separately on `scan-hin.pdf` and `scan-guj.pdf`. Search for `भारत` and `ગુજરાત` in the saved PDFs using the device viewer.
- [ ] Run Document prep with a password, open the downloaded copy with the chosen password and check the watermark, numbering and page count. Check **Clear** removes download links.
- [ ] Merge three PDFs: the download appears and opens in the system viewer.
- [ ] Split into several files: "Download all (.zip)" saves a zip, and the zip opens in Files.
- [ ] Rename a split part and uncheck another. Save a second ZIP and verify its entries match the selected names.
- [ ] On a browser offering **Copy image**, copy a generated QR PNG and a processed JPEG into a local editor. Confirm the pasted images are legible and the original download is still available.
- [ ] On a browser offering **Share**, rename a result, open and dismiss the share sheet, then share to a local destination. Verify the destination receives just the selected file under its new name and the original tab still works.
- [ ] Protect, then Unlock the result with the same password.
- [ ] `encrypted.pdf` given to Rotate shows the "password-protected" message.
- [ ] Cancel during PDF to images stops it, and Run works again.
- [ ] Switching to another app mid-run and back: the run finishes or fails with a clear message, never a blank page.

### iPhone Safari: returning from a download

Use a physical iPhone. Record the model, iOS and Safari versions, site/build, and the outcome of **each** case below. Note whether Safari downloaded directly, opened a new tab or replaced the tool, and whether a second tap was needed.

- [ ] Merge `three-pages.pdf` and `two-pages.pdf`. Tap the PDF result, use Share → Save to Files if Safari opens a viewer, and check that the saved PDF has five pages. Return to the tool (close the viewer tab or use Back if it replaced the tool). Both inputs and the original result link must still be present. Save it again without pressing Run.
- [ ] Split `big-100p.pdf` using **Every N pages** with **3** pages per file. Tap **Download all (.zip)**. If needed, tap **Save the zip**. Save to Files and check the archive contains 34 PDFs. Return as above and verify the selected file, 34 result links and **Save the zip** are still usable without rerunning Split.

## 4. Canvas limits (iOS especially)
- [ ] On a mid-range Android phone and iPhone Safari, select eight 4096 × 3072 synthetic JPEGs and start Bulk image processor immediately. Save and reopen the ZIP; repeat with pages 1–12 of `big-100p.pdf` in PDF to images. Check order and count. Repeat with Cancel, Clear and a fresh run. Record device, OS, browser, tab reloads, responsiveness and any skipped downloads.
- [ ] `huge-page.pdf` in PDF to images: finishes, and the notice lists the page with the dpi actually used.
- [ ] `big-100p.pdf` at 150 dpi and at 300 dpi: note whether Safari reloads the tab (memory kill) and at roughly which page.
- [ ] Image to PDF with a large photo (12 MP or more) from the camera roll: orientation is correct (including a portrait photo taken on the device).

## 5. Fonts for non-Latin watermarks and page numbers
- [ ] Watermark text in Hindi, Arabic, Chinese, Japanese, Cyrillic and an emoji: each draws real glyphs, not empty boxes. Note any script that shows boxes and whether the missing-font warning appeared.
- [ ] Page numbers with Devanagari, Arabic-Indic and Thai digits look right on the stamped pages.

## 6. Large files
- [ ] `stress-image-30mb.pdf` merged with itself: completes.
- [ ] `stress-image-120mb.pdf`: the large-file warning shows (over 100 MiB). Note whether Merge, Split and Protect complete or the tab is killed, and the device model and free RAM.

## 7. Privacy spot-checks
- [ ] With the device in airplane mode after the first load of the tool, Merge, Rotate and Protect still work (needs the tool to have been opened once online).
- [ ] No "save password?" prompt appears for the Protect / Unlock password fields beyond the browser's normal behaviour; note what appears.

## 8. Additional device and accessibility checks

- [ ] HEIC from the iOS camera roll, on Home and on Images to PDF; a file named `.HEIC` that the browser gives an empty MIME type.
- [ ] Complete both iPhone Safari return-from-download checks in section 3. Keep the screen unlocked and Low Power Mode off.
- [ ] A test image with EXIF orientation 6 placed in a PDF and run through Compress: does it get smaller, and does it still show the right way up?
- [ ] A photo over 16.7 MP in a PDF, Compress at Standard resolution.
- [ ] Arabic and Hebrew watermark text: check letter order (right-to-left). The canvas `fillText` bidi handling has not been checked; Devanagari was checked with poppler on 2026-10-15.
- [ ] Add password / Remove password: does the browser still offer to save the password despite `autocomplete="off"` (item 7 above)? The Show / Hide button should not trigger it.
- [ ] Skip link ("Skip to content") with a keyboard: after activating it, is the place focus lands visible?
- [ ] A file chosen from iCloud that is not downloaded yet: does the page say it is reading, or sit silent?
- [ ] Drop a PDF on the page outside the dashed box (iPad / desktop): it is added, the tab does not open the file.
- [ ] With a file selected, tap the "about & privacy" link: the page asks before leaving. Reload the tab: the browser asks too.
- [ ] Offline copy: make it available, switch to airplane mode, open the third-party notices link from the footer.
- [ ] If the browser has cleared site data while the offline copy was registered: the About page says the saved files are gone and offers to save them again.
- [ ] Add password on a PDF, press Cancel straight after Run, then Run again in airplane mode.
- [ ] Encrypted-file sentence in item 3 must match the tool title ("Remove password") if the wording is changed.

## Results

| Date / build | Device and OS | Browser version | Sections passed | PDF / ZIP return results | Problems found (link issues) |
| --- | --- | --- | --- | --- | --- |
| | | | | | |

Record at least one physical iOS device and one Android device, including both section 3 cases on iPhone Safari.
