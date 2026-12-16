#!/bin/sh
set -eu

# Compose starts enabled dependencies before web. CLI profiles aren't passed to containers.
: > /tmp/solvers.caddy
{
    printf '{"library":"api/library/","solvers":['
    separator=''
    while read -r activation id address solver; do
        case "$activation" in
            service) getent hosts "$id." >/dev/null || continue ;;
            host) case ",${COMPOSE_PROFILES:-}," in *,"$id",*) ;; *) continue ;; esac ;;
        esac
        printf 'import solver %s %s\n' "$id" "$address" >> /tmp/solvers.caddy
        printf '%s%s' "$separator" "$solver"
        separator=,
    done < /etc/caddy/solvers
    printf ']}\n'
} > /tmp/config.json
exec "$@"
