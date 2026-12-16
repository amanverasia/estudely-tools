#!/usr/bin/env bash
# Run after verify generates the manifest. Only a positive match
# can reuse a PR run; missing history or unavailable Actions metadata is a miss.
set -euo pipefail

tree=$(git rev-parse 'HEAD^{tree}')
manifest=$(sha256sum dist-manifest.json | cut -d' ' -f1)
echo "tree=$tree" >> "$GITHUB_OUTPUT"
echo "manifest=$manifest" >> "$GITHUB_OUTPUT"

tested_merge() {
  local head run
  [[ "$GITHUB_EVENT_NAME" == push ]] || return 1
  [[ "$(git rev-parse -q --verify HEAD^1)" == "$BASE_SHA" ]] || return 1
  head=$(git rev-parse -q --verify HEAD^2) || return 1

  # A PR tests GitHub's temporary merge, not necessarily the branch tip.
  # Match both the checkout (tests, lockfile and workflow) and the built site.
  run=$(gh api "repos/$GITHUB_REPOSITORY/actions/workflows/ci.yml/runs?event=pull_request&head_sha=$head&per_page=1" |
    jq -er --arg repo "$GITHUB_REPOSITORY" '.workflow_runs[0] |
      select(.head_repository.full_name == $repo and .conclusion == "success") | .id') || return 1
  gh api "repos/$GITHUB_REPOSITORY/actions/runs/$run/jobs" |
    jq -e --arg step "Playwright on $tree / $manifest" 'any(.jobs[];
      .name == "e2e" and .conclusion == "success" and
      any(.steps[]; .name == $step and .conclusion == "success"))' > /dev/null || return 1
  echo "Reusing browser checks: $GITHUB_SERVER_URL/$GITHUB_REPOSITORY/actions/runs/$run" >> "$GITHUB_STEP_SUMMARY"
}

if [[ "$GITHUB_EVENT_NAME" == workflow_dispatch ]]; then
  plan=run
elif [[ -n "$BASE_SHA" ]] && git diff --quiet --no-renames "$BASE_SHA" HEAD -- . \
    ':(top,exclude)docs/**' ':(top,exclude,glob)*.md' ':(top,exclude)dist-manifest.json'; then
  plan=docs
elif tested_merge; then
  plan=reuse
else
  plan=run
fi

echo "Browser checks: $plan"
echo "browsers=$plan" >> "$GITHUB_OUTPUT"
