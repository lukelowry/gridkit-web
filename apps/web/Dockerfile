# syntax=docker/dockerfile:1
# Caddy serves the UI, library and GridKit.
FROM node:24.23.0-alpine AS dependencies
WORKDIR /build
RUN corepack enable
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml tsconfig.base.json ./
COPY --parents apps/web/package.json packages/*/package.json ./
# Only the UI and what it uses; nothing it uses needs an install script.
RUN --mount=type=cache,target=/root/.local/share/pnpm/store pnpm install --frozen-lockfile --filter web... --ignore-scripts

FROM golang:1.26.11-alpine AS library
WORKDIR /build
COPY go.mod go.sum ./
RUN go mod download
COPY --parents apps/version.go apps/VERSION apps/gconnect packages/library/compiler packages/solver/server packages/solver/protocol packages/solver/gridkit ./
RUN --mount=type=cache,target=/root/.cache/go-build --mount=type=bind,source=library,target=/data \
    go run ./apps/gconnect compile -o /library /data

FROM dependencies AS build
COPY --parents packages/*/src packages/*/tsconfig.json packages/solver/protocol/http.ts packages/solver/protocol/http.json apps/web/src apps/web/public ./
COPY apps/version.ts apps/VERSION apps/
COPY apps/web/build/headers.ts apps/web/build/
COPY apps/web/index.html apps/web/*.json apps/web/svelte.config.js apps/web/vite.config.ts apps/web/
RUN pnpm -F web build
COPY apps/web/build/container.ts apps/web/build/
RUN node apps/web/build/container.ts

FROM alpine:3.24.4
COPY --from=caddy:2.11.9-alpine /usr/bin/caddy /usr/bin/caddy
COPY deploy/docker/Caddyfile /etc/caddy/
COPY --from=build /build/apps/web/build/headers.caddy /etc/caddy/
COPY --from=build /build/apps/web/dist/web/ /srv/
COPY --from=library /library/ /library/
ENV XDG_DATA_HOME=/tmp/caddy/data XDG_CONFIG_HOME=/tmp/caddy/config
USER 10001:10001
RUN --network=none caddy validate --config /etc/caddy/Caddyfile
CMD ["caddy", "run", "--config", "/etc/caddy/Caddyfile"]
EXPOSE 8080
HEALTHCHECK --interval=5s --timeout=3s --start-period=5s --retries=5 \
    CMD ["wget", "-q", "-T", "2", "-O", "/dev/null", "http://127.0.0.1:8080/health"]
