#!/usr/bin/env bash
set -euo pipefail
main=$(gh api "repos/$GITHUB_REPOSITORY/git/ref/heads/main" --jq .object.sha)
if [[ $main != "$GITHUB_SHA" ]]; then
  echo "::error::Publish from the latest commit on main."
  exit 1
fi
run=$(gh run list --workflow check.yml --event push --branch main --commit "$GITHUB_SHA" --limit 1 \
  --json databaseId,conclusion --jq '.[0] | select(.conclusion == "success") | .databaseId')
if [[ -z $run ]]; then
  echo "::error::Wait for Check to pass on this main commit before releasing."
  exit 1
fi
echo "run=$run" >> "$GITHUB_OUTPUT"
