# Match an application’s file size rules

A 50,600-byte JPEG fits **at most 50 KB** if the form counts 1,024 bytes per KB. It is 600 bytes too large if the form counts 1,000. Check the form’s definition before changing the picture.

## Choose the unit and boundary

Open **Edit rules** for a role in **Application packet** (`#/packet`), or find the photo, signature or certificate section in **Exam application kit** (`#/exam-pack`). Each role has its own **File size unit** and **Maximum means** controls. **Effective limits** shows the whole bytes that will pass.

| File size unit | Example inputs | At most (inclusive) | Under (exclusive) |
| --- | --- | --- | --- |
| KB (1,024 bytes), the default | 20–50 | 20,480–51,200 bytes | 20,480–51,199 bytes |
| KB (1,000 bytes) | 20–50 | 20,000–50,000 bytes | 20,000–49,999 bytes |
| Fit both KB limits | 20–50 | 20,480–50,000 bytes | 20,480–49,999 bytes |
| Exact bytes | 20,480–50,000 | 20,480–50,000 bytes | 20,480–49,999 bytes |

- **At most** is the default. **Under** excludes the stated maximum. The minimum is always inclusive. Enter whole numbers in the selected unit. Changing the unit reinterprets the numbers in the boxes.
- **Fit both** uses the larger minimum and the smaller maximum. For 49–50 KB, the minimum would be 50,176 bytes and the maximum 50,000 bytes. No file can meet both. Confirm the unit or correct the limits before running.
- **Exact bytes** avoids KB interpretation. Set the same minimum and inclusive maximum for one exact size. The limit fields accept whole numbers through 100,000 KB or 102,400,000 bytes. These are input limits, not a guarantee that a device can process a file.
- In the packet, leave a bound blank to skip that check. In the kit use `0` for no minimum. **Application photo** (`#/form-photo`), **Signature resizer** (`#/signature`) and **Photo requirements** (`#/check-photo`) use the same rules. A maximum-only search setting starts at zero; **Reset size settings** restores the example limits and unit without changing the dimensions.

## Review pasted requirements

In the exam kit, paste labelled sections and choose **Preview requirements**. For example:

> Photograph: JPEG 200 × 230 px, 20–50 KB (fit both). Signature: JPEG 140 × 60 px, 0 to under 20,001 bytes. Certificates: PDF maximum 500 KB (1 KB = 1,000 bytes).

The suggested effective maxima are 50,000, 20,000 and 500,000 bytes respectively. Check them against the original instructions. English phrases such as “at most”, “up to” and “maximum” are inclusive; “under”, “below”, “less than” and `<` are strict. KiB and MiB use 1,024. A plain KB or MB initially uses the same convention; a decimal definition uses 1,000. Check converted values, especially if the original gives MB. Unmarked numbers, conflicting instructions and unsupported conversions need manual review.

Proposals are editable. A blank amount keeps the current setting. When switching between bytes and KB, an omitted amount must convert exactly or you’ll be asked to enter it. Uncheck a role to keep its current settings. **Apply reviewed requirements** checks the selected proposals together. **Discard requirements** clears the draft. Editing the pasted text or a kit section requires a fresh preview.

## Check the download and retry

1. Choose **Run**. Read the expected and actual bytes in the checklist. A single byte outside the range fails even if a rounded KB label looks right. Check the format, oriented pixels or PDF page count and dimensions separately.
2. In a packet, use **Make JPEG and recheck** or **Make PDF and recheck** on the failed role. Content changes start from the original. A label-only fix preserves the bytes of the file being reviewed. **Use original instead** discards that role’s corrected copy. The ZIP contains corrected copies and `packet-checklist.txt`; keep the other originals.
3. In the kit, choose **Fix photo**, **Fix signature** or **Fix certificates**. Adjust that part or select a replacement, then **Recheck kit**. Other prepared files are reused and checked again. Compare the files inside the ZIP with the checklist, not the size of the ZIP itself.

JPEG tries several quality settings at the chosen pixel dimensions. PNG and WebP use fixed settings. PDF compression may reduce image quality. A result may still be too large or too small. The tools never pad a file to reach a minimum. Review content and legibility before submitting; passing these checks does not guarantee acceptance.

Files, instructions, settings and measurements stay in the tab. No portal is contacted. **Cancel** or Escape interrupts processing; **Clear** or leaving the tool releases the task. Peak memory is unmeasured.
