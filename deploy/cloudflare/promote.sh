#!/usr/bin/env bash
set -euo pipefail
bundles=$1
site=$2
declare -A versions before
promoted=()
finished=
output=$(mktemp)

wrangler() { pnpm -F relay exec wrangler "$@"; }
config() { echo "../../deploy/cloudflare/$1.json"; }
# The version that takes most of a worker's traffic.
serving() { wrangler deployments status -c "$(config "$1")" --json | jq -er '.versions | max_by(.percentage) | .version_id'; }
# Put back what each promoted worker was serving, the last promoted first.
restore() {
  for (( i = ${#promoted[@]} - 1; i >= 0; i-- )); do
    wrangler versions deploy -c "$(config "${promoted[i]}")" "${before[${promoted[i]}]}@100%" --yes || true
  done
}
trap 'rm -f "$output"; [[ $finished ]] || restore' EXIT

# Stage both versions before switching traffic. Promote the relay first.
for worker in relay web; do
  args=()
  if [[ $worker == relay ]]; then args=("$bundles/connect.js" --no-bundle); fi
  : > "$output"
  WRANGLER_OUTPUT_FILE_PATH="$output" wrangler versions upload "${args[@]}" \
    -c "$(config "$worker")" --message "$GITHUB_REF_NAME ${GITHUB_SHA:0:12}"
  versions[$worker]=$(jq -er 'select(.type == "version-upload") | .version_id' "$output")
done
for worker in relay web; do
  before[$worker]=$(serving "$worker")
  promoted+=("$worker")
  wrangler versions deploy -c "$(config "$worker")" "${versions[$worker]}@100%" --yes
  args=()
  if [[ $worker == web ]]; then args=("$bundles/release.json" "$site"); fi
  deadline=$((SECONDS + 120))
  until env -u CLOUDFLARE_API_TOKEN timeout 60s pnpm "verify:$worker" "${args[@]}"; do
    if (( SECONDS >= deadline )); then exit 1; fi
    sleep 5
  done
done
finished=1
