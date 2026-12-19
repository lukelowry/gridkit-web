#!/usr/bin/env bash
set -euo pipefail
git fetch --no-tags origin main
test "$(git rev-parse FETCH_HEAD)" = "$GITHUB_SHA"
run=$(gh run list --workflow check.yml --event push --branch main --commit "$GITHUB_SHA" --limit 1 \
  --json databaseId,conclusion --jq '.[0] | select(.conclusion == "success") | .databaseId')
if [[ -z $run ]]; then
  echo "::error::Wait for Check to pass on this main commit before releasing."
  exit 1
fi
echo "run=$run" >> "$GITHUB_OUTPUT"
