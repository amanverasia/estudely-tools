# Estudely Tools — development guide

[amanverasia/estudely-tools](https://github.com/amanverasia/estudely-tools) is the public repository. Work on `main` or a branch based on it. The app runs at [tools.esdy.cc](https://tools.esdy.cc/).

## Before editing

1. Run `git status --short --branch` and preserve unrelated changes. Work only in this project. Do not edit or import from sibling projects.
2. Read [current status](docs/PROGRESS.md), [design decisions](docs/DECISIONS.md) and the relevant section of the [roadmap](todo.md) and [architecture](docs/ARCHITECTURE.md).
3. Everything in this repository, including commit metadata and CI logs, is public. Use the owner-approved Git identity for this checkout. Keep personal addresses, credentials, local paths, account details, operational records and real documents out of commits and reports. Use only synthetic fixtures.

## Development

Node ≥22.19, npm, vanilla TypeScript, Vite, Vitest, Biome and Playwright. Use `npm ci` for the pinned dependencies. `npm run dev` prepares local assets and starts Vite. No account or environment file is required.

| Command | Purpose |
| --- | --- |
| `npm test` | Unit and DOM tests in `src/` |
| `npm run typecheck` / `npm run lint` | TypeScript and Biome checks |
| `npm run build` | Copy local engines, generate notices, typecheck, build `dist/` and generate the offline list |
| `npm run verify` | Typecheck, lint, tests, build and asset checks |
| `npm run e2e` | Build, generate fixtures and run Playwright on local `wrangler dev` |
| `npm run e2e:stress` | Optional large synthetic files; run after a build |

## Project rules

- **Local processing.** Never put user inputs, names, passwords, metadata, extracted content or outputs in requests, URLs, logs, errors or persistent storage. Request only same-origin app assets with `GET`/`HEAD`. Keep `connect-src 'self'`.
- **Storage.** `theme` is the only localStorage key. No sessionStorage or IndexedDB. Only an explicit offline save may register `public/sw.js` and cache built app files and their inventory. Keep the offline selection and removal flows working.
- **CSP.** No inline scripts or event attributes, `eval`, `new Function`, analytics, third-party requests, CDNs or remote fonts. Keep the documented WebAssembly allowance scoped to the engine requirements.
- **Hosting.** Static assets only, no Worker script or bindings. Stay within the free tier: 20,000 files, 25 MiB per file. Stop and ask before proposing a paid service or binding.
- **UI.** Keep the tested colour tokens, `data-theme` on `<html>` and external `public/theme-init.js`. Provide keyboard operation, labelled controls, visible focus (`outline: 2px solid var(--blue)`), live status and touch targets ≥44 px below 1024 px.
- **Copy.** Say “Select files” and “Your files are not uploaded.” Do not advertise Office conversion, redaction, digital signatures, secure erasure, unlimited sizes or zero network traffic. Compare actual compression results. OCR reads English, Hindi or Gujarati, one language per run; recognition can be wrong.
- **Evidence.** Privacy fixtures use `LEAK_MARKER` (`ESDY-LEAK-7f3a9c`). Report “tested with” rather than a supported maximum. Distinguish emulation and Playwright WebKit from physical devices and Safari. Report peak memory as unmeasured unless directly measured for that build.

## Code and handover

`src/tools/catalog.ts` joins PDF definitions in `src/tools/defs/` to the utility families in `src/utilities/`. Processing lives in `src/lib/`, `src/worker/` and `src/job/`. Pages use `src/views/` and shared `src/ui/` controls. `public/` contains static assets and headers. `scripts/` prepares the build, synthetic fixtures and checks.

Follow [how to add a tool](docs/ARCHITECTURE.md#how-to-add-a-tool). Keep the roadmap, README count, [tool guide](docs/TOOLS.md), [privacy evidence](docs/PRIVACY.md) and `src/views/about.ts` consistent with behaviour. Update [the change log](docs/PROGRESS.md#change-log) with completed work and relevant findings.

## Publishing

- Commit and push only when explicitly requested. Stage explicit paths, never `git add -A`. Review the staged diff. Record `dist-manifest.json` only with a verified release. Push only the requested branch or individual tag; never mirror refs.
- Get separate owner approval for a release tag push, any Cloudflare change (including deploy, version upload, rollback, routes, domains, DNS, secrets and resources), or adding a Worker script or binding. Keep `wrangler dev` local. See [release checks](docs/RELEASE.md).
