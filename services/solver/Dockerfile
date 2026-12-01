FROM golang:1.26.11-alpine AS build
WORKDIR /solver
COPY . .
RUN CGO_ENABLED=0 go build -trimpath -ldflags="-s -w" -o /usr/local/bin/solver .

# GridKit develop @ 1e754cd. Bump with apps/static/package-site.ts.
FROM ghcr.io/birchfieldresearchgroup/gridkit:develop-perf@sha256:6712152488e9ad573fce255630d553f6b7282227456bc152d1ecd369863a9c7a
COPY --from=build /usr/local/bin/solver /usr/local/bin/solver
RUN useradd --uid 10001 --create-home --user-group app && install -d -o app -g app /data
USER 10001:10001
EXPOSE 8080
HEALTHCHECK --interval=5s --timeout=3s --start-period=2s --retries=5 CMD ["solver", "health"]
CMD ["solver"]
