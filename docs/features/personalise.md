# Bulk personalisation · `#/personalise`

Use one blank certificate, letter, label or card design and a class list. Each included data row makes one page.

1. **Select files** above the options to choose the background. Use a single PDF page that opens without a password, or a browser-readable image such as JPEG or PNG. Anything visible on that design appears on **every** page. Extract a single page first if needed.
2. **Select CSV** separately. Save as UTF-8 with different, non-empty column headers. For example:

   ```csv
   Name,Roll,Class
   "Dua, A",0001,6A
   नीला,0002,6A
   કિરણ,0003,6B
   ```

   The CSV editor’s parser recognises commas, tabs, semicolons and pipes, quoted commas, doubled quotes and quoted line breaks. Data row 1 is the first record **after** the header. Blank records keep their positions. A short record has empty trailing cells; extra cells need corresponding headers. Correct malformed quotes or duplicate headers in the CSV before selecting it again.
3. Under **Text fields**, choose a **CSV column**. Use **Add field** for another line. Select a numbered field to adjust it, or **Remove field** to drop it. Only mapped values print. Identifiers such as `0001`, spaces and formula-like strings stay literal. Multiple fields can use the same cell.
4. Set the field’s left edge, baseline distance from the top and width in millimetres. Set the font size in points (5–96) and choose Left, Centre or Right. Drag the active guide, focus it and use arrow keys (1 mm, Shift for 5 mm), or type the coordinates (0.1 mm steps). **Enlarge preview** lets you scroll through details. **Hide guide** shows just the page. Guides never print.
5. Move through **Row preview** with the row number or Previous/Next. **Next flagged row** visits problems in the chosen range. Edit the cells below the preview, adjust the field for everybody, or check **Skip this row**. Corrections affect that record in this tab only. Resolve missing values, tabs/line breaks, text outside a field or page, and suspected missing glyphs before running. Unmapped columns do not block export. Check for overlapping fields and contrast against your design yourself.
6. Choose **Just this row**, then **Run**. Print a sample on matching paper at **Actual size (100%)**, with **Fit to page** off. Measure it and check margins, names and identifiers. Set **First row** and **Last row** for a smaller batch or choose **All rows**; a checked skip still applies.
7. **Individual PDFs** creates one link per successful row in CSV order. With multiple results use **Download all (.zip)** or check a subset. Names begin with a stable row number and normally include a cleaned, shortened first field. Uncheck **Include the first field in file names** for number-only names such as `row-003.pdf`. **Combined PDF** makes one printable file in the same order. Open **Row report** for each original row’s generated name, page number, skip or failure. Save results before changing settings or replacing inputs.

## Print size, fonts and limits

- Templates: 16 MiB, 20–450 mm per printed side. PDF pages use the displayed crop, rotation and user unit. Choose 150 or 300 dpi for the PDF background; a render over 16,777,216 pixels is refused rather than silently reduced. Images use the browser’s oriented pixels (16,384 per side and 16,777,216 total). The initial width fits the proportions to an oriented A4 sheet; set **Image print width (mm)** to change it. Height follows the aspect ratio. Image formats and first-frame decoding depend on the browser.
- The visible background is flattened on white to JPEG (quality setting 0.96). Fine lines and small originals can look soft. Links, editable form fields, tags and original selectable text are not preserved. New text is shaped by the browser with device fonts and drawn as transparent images at 4 pixels per point (288 dpi). The same layout and ink bounds drive preview and export. Glyph checks compare pixels with missing-character boxes; they can miss substitutions or flag a usable glyph. Inspect Hindi, Gujarati and other scripts on the actual device. Use a device with suitable fonts if necessary.
- CSV: 1 MiB, 100 data rows, 24 columns, headers of 1–80 characters. The shared parser also limits cells to 8,192 characters and input and quoted grid to 1,000,000 characters. Map 1–6 fields of at most 256 characters each, one line per field. A single text image is limited to 2 million pixels and the prepared text images for one row to 4 MiB.
- Limit: 32 MiB of generated PDF files per run, before ZIP packaging. Individual PDFs repeat the background; the combined PDF reuses it. The tool checks background copies before starting, then checks actual output sizes. If individual results reach the limit, save the completed files and retry a smaller range. A combined document that cannot be completed is discarded. A row that could not be drawn is reported separately. Peak memory is unmeasured.

## Local lifecycle

The tool keeps the list, corrections, design and results in tab memory. It processes one row at a time; its same-origin writer worker receives only background and text images with page geometry. Each individual PDF uses a fresh document. **Cancel** discards an unfinished run and keeps the editor for retry. Replacing the design resets field placement; **Remove list** or selecting another CSV removes the current rows, corrections and mapping. **Clear** or leaving the tool stops work and releases previews and result links. No remote fonts, document storage or external processing are used.
