# syntax=docker/dockerfile:1
FROM golang:1.26.11-alpine AS build
WORKDIR /build
COPY go.mod go.sum ./
RUN go mod download
COPY packages/library/compiler packages/library/compiler
COPY packages/solver/server packages/solver/server
COPY packages/solver/protocol packages/solver/protocol
COPY packages/solver/gridkit packages/solver/gridkit
COPY apps/version.go apps/VERSION apps/
COPY apps/gconnect apps/gconnect
RUN --mount=type=cache,target=/root/.cache/go-build \
    CGO_ENABLED=0 go build -trimpath -buildvcs=false -ldflags="-s -w" -o /usr/local/bin/gconnect ./apps/gconnect

FROM ghcr.io/birchfieldresearchgroup/gridkit:develop
COPY --from=build /usr/local/bin/gconnect /usr/local/bin/gconnect
COPY --from=build /etc/ssl/certs/ca-certificates.crt /etc/ssl/certs/ca-certificates.crt
RUN useradd --uid 10001 --create-home --user-group app && install -d -o app -g app /data
USER 10001:10001
ENV TMPDIR=/data
EXPOSE 8080
ENTRYPOINT ["/usr/local/bin/gconnect", "--local=:8080"]
HEALTHCHECK --interval=5s --timeout=3s --start-period=15s --retries=5 CMD ["/usr/local/bin/gconnect", "health"]
