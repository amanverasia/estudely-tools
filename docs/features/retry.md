# Retry failed items

Select two or more PDFs in **Rotate pages**, **Make searchable**, **Add watermark**, **Page numbers**, **Compress PDF**, **PDF to text**, **Add password** or **Remove password**. Choose **Run**. If any files fail, the message identifies them by their position in the selection.

- **Retry failed items** processes just the failures, even if every file failed. For example, to unlock PDFs with different passwords, enter the next password and choose **Retry failed items**. Password fields clear after a batch attempt or cancellation. Re-enter any passwords you supplied, including an optional owner password. The retry state keeps no passwords or password comparisons.
- Successful downloads stay in input order, with each PDF’s parts together. Applied names and checkmarks carry over. Newly recovered files start checked. Choose **Download all (.zip)** or **Download selected (.zip)** again for a fresh archive. A retry cancels any pending ZIP and never starts a download.
- **Cancel** discards the current attempt. Cancelling a retry restores the preceding results. **Stop and keep what’s done** finishes the current file (current page for OCR). Unstarted files are skipped. A partial OCR result counts as completed. Use **Run** to include skipped files or start over.
- Changing settings ends the retry option. Existing results remain available until a new run or selection. Adding or removing files, **Clear**, **Clear all** and leaving the tool end the retry session. Files rejected during selection were never part of the batch.

The runner uses the original in-tab input IDs, so duplicate names stay distinct. It revalidates page ranges for each retry and applies requested document-information removal before accepting each result. Nothing is saved for retry after leaving the tool or reloading.
