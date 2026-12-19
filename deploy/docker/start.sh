#!/bin/sh
set -eu

# Compose overlays add numbered entries. Keep the same order in both outputs.
env | LC_ALL=C sort | awk '
  BEGIN {
    routes = "/tmp/services.caddy"
    print "import service api/library/ library:8080" > routes
    printf "{\"library\":\"api/library/\",\"solvers\":["
  }
  !sub(/^SOLVER_[0-9][0-9]=/, "") { next }
  NF != 3 || $1 !~ /^[a-z][a-z0-9-]*$/ || $2 !~ /^[A-Za-z0-9_-]+$/ ||
      $3 !~ /^[A-Za-z0-9.-]+:[0-9]+$/ || ids[$1]++ || names[tolower($2)]++ {
    print "Invalid or duplicate solver registration: " $1 > "/dev/stderr"
    exit 1
  }
  {
    base = "api/solvers/" $1 "/"
    print "import service", base, $3 > routes
    printf "%s{\"name\":\"%s\",\"kind\":\"http\",\"address\":\"%s\"}", separator, $2, base
    separator = ","
  }
  END { if (!separator) exit 1; print "]}" }
' > /tmp/config.json
exec "$@"
