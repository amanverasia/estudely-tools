#!/usr/bin/env bash
# sw.js embeds a fingerprint of the site assets and response policy. Check
# the served bytes, since an older deployment could also pass a smoke test.
set -euo pipefail
expected=$(jq -er '.files[] | select(.path == "sw.js") | .sha256' dist-manifest.json)
actual=$(curl --fail --silent --show-error --max-time 30 --compressed \
  -H 'Cache-Control: no-cache' https://tools.esdy.cc/sw.js | sha256sum | cut -d' ' -f1)
[[ "$actual" == "$expected" ]] || { echo 'The live worker does not match the release manifest.' >&2; exit 1; }
