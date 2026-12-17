# syntax=docker/dockerfile:1
FROM golang:1.26.11-alpine AS build
WORKDIR /build
COPY go.mod go.sum ./
RUN go mod download
COPY packages/solver/server packages/solver/server
COPY packages/solver/engines packages/solver/engines
COPY apps/gconnect apps/gconnect
RUN --mount=type=cache,target=/root/.cache/go-build \
    CGO_ENABLED=0 go build -trimpath -buildvcs=false -ldflags="-s -w" -o /usr/local/bin/gconnect ./apps/gconnect

FROM ghcr.io/birchfieldresearchgroup/gridkit:develop AS gridkit
COPY --from=build /usr/local/bin/gconnect /usr/local/bin/gconnect
RUN useradd --uid 10001 --create-home --user-group app && install -d -o app -g app /data
USER 10001:10001
ENV TMPDIR=/data
EXPOSE 8080
HEALTHCHECK --interval=5s --timeout=3s --start-period=2s --retries=5 CMD ["/usr/local/bin/gconnect", "health"]
ENTRYPOINT ["/usr/local/bin/gconnect", "--local=:8080", "gridkit", "/opt/gridkit"]

FROM python:3.14-slim AS andes
ENV HOME=/opt/solver PYTHONDONTWRITEBYTECODE=1 OPENBLAS_NUM_THREADS=1 MPLCONFIGDIR=/tmp/matplotlib
COPY packages/solver/engines/andes/requirements.txt /opt/solver/
RUN python -m pip install --no-cache-dir -r /opt/solver/requirements.txt
# Generate ANDES model code once. The runtime carries its own adapter.
RUN --mount=type=bind,source=packages/solver/engines,target=/engines \
    python /engines/python/worker.py /engines/andes < /dev/null > /dev/null
COPY --from=build /usr/local/bin/gconnect /usr/local/bin/gconnect
RUN useradd --uid 10001 --create-home --user-group app && install -d -o app -g app /data
USER 10001:10001
ENV TMPDIR=/data
EXPOSE 8080
HEALTHCHECK --interval=5s --timeout=3s --start-period=15s --retries=5 CMD ["/usr/local/bin/gconnect", "health"]
ENTRYPOINT ["/usr/local/bin/gconnect", "--local=:8080", "andes", "/usr/local"]
