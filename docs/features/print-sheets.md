# Printable sheets · Applications & exams

Check the page size, preview and page count before choosing **Run**. Use **Previous** and **Next**, or focus either button and press the arrow keys, Home or End. **Enlarge preview** lets you scroll through details on a small screen. To keep physical dimensions, print the downloaded PDF on the matching paper at **Actual size (100%)**, with **Fit to page** off. Check the printer’s non-printable margins and measure a test copy before printing a batch.

## Photo sheets · `#/photo-sheets`

Select 1–50 images. Set a common frame width and height (5–297 mm), minimum margin and spacing (both 0–100 mm) in 0.1 mm steps. Choose A4, A5, US Letter, 4 × 6 in or 5 × 7 in, portrait or landscape. Set 1–100 copies for each photo. Moving a photo also moves its count.

- **Centre crop** fills the frame and trims excess pixels. **Fit whole photo** preserves the image with white padding where necessary. The dimensions are the final frame, including padding. Optional thin cut guides mark its edges.
- The grid starts at the top left after the margin. Copies fill rows in selection order. The preview reports how many fit on a page and how many spill onto later pages. Extra copies go into the same PDF at the same scale. A frame that cannot fit, or a batch over 250 pages, needs a smaller layout or batch.
- The browser decodes each image in its displayed orientation and draws it on white. The PDF reuses one JPEG per selected image, sampled at 300 pixels per inch. Small originals can still look soft. Image format availability depends on the browser. The combined prepared JPEGs are limited to 64 MiB.

## Blank exam sheets

Both use portrait A4 (210 × 297 mm), 10–30 mm margins, page numbers and optional blank lines for Name, Roll number, Class, Subject, Date and Set code on each page. Choose the fields to print; leave them blank for the candidate.

- **OMR sheets** (`#/omr`): 1–500 questions, 2–8 choices labelled A through H as needed. Numbers run down each column. The grid adapts its column count and rows to preserve spacing around the empty bubbles. These are practice sheets; compatibility with OMR readers is not guaranteed.
- **Written answer sheets** (`#/answer-sheets`): 1–200 numbered questions. Choose ruled lines or an empty box. Set 1–32 lines of space (8 mm each) and 0–1,000 marks in quarter-mark steps. Zero hides the marks. **Adjust a question** changes the marks and space for a specific number. Each heading stays with its entire writing area. If a block is too tall for a fresh page, reduce the lines, fields or margin.

## Implementation and privacy

`src/utilities/print-sheets-layout.ts` creates page plans in millimetres. The canvas preview and PDF writer use the same positions and photo framing. The writer converts millimetres to PDF points at 72 per inch; labels, circles, guides and writing lines remain vector content. A same-origin worker receives only the layout and prepared JPEGs and terminates after export, error or cancellation. Clearing the tool or leaving it releases the preview and stops pending work. The app keeps files, names, settings, previews and results in tab memory; the optional offline copy saves app assets only. Peak memory is unmeasured.
