#!/usr/bin/env bash
# Exercise the packaged Linux CLI with the same GridKit installation used by Compose.
set -euo pipefail

site=http://127.0.0.1:8787
image=$(docker compose images -q gridkit)
archive=$PWD/deploy/release/dist/gconnect/gconnect-linux-amd64.tar.gz

# The local relay uses HTTP, so also check the runtime includes certificate roots.
docker compose exec -T gridkit sh -c 'grep -q "^-----BEGIN CERTIFICATE-----" /etc/ssl/certs/ca-certificates.crt'

setsid pnpm relay:local &
relay=$!
trap 'kill -- "-$relay" 2>/dev/null || true' EXIT
# An API-only relay has no homepage. Wait for HTTP, then exercise its actual protocol.
curl --silent --show-error --retry 20 --retry-delay 1 --retry-connrefused --max-time 3 "$site/" -o /dev/null
pnpm verify:relay -site "$site"

# Keep stdin open for the approval prompt. EOF disconnects the host at exit.
coproc HOST {
  docker run --rm -i --network host --entrypoint /bin/sh -v "$archive:/tmp/cli.tar.gz:ro" "$image" \
    -c 'tar -xzf /tmp/cli.tar.gz -C /tmp && exec /tmp/gconnect --site "$1" gridkit' sh "$site"
}
while :; do
  read -r -t 30 solver <&"${HOST[0]}"
  if [[ $solver == "$site/api/connect/"* ]]; then break; fi
done
GRIDKIT_SMOKE_SOLVER="$solver" pnpm smoke:connect &
suite=$!
# Only answer the local CLI's confirmation, regardless of the prompt wording.
while read -r -t 30 line <&"${HOST[0]}"; do
  if [[ $line == *'[y/N]' ]]; then
    echo y >&"${HOST[1]}"
    break
  fi
done
wait "$suite"
