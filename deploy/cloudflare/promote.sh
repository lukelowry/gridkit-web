#!/usr/bin/env bash
set -euo pipefail
bundles=$1
site=$2
declare -A versions
output=$(mktemp)
trap 'rm -f "$output"' EXIT

# Stage both versions before switching traffic. Promote the relay first.
for worker in relay web; do
  args=()
  if [[ $worker == relay ]]; then args=("$bundles/connect.js" --no-bundle); fi
  : > "$output"
  WRANGLER_OUTPUT_FILE_PATH="$output" pnpm -F relay exec wrangler versions upload "${args[@]}" \
    -c "../../deploy/cloudflare/$worker.json" --message "$GITHUB_REF_NAME ${GITHUB_SHA:0:12}"
  versions[$worker]=$(jq -er 'select(.type == "version-upload") | .version_id' "$output")
done
for worker in relay web; do
  pnpm -F relay exec wrangler versions deploy -c "../../deploy/cloudflare/$worker.json" "${versions[$worker]}@100%" --yes
  args=()
  if [[ $worker == web ]]; then args=("$bundles/release.json" "$site"); fi
  deadline=$((SECONDS + 120))
  until env -u CLOUDFLARE_API_TOKEN timeout 60s pnpm "verify:$worker" "${args[@]}"; do
    if (( SECONDS >= deadline )); then exit 1; fi
    sleep 5
  done
done
