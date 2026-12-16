#!/bin/sh
set -eu

# Each argument names a Compose service or supplies its address as Name=host:port.
printf '%s\n' "$@" | awk -F= '
BEGIN { printf "{\"library\":\"api/library/\",\"solvers\":[" }
{
    id = tolower($1)
    host = NF == 1 ? id ":8080" : $2
    if (NF > 2 || id !~ /^[a-z][a-z0-9_-]*$/ || length(id) > 48 || seen[id]++ ||
        host !~ /^[A-Za-z0-9][A-Za-z0-9.-]*:[0-9]+$/) {
        print "Invalid solver: " $0 > "/dev/stderr"
        exit 1
    }
    print "import solver", id, host > "/tmp/solvers.caddy"
    printf "%s{\"name\":\"%s\",\"kind\":\"service\",\"base\":\"api/solvers/%s/\"}", separator, $1, id
    separator = ","
}
END { print "]}" }
' > /tmp/config.json

exec caddy run --config /etc/caddy/Caddyfile --adapter caddyfile
