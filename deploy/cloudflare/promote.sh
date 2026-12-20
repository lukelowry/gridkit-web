#!/usr/bin/env bash
set -euo pipefail
bundles=$1
site=$2
config=deploy/cloudflare/web.json
output=$(mktemp)
trap 'rm -f "$output"' EXIT

WRANGLER_OUTPUT_FILE_PATH="$output" pnpm exec wrangler versions upload -c "$config" --message "$GITHUB_REF_NAME ${GITHUB_SHA:0:12}"
version=$(jq -er 'select(.type == "version-upload") | .version_id' "$output")
previous=$(pnpm exec wrangler deployments status -c "$config" --json | jq -er '.versions | max_by(.percentage) | .version_id')
trap 'rm -f "$output"; pnpm exec wrangler versions deploy -c "$config" "$previous@100%" --yes' EXIT
pnpm exec wrangler versions deploy -c "$config" "$version@100%" --yes

deadline=$((SECONDS + 120))
until env -u CLOUDFLARE_API_TOKEN timeout 60s pnpm verify:web "$bundles/release.json" "$site"; do
  if (( SECONDS >= deadline )); then exit 1; fi
  sleep 5
done
trap 'rm -f "$output"' EXIT
