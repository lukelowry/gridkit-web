# The UI image: Caddy serving the built UI and mounting its services, the solver and the library, at api/<name>/.
FROM node:24.23.0-bookworm-slim AS build
WORKDIR /build
RUN corepack enable
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml tsconfig.base.json ./
ARG SOLVER_ADAPTER=gridkit
COPY --parents adapters/*/package.json apps/*/package.json packages/*/package.json ./
# Only the UI and what it uses; nothing it uses needs an install script.
RUN --mount=type=cache,target=/root/.local/share/pnpm/store pnpm install --frozen-lockfile --filter web... --filter "./adapters/${SOLVER_ADAPTER}..." --ignore-scripts
COPY packages packages
COPY build.config.ts ./
COPY adapters/${SOLVER_ADAPTER} adapters/${SOLVER_ADAPTER}
COPY apps/web apps/web
COPY deploy/docker/headers.ts deploy/docker/
RUN pnpm -F web build && node deploy/docker/headers.ts > headers.caddy

FROM caddy:2.11.9-alpine
RUN setcap -r /usr/bin/caddy \
    && addgroup -g 10001 app && adduser -D -u 10001 -G app app
COPY deploy/docker/Caddyfile /etc/caddy/Caddyfile
COPY --from=build /build/headers.caddy /etc/caddy/headers.caddy
COPY --from=build /build/apps/web/dist/ /srv/
ENV XDG_DATA_HOME=/tmp/caddy/data XDG_CONFIG_HOME=/tmp/caddy/config
USER 10001:10001
EXPOSE 8080
HEALTHCHECK --interval=5s --timeout=3s --start-period=5s --retries=5 \
    CMD ["curl", "--fail", "--silent", "--max-time", "2", "http://127.0.0.1:8080/health"]
CMD ["caddy", "run", "--config", "/etc/caddy/Caddyfile", "--adapter", "caddyfile"]
