#!/usr/bin/env bash
# Each handoff accepts a specific successful run of its predecessor, never
# the latest artifact by name or a pull request with a matching branch name.
set -euo pipefail

case "$1" in
  ci)     artifact=site ;;
  deploy) artifact=live ;;
  *) exit 1 ;;
esac
[[ "$SOURCE_RUN" =~ ^[1-9][0-9]*$ ]] || { echo 'Enter a numeric Actions run ID.' >&2; exit 1; }

gh api "repos/$GITHUB_REPOSITORY/actions/runs/$SOURCE_RUN" |
  jq -e --arg repo "$GITHUB_REPOSITORY" --arg sha "$GITHUB_SHA" --arg workflow "$1" '
    .path == (".github/workflows/" + $workflow + ".yml") and
    .head_repository.full_name == $repo and .head_branch == "main" and .head_sha == $sha and
    (.event == "workflow_dispatch" or ($workflow == "ci" and .event == "push")) and
    .status == "completed" and .conclusion == "success"
  ' >/dev/null || { echo "Expected a successful $1 run for this main commit." >&2; exit 1; }

gh run download "$SOURCE_RUN" --repo "$GITHUB_REPOSITORY" \
  --name "$artifact-$GITHUB_SHA" --dir "$RUNNER_TEMP/candidate"
