# Start a tool with a file-size limit

1. On Home, choose **Select files** and select a photo. You can also pick the file after opening the tool.
2. In **Find a tool**, type `compress photo to 35 KB`. The same search works in **Tools** (Ctrl/⌘ + K).
3. Review the tool and limit, then choose **Use these settings**. With the keyboard, press ↓ to focus that action and Enter to choose it. Pressing Enter directly in the search box or choosing a regular result opens the tool as usual.
4. Check the editable fields, then choose **Run**. Compare the result's actual size and quality before saving it. A target can be missed.

| Try this search | Tool | Requested limit |
| --- | --- | --- |
| `compress photo to 35 KB` | Target image size | At most 35 KB (35,840 bytes), with no minimum. |
| `आवेदन फोटो २० से ५० केबी` | Application photo | 20–50 KB, including both ends. |
| `signature 10–20 KB` or `સહી ૧૦–૨૦ કેબી` | Signature resizer | 10–20 KB, including both ends. |
| `PDF under 500 KB` | Submission-ready PDF | Less than 500 KB. An exact 512,000 bytes fails; 511,999 bytes is the largest allowed size. |

Search accepts a whole-number maximum from 1 to 100,000 KB. For photos and signatures you can also specify a smaller minimum. A single amount never supplies a minimum; the image tools display **0** for no minimum. `Under`, `less than` and `<` exclude equality. `At most`, `<=` and `≤` include it. Search uses **1 KB = 1,024 bytes**. Check how the receiving site counts bytes and adjust the tool's fields if necessary. The image tools make JPEGs. Submission-ready PDF combines the selected PDFs and photos in order and only tries compression if needed.

English, Hindi and Gujarati search terms and digits work independently of the interface language. Conflicting values, unsupported units, minimum-only constraints and PDF ranges do not produce a settings action. Ordinary search can still find a tool for a typo or a conversion such as `photo to PDF`.

## Editing and starting over

- Searching alone never runs a tool. Choosing the action passes the current compatible **inputs** to the destination in this tab. Application photo and Signature resizer need a single image. Target image size accepts multiple images. The destination's usual checks and previews still apply.
- Choosing another limit for the same open tool from the palette updates its size fields. Other controls, such as photo dimensions, keep their values. Changes invalidate the previous result. **Reset size settings** restores that tool's usual size options without removing files. **Clear** starts a fresh task.
- The reviewed numbers and file handles are passed once in memory. Opening a new tab, reloading, going back or visiting the tool later does not reuse that handoff. Links and recent tools contain only the tool ID. Search text, limit choices and file details do not go into the route or persistent storage.

`src/tools/task-search.test.ts` and `src/ui/task-search.test.ts` cover parsing, compatibility, one-use intake and exact byte ceilings. `e2e/task-search.spec.ts` exercises keyboard and touch navigation, translated search, editable limits, reset and real downloads from synthetic inputs.
