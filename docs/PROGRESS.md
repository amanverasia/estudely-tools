# Estudely Tools — project status

The [live app](https://tools.esdy.cc/) has **128 tools**, including 45 PDF tools. See the [roadmap](../todo.md) for the complete list and backlog.

## Verification

**Local audit build (2026-12-16).** On Linux, `npm run verify` passed typechecking, lint, all 1,486 tests in 131 files, the build and the offline inventory and asset checks (407 files, 25.6 MiB total). The [full Playwright run](TOOLS.md#browser-results) passed 1,684 checks with two expected skips and no failures or flaky tests. All 33 [stress checks](features/batchMemory.md#stress-run-2026-12-16) passed with both fixture directories initially absent.

**Published version 5.** The 128-tool release passed 1,371 unit tests, 1,609 local Playwright checks with two expected skips, 33 stress checks and 192 live Chromium checks. See [browser results](TOOLS.md#browser-results). Peak memory was unmeasured for that release.

## Open checks

Use the [device checklist](DEVICE-TEST.md) to test native Safari, iPhone and iPad downloads, Android file handling, camera and sharing behaviour. Actual-size printing also needs a physical check.

## Change log

- 2026-12-16 — Protected `main` with required PRs and `verify` and `e2e` checks. Added a PR template, one shared build for browser jobs and [separate deployment and publishing steps](RELEASE.md) with live verification.
- 2026-12-16 — [Audit fixes in `fc1c47f`](https://github.com/amanverasia/estudely-tools/commit/fc1c47f26249df653f004f8730a01cde083511dc) cover reports #1–#50:
  - **Drafts and file lists.** Back, Forward and file replacement now protect unsaved edits, including Home and both Compare text inputs. A failed PDF replacement retains the previous download. Retry can start a fresh worker. Reordering moves the selected row or page and keeps keyboard focus; dropping new files on a row adds them. See [navigation](../e2e/navigation.spec.ts), [file and page moves](../e2e/tools.spec.ts) and the [password handoff regression](../e2e/workflows.spec.ts).
  - **PDF fidelity.** Blank detection keeps uncertain pages. Layout tools decode supported predictors, reuse images and rotate long-edge booklet backs as a whole. Edits stay on the intended page; copies omit attachments and prune images only when safe. Filling preserves choice export values and untouched fields. Flattening omits hidden widgets. See [layout tests](../src/lib/print-tools.test.ts), [shared resources](../src/lib/pdf-page-resources.test.ts), [forms](../src/lib/document-tools.test.ts) and [fidelity limits](TOOLS.md#documents-and-fidelity).
  - **Offline copies.** [Updates](features/offline.md) reject incomplete assets, apply changed headers and keep the active copy until replacement succeeds. Cleanup can be retried without downloading the selection again. Denied storage no longer blocks online tools. Removed two unused PDF.js scripting assets (475,337 bytes). See the [worker tests](../src/offline-worker.test.ts) and [inventory checks](../src/manifest.test.ts).
  - **Data and file handling.** CSV conversion and sorting preserve numeric precision. Charts prefer values after the label column; statistics flag unsafe results. Editors reject duplicate JSON keys and invalid UTF-8. Untouched metadata keeps its line breaks. Fixed Unicode page ranges, long download names and audio-only WebM detection. See [data tests](../src/utilities/data.test.ts), [editor checks](../e2e/workbenches.spec.ts) and the [standalone stress run](features/batchMemory.md#stress-run-2026-12-16), which now generates both fixture sets.
  - **Images and batches.** Screenshot blur stays responsive and respects transparent edges. Text scales consistently between preview and export. Print placement and signature contrast are preserved. Image batches and certificate selections are counted before full reads. JPEG processing reuses original bytes or an in-progress size search. PDF to text closes its preview before export. See [screenshot tests](../e2e/screenshot-editor.spec.ts), [signature checks](../e2e/signature.spec.ts) and [batch measurements](features/batchMemory.md).
- 2026-12-16 — Updated the [development guide](../AGENTS.md) with public repository conventions, local file handling and verification steps by change type.
- 2026-12-16 — Started public development in [estudely-tools](https://github.com/amanverasia/estudely-tools). A clean install passed `npm run verify` including 1,371 tests. All 410 built files matched the deployed release manifest by SHA-256.
- 2026-12-16 — Added editable size requests, Home previews, exact application limits, lower-memory batches, reusable settings, bulk personalisation and scan quality checks.
