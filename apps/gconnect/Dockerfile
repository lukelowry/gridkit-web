# syntax=docker/dockerfile:1
ARG GRIDKIT_IMAGE=ghcr.io/birchfieldresearchgroup/gridkit:develop
FROM golang:1.26.11-alpine AS build
ARG GRIDKIT_IMAGE
WORKDIR /src
RUN --mount=type=bind,target=/src --mount=type=cache,target=/go/pkg/mod --mount=type=cache,target=/root/.cache/go-build \
    CGO_ENABLED=0 go build -trimpath -buildvcs=false \
    -ldflags="-s -w -X github.com/lukelowry/gridkit-web/packages/solver/gridkit.image=$GRIDKIT_IMAGE" \
    -o /usr/local/bin/gconnect ./apps/gconnect

FROM ${GRIDKIT_IMAGE}
COPY --from=build /usr/local/bin/gconnect /usr/local/bin/gconnect
RUN useradd --uid 10001 --create-home --user-group app && install -d -o app -g app /data
USER 10001:10001
ENV TMPDIR=/data
EXPOSE 8080
ENTRYPOINT ["/usr/local/bin/gconnect", "--local=:8080"]
HEALTHCHECK --interval=5s --timeout=3s --start-period=15s --retries=5 CMD ["/usr/local/bin/gconnect", "health"]
