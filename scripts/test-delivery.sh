#!/usr/bin/env bash
# Exercise the release handoffs with synthetic metadata. No credentials,
# production requests, deployment commands or writes to GitHub.
set -euo pipefail
root=$PWD
scratch=$(mktemp -d)
trap 'rm -rf "$scratch"' EXIT
cd "$scratch"
export RUNNER_TEMP="$scratch" GITHUB_REPOSITORY=example/tools GITHUB_SHA=abc SOURCE_RUN=123
unset GH_TOKEN GITHUB_TOKEN

reject() {
  if "$@" >/dev/null 2>&1; then echo "Unexpected success: $*" >&2; exit 1; fi
}

gh() {
  case "$1" in
    api) echo "$metadata" ;;
    run) echo "$*" > "$RUNNER_TEMP/download" ;;
    *) exit 1 ;;
  esac
}
curl() { printf 'new site'; }
export -f gh curl

ci='{"path":".github/workflows/ci.yml","head_repository":{"full_name":"example/tools"},
     "head_sha":"abc","head_branch":"main","status":"completed","conclusion":"success","event":"push"}'
export metadata="$ci"
source_gate="$root/scripts/release-source.sh"
bash "$source_gate" ci
grep -q -- '--name site-abc ' download
rm download
reject bash "$source_gate" deploy
for change in '.event="pull_request"' '.head_repository.full_name="fork/tools"' '.head_sha="old"' \
  '.head_branch="feature"' '.status="in_progress"' '.conclusion="failure"' '.path=".github/workflows/other.yml"'; do
  metadata=$(jq "$change" <<<"$ci")
  reject bash "$source_gate" ci
done
test ! -e download
metadata=$(jq '.path=".github/workflows/deploy.yml" | .event="workflow_dispatch"' <<<"$ci")
reject bash "$source_gate" ci
bash "$source_gate" deploy
grep -q -- '--name live-abc ' download

digest=$(printf 'new site' | sha256sum | cut -d' ' -f1)
jq -n --arg digest "$digest" '{files:[{path:"sw.js",sha256:$digest}]}' > dist-manifest.json
bash "$root/scripts/check-live.sh"
echo '{"files":[{"path":"sw.js","sha256":"old"}]}' > dist-manifest.json
reject bash "$root/scripts/check-live.sh"
echo '{"files":[]}' > dist-manifest.json
reject bash "$root/scripts/check-live.sh"
