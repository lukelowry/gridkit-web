# The app and GridKit, served by Caddy. A syntax line would fetch the published GridKit even where a local build has its tag.
FROM node:24.23.0-alpine AS app
WORKDIR /build
RUN corepack enable
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY --parents app/package.json packages/*/package.json ./
# Only the app and what it uses; nothing it uses needs an install script.
RUN --mount=type=cache,target=/root/.local/share/pnpm/store pnpm install --frozen-lockfile --filter app... --ignore-scripts
COPY tsconfig.json ./
COPY packages packages
COPY app app
RUN pnpm -F app build && node app/build/container.ts

FROM caddy:2.11.9-alpine
COPY deploy/docker/Caddyfile /etc/caddy/
COPY --from=app /build/app/build/headers.caddy /etc/caddy/
COPY --from=app /build/app/dist/web/ /srv/
COPY --from=ghcr.io/birchfieldresearchgroup/gridkit-wasm:develop / /srv/engines/gridkit/
ENV XDG_DATA_HOME=/tmp/caddy/data XDG_CONFIG_HOME=/tmp/caddy/config
USER 10001:10001
RUN --network=none caddy validate --config /etc/caddy/Caddyfile
EXPOSE 8080
HEALTHCHECK --interval=5s --timeout=3s --start-period=5s --retries=5 \
    CMD ["wget", "-q", "-T", "2", "-O", "/dev/null", "http://127.0.0.1:8080/health"]
