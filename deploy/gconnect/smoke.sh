#!/usr/bin/env bash
# Exercise the packaged Linux CLI with the same GridKit installation used by Compose.
set -euo pipefail

site=http://127.0.0.1:8787
image=$(docker compose images -q gridkit)
archive=$PWD/deploy/gconnect/dist/gconnect-linux-amd64.tar.gz

setsid pnpm connect:local &
relay=$!
trap 'kill -- "-$relay" 2>/dev/null || true' EXIT
curl --silent --show-error --fail --retry 20 --retry-delay 1 --retry-connrefused --max-time 3 "$site/" -o /dev/null
pnpm verify:connect -site "$site"

# Keep stdin open for the approval prompt. EOF disconnects the host at exit.
coproc HOST {
  docker run --rm -i --network host --entrypoint /bin/sh -v "$archive:/tmp/cli.tar.gz:ro" "$image" \
    -c 'tar -xzf /tmp/cli.tar.gz -C /tmp && exec /tmp/gconnect --site "$1" gridkit /opt/gridkit' sh "$site"
}
while read -r -t 30 action link <&"${HOST[0]}"; do
  if [[ $action == Open ]]; then break; fi
done
[[ $action == Open && $link == "$site/#solver=/api/connect/"* ]]
GRIDKIT_SMOKE_ORIGIN="$link" pnpm smoke:connect &
suite=$!
while read -r -t 30 line <&"${HOST[0]}"; do
  if [[ $line == *"Type yes to approve"* ]]; then
    echo yes >&"${HOST[1]}"
    break
  fi
done
wait "$suite"
