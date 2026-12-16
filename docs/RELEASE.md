# Pull requests and releases

**Issue → branch → PR → green CI → merge → green main → approved deployment → live checks → approved tag and release.** Closing an issue means the change reached `main`. The [Releases page](https://github.com/amanverasia/estudely-tools/releases) records published versions.

## Get a change into main

1. Branch from the latest `origin/main`. Open a PR targeting `main` using the [template](../.github/pull_request_template.md). For every issue this completes, add a separate `Fixes #123` line to the description. Use `Refs #123` for work that should stay open. Check the linked issues before merging.
2. Keep the branch up to date. Resolve review conversations and require green `verify` and `e2e` checks. The author can merge their own PR. Use **Create a merge commit** so CI can match both parents. Avoid CI-skip directives: a required check that never runs can block the PR.
3. Check the `main` run after merge. A successful run with browser coverage prints the **CI run ID** in its summary. Use this ID for deployment. An issue closing does not deploy the site.

GitHub [links up to ten issues per PR](https://docs.github.com/en/issues/tracking-your-work-with-issues/using-issues/linking-a-pull-request-to-an-issue). Prefer smaller PRs. For a larger batch, list all reports in the description and put the remaining closing keywords in the corresponding commits. These close when the commits reach `main` but do not appear as linked PRs. Check the issues after merge.

The active [GitHub ruleset](https://github.com/amanverasia/estudely-tools/rules/29672427) blocks direct pushes, force pushes and deletion of `main`, with no bypass actors. The [ruleset definition](../.github/main.ruleset.json) records the settings for review or restoration. The checks are bound to the GitHub Actions app. Editing the JSON alone does not change GitHub.

## Local verification

Verify the topic branch before review. For a release, use a clean checkout of the merged commit and synthetic files for all checks.

```sh
npm ci
npx playwright install
npm run verify
npm run e2e
```

On Linux, use `npx playwright install --with-deps` if browser libraries are missing. Always run the full suite after engine or dependency changes. Record browser versions, test counts and limitations in [project status](PROGRESS.md). Use the [device checklist](DEVICE-TEST.md) for physical devices. Check merged, rotated and password-protected PDFs in a separate viewer.

`npm run verify` writes `dist-manifest.json` with hashes of the built files. Review the change and record it only for a release. The build must stay within 20,000 files and 25 MiB per file. Check that `wrangler.jsonc` still serves only `dist/`, with no Worker script, bindings or paid resources. Use local `wrangler dev` for testing.

## Reading CI results

[CI](../.github/workflows/ci.yml) runs on pull requests and pushes to `main`. `verify` builds once, checks the assets and saves `site-<commit>` containing `dist/` and its manifest. Five parallel browser jobs verify the downloaded files against the original manifest digest and test that build in Chromium, Firefox, WebKit and mobile emulation. `e2e` aggregates their results. PR builds last one day and main builds seven days. A build from a failed run cannot be promoted.

The [planner](../scripts/ci-browsers.sh) can reuse successful same-repository PR browser checks only when both the Git tree and the SHA-256 of the built manifest match. Missing evidence means a fresh browser run. Documentation-only changes run verification without a browser build artifact. For an expired artifact or a docs-only tip, run **Actions → CI → Run workflow** on `main` for fresh coverage.

## Deploy a verified build

**One-time setup:** before the first deployment, the owner must configure a GitHub `production` environment restricted to `main`. Set `CLOUDFLARE_API_TOKEN` and `CLOUDFLARE_ACCOUNT_ID` as environment secrets only. Use a scoped deployment token. Keep credentials, deployment IDs and rollback records out of source, public logs and artifacts. PRs and CI need no Cloudflare credentials.

1. Confirm the previous version is available for rollback and review any hosting changes separately. With explicit owner approval, choose **Actions → Deploy → Run workflow** on `main`, supplying the successful **CI run ID**. Only the repository owner can start the production jobs.
2. [Deploy](../.github/workflows/deploy.yml) checks the [source run](../scripts/release-source.sh), recomputes the manifest and requires an exact match before sending the verified static files to Cloudflare. It checks that `main` still points to that commit. Cloudflare credentials are passed only to the Wrangler step.
3. The job [compares the live service worker](../scripts/check-live.sh) with the build and runs Chromium against the live site for headers, privacy, tool handoffs and offline saves. On success it saves `live-<commit>` with the verified manifest for 30 days and reports the **Deploy run ID**.

If post-deploy checks fail, the new site may already be live. Inspect the failure and stop publication. Rollback is a separate owner-approved Cloudflare action. Check the restored site before retrying. A failed smoke test is not a reason to redeploy blindly.

## Publish a version

After separate approval of a specific tag, choose **Actions → Publish release → Run workflow** on `main`. Supply the successful **Deploy run ID** and a fresh `vMAJOR.MINOR.PATCH` tag. [Publish release](../.github/workflows/publish.yml) checks the deployment, the live fingerprint and the current `main` commit again. It creates one new tag at that commit and a GitHub Release with generated notes and `dist-manifest.json`. It never moves existing tags. If publication fails after tag creation, verify the tag target before completing the release manually.

Both workflows take the numeric ID from the preceding run’s summary or `/actions/runs/<id>` URL. They share a production lock. A newer `main` commit needs its own verified build and deployment. A release record committed to the repository goes through a separate documentation PR; the attached manifest is the record for the tagged build.

## Offline updates

`npm run build` embeds the app-file inventory in `dist/sw.js`. A bare `vite build` is insufficient. The manifest check validates the inventory against the built assets, including collection and engine assignments, OCR probes, sizes and the header-policy fingerprint. Changing `_headers` requires a new offline copy even when the asset bodies are identical. Keep `robots.txt` outside the list because the hosting provider can change its bytes.

Test both an upgrade and a fresh save. Try a full copy, selected collections and the separately chosen model. Close all app tabs before checking the new version offline. An unsuccessful save must preserve the previous complete copy. See [offline behaviour](features/offline.md).

### Offline copy kill switch

For an emergency offline reset, a temporary replacement for `public/sw.js` must carry the `__PDF_ESDY_KILL_SWITCH__` marker and omit the normal `__PRECACHE__` placeholder. The build preserves that replacement verbatim. It must activate promptly, delete only `pdf-esdy-offline-` caches, unregister itself and reload clients from the network. Test locally with a previously saved copy before seeking approval. Allow time for infrequent visitors to reconnect before restoring the normal worker in a subsequent verified release.
