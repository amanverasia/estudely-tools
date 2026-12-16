# CSV editor and JSON workbench

Both tools take pasted text or one UTF-8 file through the shared **Input text** field (4 MiB file limit). Browser text fields normalise line endings to LF. Character budgets below count UTF-16 code units. Only the open tab holds drafts, history and results. Clear or leave the tool to release them. Copy, download and handoff require a user action.

If a file contains invalid UTF-8, the editor keeps the current draft and download. Open the original in **Text encoding** to choose a different decoder. Opening a valid replacement asks before discarding manual edits.

## CSV editor · `#/csv-editor`

Open a table or choose **Start a blank table**. Detection compares commas, tabs, semicolons and pipes outside quoted cells. Check the displayed delimiter and override it if the preview is wrong. A leading BOM is ignored. Quoted line breaks, doubled quotes, blank records, trailing empty fields, leading zeroes and Unicode stay in the table. A final line ending terminates the last record. Uneven records are flagged and padded on the right to the widest record. Broken quoting stops the entire import and identifies the record and column, counting the first record as 1.

- The first record is an editable header by default. Turn off **First row contains column names** to treat it as data. Data rows and columns start at 1. Select a cell to move or delete its row or column. **Add row** and **Add column** insert after the selection.
- At a cell edge use arrows to move. Enter moves down; Shift+Enter inserts a line break. Page Up/Down change pages. Ctrl/⌘+Home and Ctrl/⌘+End reach the first and last cells. Tab leaves the grid. The row picker jumps to a numbered data row.
- **Undo** or Ctrl/⌘+Z in a cell restores one edit, including a deletion or move. The last 20 grid edits are kept. Leaving a changed cell commits its text to the input in the selected delimiter, quoting every field. Changing the input text or delimiter starts a new grid history.
- Limits: 5,000 records including the header, 64 columns, 50,000 cells after padding, 8,192 characters per cell and 1,000,000 characters each for input and the fully quoted grid (one separator or line ending per cell). Pages show at most 25 data rows and 300 data cells, plus the header. Run includes every page.
- **Run** produces `edited.csv` (`text/csv`), with quoted fields, doubled internal quotes and CRLF between records. Formula protection is on by default and prefixes potential formulas, including signed numbers, with an apostrophe on export only. Disabling it can let spreadsheet apps run formulas. **Column statistics** and **Chart from CSV** recognise protected signed numbers. **CSV ↔ JSON** can use the revised headers if they are unique and non-empty.

## JSON workbench · `#/json-workbench`

**Run** validates one JSON value, including top-level primitives. **Format** uses two spaces, four spaces or tabs. **Minify** removes whitespace outside tokens. **Validate** returns the input with its spacing intact. Open a branch of the tree with its disclosure control or Enter/Space. Each branch shows 40 children per page; closing it releases the child views. Long string values expand separately.

Keys stay in source order, including repeated keys, and number spellings are preserved verbatim. The workbench flags repeated keys (including equivalent escaped spellings) and numbers that might lose precision or sign in other applications. Syntax errors give a one-based line and column in Unicode code points, without input excerpts. Strings and URLs are inert text.

Limits: 2,000,000 input characters, 50,000 values including containers, 100 nested containers and 4,000,000 output characters. A dedicated worker handles validation, formatting and the tree model. **Cancel** terminates it. Copy text and download use the complete output, including for results larger than the shared 1 MiB text preview.

The output is `application/json`. `records.json` marks a candidate for **CSV ↔ JSON**: a non-empty array of flat objects with at least one key, no repeated keys or flagged numbers, at most 200,000 cells including headers after expansion, and at most 2,000,000 output characters. Other results are `document.json`. The workbench records this check on the result Blob. It survives a direct rename or a rename-only recipe. After packing and unpacking a ZIP, run the workbench again to verify the extracted JSON before conversion.

**CSV ↔ JSON** reads flat records in source order, rejects repeated keys and preserves number spellings, including exponents. Missing and null values become empty cells. Formula protection still prefixes signed values on CSV export.
