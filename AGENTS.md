# Estudely Tools — development guide

[amanverasia/estudely-tools](https://github.com/amanverasia/estudely-tools) is the public `origin` for development, issues and pull requests. `main` tracks `origin/main` and requires a pull request. Start work on a topic branch from the current public `origin/main`. The app runs at [tools.esdy.cc](https://tools.esdy.cc/).

## Before editing

1. Run `git status --short --branch` and preserve unrelated changes. Work only in this project. Do not edit or import from sibling projects.
2. Read [current status](docs/PROGRESS.md), [design decisions](docs/DECISIONS.md) and the relevant section of the [roadmap](todo.md) and [architecture](docs/ARCHITECTURE.md).
3. Treat commits, issues, pull requests, CI logs and artifacts as public. Keep personal addresses, credentials, machine-specific paths, account details, operational records and real documents out of them. Use only synthetic fixtures.
4. Keep local notes in `docs/private/` and scratch files in `local/`. Check new exclusions with `git check-ignore -v -- <path>`. Never put private files under `public/`: Vite copies that directory into the site even when Git ignores a file.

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

### Which checks to run

- **Documentation only:** run `git diff --check` and check changed links. If the tool directory, counts or roadmap changed, run `npm test -- src/docs.test.ts`.
- **Code changes:** run the affected tests while iterating, then `npm run verify`. For browser behaviour, run the relevant Playwright specs, for example `npm run e2e -- e2e/home.spec.ts --project=chromium`. Install browsers once with `npx playwright install`. Leave `PDF_BASE_URL` unset for local runs.
- **New tools, engine or dependency updates, and releases:** run `npm run verify` and the full `npm run e2e` suite. For changes to file handling, storage or offline use, check the corresponding cases in the [privacy evidence map](docs/PRIVACY.md).
- **CI:** prefer local checks while iterating. [CI](.github/workflows/ci.yml) runs on pull requests and pushes to `main`. Check existing results before requesting another run; manual dispatch forces the full browser suite.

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

- Commit and push only when explicitly requested. “Commit and push” means the topic branch and a PR into `main`, unless the owner asks for a branch only. Never push directly to `main` or bypass the ruleset. Before committing, verify the checkout uses the owner-approved GitHub no-reply identity. Keep account emails out of tracked instructions.
- Stage explicit paths, never `git add -A`. Review `git diff --cached` and run `git diff --cached --check`. Record `dist-manifest.json` only with a verified release.
- Before pushing, check `git remote get-url --push origin` points to `amanverasia/estudely-tools`. Push only the requested branch or individual tag. Keep archival refs and private history local; never use `--mirror`, `--all` or `--tags`. After pushing, verify the upstream and working tree with `git status --short --branch`.
- Use the [PR template](.github/pull_request_template.md). Put a separate `Fixes #123` line in the PR body for each completed issue (up to ten). For larger batches see [issue linking](docs/RELEASE.md#get-a-change-into-main). Partial work uses `Refs #123`. Check the links before handoff. Merge only when requested, with a merge commit after `verify` and `e2e` pass and review conversations are resolved.
- Check the merged `main` run before release. Deployment and publishing a version are separate owner decisions. Get explicit approval for each release tag, any Cloudflare change (including deploy, version upload, rollback, routes, domains, DNS, secrets and resources), or adding a Worker script or binding. Keep `wrangler dev` local. Follow the [release workflow](docs/RELEASE.md).
