#!/bin/sh
set -eu

library=api/library/
printf 'import service %s library:8080\n' "$library" > /tmp/services.caddy
{
    printf '{"library":"%s","solvers":[' "$library"
    separator=''
    while read -r activation id address base solver; do
        # CLI profiles don't reach the container. Check Docker DNS for those services only.
        case "$activation,${COMPOSE_PROFILES:-}," in
            always,*|*,"$id",*) ;;
            service,*) timeout 1 getent hosts "$id." >/dev/null 2>&1 || continue ;;
            *) continue ;;
        esac
        printf 'import service %s %s\n' "$base" "$address" >> /tmp/services.caddy
        printf '%s%s' "$separator" "$solver"
        separator=,
    done < /etc/caddy/solvers
    printf ']}\n'
} > /tmp/config.json
exec "$@"
