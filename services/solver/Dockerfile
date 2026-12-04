FROM golang:1.26.11-alpine AS build
WORKDIR /solver
COPY . .
RUN CGO_ENABLED=0 go build -trimpath -ldflags="-s -w" -o /usr/local/bin/solver .

# GridKit's image. Bump with apps/static/package-site.ts.
FROM ghcr.io/birchfieldresearchgroup/gridkit:develop-perf-20261204T003257295854Z-4d069a4@sha256:b8b504adecb84470a769eaa4fed37d978d5cd1e186bb40810e1cdf8d58e37a2d
COPY --from=build /usr/local/bin/solver /usr/local/bin/solver
RUN useradd --uid 10001 --create-home --user-group app && install -d -o app -g app /data
USER 10001:10001
EXPOSE 8080
HEALTHCHECK --interval=5s --timeout=3s --start-period=2s --retries=5 CMD ["solver", "health"]
CMD ["solver"]
