#!/usr/bin/env bash
set -euo pipefail
bundles=$1
shift
declare -A versions

# Prepare every version before moving traffic.
for worker in "$@"; do
  args=()
  if [[ $worker != web ]]; then
    args=("$bundles/$worker.js" --no-bundle)
  fi
  output=$(mktemp)
  WRANGLER_OUTPUT_FILE_PATH="$output" pnpm -F deploy exec wrangler versions upload "${args[@]}" \
    -c "cloudflare/$worker/wrangler.json" --message "$GITHUB_REF_NAME ${GITHUB_SHA:0:12}"
  versions[$worker]=$(jq -er 'select(.type == "version-upload") | .version_id' "$output")
done
for worker in "$@"; do
  config="cloudflare/$worker/wrangler.json"
  pnpm -F deploy exec wrangler versions deploy -c "$config" "${versions[$worker]}@100%" --yes
  deadline=$((SECONDS + 120))
  until env -u CLOUDFLARE_API_TOKEN timeout 60s pnpm "verify:$worker"; do
    if (( SECONDS >= deadline )); then
      if [[ $worker == library ]]; then
        pnpm -F deploy exec wrangler rollback -c "$config" --yes --message "Library verification failed"
      fi
      exit 1
    fi
    sleep 5
  done
done
