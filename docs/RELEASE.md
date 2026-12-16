# Release checks

## Local verification

Start from a clean `main` checkout. Use synthetic files for all checks.

```sh
npm ci
npx playwright install
npm run verify
npm run e2e
```

On Linux, use `npx playwright install --with-deps` if browser libraries are missing. Always run the full suite after engine or dependency changes. Record browser versions, test counts and limitations in [project status](PROGRESS.md). Use the [device checklist](DEVICE-TEST.md) for physical devices. Check merged, rotated and password-protected PDFs in a separate viewer.

`npm run verify` writes `dist-manifest.json` with hashes of the built files. Review the change and record it only for a release. The build must stay within 20,000 files and 25 MiB per file. Check that `wrangler.jsonc` still serves only `dist/`, with no Worker script, bindings or paid resources. Use local `wrangler dev` for testing.

## Reading CI results

[CI](../.github/workflows/ci.yml) runs verification on pull requests and pushes to `main`. Browser coverage includes Chromium, Firefox, WebKit and mobile emulation. The [planner](../scripts/ci-browsers.sh) skips browser jobs for documentation-only changes and can reuse a successful same-repository pull request run when the entire merged tree matches. Manual dispatch requests fresh checks. CI does not deploy.

## Release validation

Deployment, rollback, changes to hosting and publishing a release tag each require explicit owner approval. Keep account information, deployment IDs and rollback records outside the repository. Confirm the previous version is available before deploying. Check the live site’s headers, privacy, main workflows and offline saves before tagging the deployed commit.

## Offline updates

`npm run build` embeds the app-file inventory in `dist/sw.js`. A bare `vite build` is insufficient. The manifest check validates the inventory against the built assets, including collection and engine assignments, OCR probes, sizes and the header-policy fingerprint. Changing `_headers` requires a new offline copy even when the asset bodies are identical. Keep `robots.txt` outside the list because the hosting provider can change its bytes.

Test both an upgrade and a fresh save. Try a full copy, selected collections and the separately chosen model. Close all app tabs before checking the new version offline. An unsuccessful save must preserve the previous complete copy. See [offline behaviour](features/offline.md).

### Offline copy kill switch

For an emergency offline reset, a temporary replacement for `public/sw.js` must carry the `__PDF_ESDY_KILL_SWITCH__` marker and omit the normal `__PRECACHE__` placeholder. The build preserves that replacement verbatim. It must activate promptly, delete only `pdf-esdy-offline-` caches, unregister itself and reload clients from the network. Test locally with a previously saved copy before seeking approval. Allow time for infrequent visitors to reconnect before restoring the normal worker in a subsequent verified release.
