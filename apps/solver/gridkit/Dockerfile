# syntax=docker/dockerfile:1
FROM golang:1.26.11-alpine AS build
WORKDIR /build
COPY go.mod ./
COPY packages/solver/server packages/solver/server
COPY apps/solver/gridkit/*.go apps/solver/gridkit/
RUN --mount=type=cache,target=/root/.cache/go-build \
    CGO_ENABLED=0 go build -trimpath -ldflags="-s -w" -o /usr/local/bin/solver ./apps/solver/gridkit

FROM ghcr.io/birchfieldresearchgroup/gridkit:develop
COPY --from=build /usr/local/bin/solver /usr/local/bin/solver
RUN useradd --uid 10001 --create-home --user-group app && install -d -o app -g app /data
USER 10001:10001
EXPOSE 8080
HEALTHCHECK --interval=5s --timeout=3s --start-period=2s --retries=5 CMD ["/usr/local/bin/solver", "health"]
ENTRYPOINT ["/usr/local/bin/solver"]
