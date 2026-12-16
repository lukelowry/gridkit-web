# syntax=docker/dockerfile:1
# Caddy serves the UI, library and configured solvers.
FROM node:24.23.0-bookworm-slim AS build
WORKDIR /build
RUN corepack enable
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml tsconfig.base.json ./
COPY --parents apps/*/package.json packages/*/package.json ./
# Only the UI and what it uses; nothing it uses needs an install script.
RUN --mount=type=cache,target=/root/.local/share/pnpm/store pnpm install --frozen-lockfile --filter web... --ignore-scripts
COPY packages packages
COPY apps/web apps/web
RUN pnpm -F web build
COPY compose.yaml ./
RUN node apps/web/container.ts

FROM caddy:2.11.9-alpine
RUN setcap -r /usr/bin/caddy \
    && addgroup -g 10001 app && adduser -D -u 10001 -G app app
COPY apps/web/Caddyfile apps/web/start.sh /etc/caddy/
COPY --from=build /build/apps/web/headers.caddy /build/apps/web/solvers /etc/caddy/
COPY --from=build /build/apps/web/dist/ /srv/
ENV XDG_DATA_HOME=/tmp/caddy/data XDG_CONFIG_HOME=/tmp/caddy/config
USER 10001:10001
RUN --network=none sh /etc/caddy/start.sh caddy validate --config /etc/caddy/Caddyfile
ENTRYPOINT ["sh", "/etc/caddy/start.sh"]
CMD ["caddy", "run", "--config", "/etc/caddy/Caddyfile"]
EXPOSE 8080
HEALTHCHECK --interval=5s --timeout=3s --start-period=5s --retries=5 \
    CMD ["curl", "--fail", "--silent", "--max-time", "2", "http://127.0.0.1:8080/health"]
