# Preview selected files on Home

Select, drop or paste files on Home or a category page. Choose **Preview** next to a single file, or expand the selection to find **Preview** on each numbered row. The order and file number distinguish repeated names. A pasted text draft also has a preview.

Use **Previous file** or **Next file** to check another item. **Close** or Escape returns focus to the button that opened the preview. The selection stays in place, including edits to its order. Keyboard users can Tab between controls, use Enter or Space on buttons, and scroll a long excerpt with the keyboard.

## Open a tool

- **This file only** opens the displayed original. For example, **Word counter** receives the entire file, even when the preview stops after a few lines.
- **Matching PDFs** or **Matching images** appears for compatible groups within a mixed selection. For example, preview the last PDF in a PDF → photo → PDF selection and choose **Merge PDFs** to pass the two PDFs in that order.
- **All selected files** passes the full list in its current order. Choose **Create ZIP** to include the photo too. Actions follow each tool’s file count, type and size rules. Unopened files are matched by metadata; a tool can still find a problem with an input.

Open links in the same tab to pass files. A new tab starts empty. Preview does not add a [workspace](workspace.md) copy. Opening a tool ends the Home selection.

## What the preview reads

Ordinary file suggestions use names, types, counts and sizes. **Preview** reads one item on request. [Inspect my files](inspection.md) is a separate action. The preview shows the exact byte count and a type from the browser or, for some missing or generic types, the extension.

| Input | Preview |
| --- | --- |
| JPEG, PNG, WebP | A still thumbnail and the oriented pixel dimensions. The first 64 KiB must contain a recognised header with dimensions within 16,384 pixels per side and 16,777,216 pixels total. |
| PDF | Page 1, its visible size in points and the document’s page count. Embedded images are limited to 16,777,216 pixels. Protected PDFs offer **Remove password** and **PDF inspector** for that file. Home never asks for a password or starts OCR. |
| UTF-8 plain text, Markdown, CSV, TSV, JSON | Literal text from the first 4 KiB. An incomplete final character at the cutoff is omitted. Markup, links and formulas are displayed as text. |

Image and PDF previews require files of 16 MiB or less and draw at most 640 pixels per side. Peak memory is unmeasured. If a file is too large, unsupported, empty or unreadable, close the preview or move to another file. If the PDF renderer is missing from a [selective offline copy](offline.md), reconnect and save **PDF tools** for future offline previews. Other supported previews remain available.

Switching items, closing, changing or clearing the selection and leaving the page discard the preview and cancel outstanding work. Late browser reads or decodes cannot replace a newer preview. The app releases canvases, closes bitmaps and destroys PDF document tasks. Home loads `home-preview-pdf` on demand, using a task-owned PDF.js worker with diagnostics off. Keep that chunk in the PDF-capable offline collections. Files and excerpts stay in the tab. Only app assets are requested; handoffs put tool routes in links and originals in the one-use memory slot.

`src/views/home-preview.test.ts` exercises consent, limits, language changes, identity, handoffs and teardown. `e2e/home-preview.spec.ts` covers keyboard and touch at 320 px, same-named inputs, protected files, switching during a PDF render, privacy and a cold offline start without the PDF renderer.
