# Estudely Tools — project status

The [live app](https://tools.esdy.cc/) has **128 tools**, including 45 PDF tools. See the [roadmap](../todo.md) for the complete list and backlog.

## Verification

The 128-tool release passed 1,371 unit tests, 1,609 local Playwright checks with two expected skips, 33 stress checks and 192 live Chromium checks. See [browser results](TOOLS.md#browser-results) and [batch measurements](features/batchMemory.md). Peak memory is unmeasured for this build.

## Open checks

Use the [device checklist](DEVICE-TEST.md) to test native Safari, iPhone and iPad downloads, Android file handling, camera and sharing behaviour. Actual-size printing also needs a physical check.

## Change log

- 2026-12-16 — Updated the [development guide](../AGENTS.md) with public repository conventions, local file handling and verification steps by change type.
- 2026-12-16 — Started public development in [estudely-tools](https://github.com/amanverasia/estudely-tools). A clean install passed `npm run verify` including 1,371 tests. All 410 built files matched the deployed release manifest by SHA-256.
- 2026-12-16 — Added editable size requests, Home previews, exact application limits, lower-memory batches, reusable settings, bulk personalisation and scan quality checks.
