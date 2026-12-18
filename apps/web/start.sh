#!/bin/sh
set -eu

# One registration per mount. Generate both sides of each same-origin route together.
awk '
  BEGIN {
    routes = "/tmp/services.caddy"
    print "import service api/library/ library:8080" > routes
    printf "{\"library\":\"api/library/\",\"solvers\":["
  }
  NF != 3 || $1 !~ /^[a-z][a-z0-9-]*$/ || $2 !~ /^[A-Za-z0-9_-]+$/ ||
      $3 !~ /^[A-Za-z0-9.-]+:[0-9]+$/ || ids[$1]++ || names[tolower($2)]++ {
    print "Invalid or duplicate solver registration in " FILENAME > "/dev/stderr"
    exit 1
  }
  {
    base = "api/solvers/" $1 "/"
    print "import service", base, $3 > routes
    printf "%s{\"name\":\"%s\",\"kind\":\"http\",\"address\":\"%s\"}", separator, $2, base
    separator = ","
  }
  END { if (!NR) exit 1; print "]}" }
' /etc/solvers/* > /tmp/config.json
exec "$@"
