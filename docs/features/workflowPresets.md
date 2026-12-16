# Reuse application and PDF settings

Use **Export preset** in **Exam application kit** (`#/exam-pack`), **Application packet** (`#/packet`) or **PDF workflows** (`#/workflows`). It downloads a small JSON file and shows a summary of the exported settings. In PDF workflows, select the source files first to open the builder. Exporting does not require running the tool.

1. In the same tool, choose **Import preset** and select the JSON file separately from your documents.
2. Check each role or step in **Review preset**. Open **Edit settings** to change the proposal. In a packet, leave optional limits blank to skip them. In workflow compression, a blank target means no size target.
3. Choose **Cancel import** or press Escape to keep your current settings, work in progress and result links. Invalid files also leave the task alone.
4. **Apply preset** replaces the settings and clears old results. The selected originals stay in their current order. Review the new settings and supply the missing inputs, then choose **Run** yourself.

## What gets reused

| Tool | Preset settings | Check or enter again |
| --- | --- | --- |
| Exam application kit | Photo and signature formats, pixel dimensions and size rules; certificate PDF requirement, size rule and straightening choice | Photo framing and signature cleanup are specific to the current images. Applying clears pasted instructions and approval to change signed PDFs. |
| Application packet | Ordered roles, required/optional status, allowed formats, pixel dimensions, page dimensions and counts, size rules | Only Photograph, Signature and Certificates keep their standard names. Other roles become Document 1, Document 2, etc., by position. Check the new suggested file assignments. Corrections and approvals are not reused. |
| PDF workflows | Image conversion and scan options, form flattening, step order, rotation angle, deskew settings, OCR language and handling, page layout, bookmark mode, numbering, watermark style and compression choices | Custom page ranges, custom bookmarks, watermark text, passwords and permissions need fresh input. Those steps open for editing. An all-pages choice stays all pages. Confirm any changes to signed originals again. |

Application sizes retain the selected unit and **Under** versus **At most**. For example, fitting both KB conventions from 20 KB to **under** 50 KB means 20,480–49,999 bytes inclusive. An empty intersection is rejected. Check the actual results against your form: compression may miss the target. Recognition may be wrong; PDF workflows use English, Hindi or Gujarati, one language per run.

## File format and privacy

Version 1 presets are UTF-8 JSON, at most 16 KiB. The envelope has exactly `version`, `tool` and `entries`. Each entry has a fixed `kind` and an `options` object. For example, to make landscape A5 copies with a watermark that must be entered each time:

```json
{
  "version": 1,
  "tool": "workflows",
  "entries": [
    { "kind": "sources", "options": { "mode": "convert", "perspective": "auto", "look": "grey", "cleanup": true, "flatten": false } },
    { "kind": "resize", "options": { "paper": "a5", "orientation": "landscape" } },
    { "kind": "watermark", "options": { "scope": "all", "size": 60, "angle": "45", "opacity": "0.3", "color": "gray" } }
  ]
}
```

The kit requires all three parts in order, with pictures limited to 16,384 px per side and 16,777,216 pixels total. The packet takes 1–30 roles. Application size values are whole numbers through 100,000 KB or 102,400,000 bytes. The PDF builder starts with one conversion entry and accepts each step once, in a valid order, with password protection last. Presets allow page numbering from 0 to 999,999,999, watermark sizes from 12 to 200 pt and optional compression targets from 1 to 1,048,576 KB (1,024 bytes per KB).

Only known choices, booleans and bounded numbers pass validation on export, import and application. Unknown fields, other tools and other versions are rejected. [Tool chains](chains.md#recipes-and-privacy) retains its separate version 1 recipe format.

The download contains no document or signature data, filenames, typed or pasted text, approvals, page lists, credentials or results. Keep the downloaded file yourself; there is no library, address-bar payload, account or remote lookup. A saved [offline copy](offline.md) contains app files only. You can choose your JSON file in a fresh offline tab with the tool saved.
