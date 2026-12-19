#!/usr/bin/env bash
set -euo pipefail
run=$(gh run list --workflow check.yml --event push --branch main --commit "$GITHUB_SHA" --limit 1 \
  --status success --json databaseId --jq '.[].databaseId')
if [[ -z $run ]]; then
  echo "::error::Wait for Check to pass on this main commit before releasing."
  exit 1
fi
echo "run=$run" >> "$GITHUB_OUTPUT"
