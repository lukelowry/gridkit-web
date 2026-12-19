# syntax=docker/dockerfile:1
# Caddy serves the UI, library and configured solvers.
FROM node:24.23.0-alpine AS dependencies
WORKDIR /build
RUN corepack enable
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml tsconfig.base.json ./
COPY --parents apps/web/package.json packages/*/package.json ./
# Only the UI and what it uses; nothing it uses needs an install script.
RUN --mount=type=cache,target=/root/.local/share/pnpm/store pnpm install --frozen-lockfile --filter web... --ignore-scripts

FROM dependencies AS library
COPY --parents packages/library/build.ts packages/library/src packages/solver/src/model/filenames.ts ./
RUN --mount=type=bind,source=library,target=/data node packages/library/build.ts /data /library

FROM dependencies AS build
COPY --parents packages/*/src packages/*/tsconfig.json packages/solver/protocol/http.ts packages/solver/protocol/http.json packages/solver/engines/gridkit/format.json apps/web/src apps/web/public ./
COPY apps/version.ts apps/VERSION apps/
COPY apps/web/build/headers.ts apps/web/build/
COPY apps/web/index.html apps/web/*.json apps/web/svelte.config.js apps/web/vite.config.ts apps/web/
RUN pnpm -F web build
COPY apps/web/build/container.ts apps/web/build/
RUN node apps/web/build/container.ts

FROM alpine:3.24.4
COPY --from=caddy:2.11.9-alpine /usr/bin/caddy /usr/bin/caddy
COPY deploy/docker/Caddyfile deploy/docker/start.sh /etc/caddy/
COPY --from=build /build/apps/web/build/headers.caddy /etc/caddy/
COPY --from=build /build/apps/web/dist/web/ /srv/
COPY --from=library /library/ /library/
ENV XDG_DATA_HOME=/tmp/caddy/data XDG_CONFIG_HOME=/tmp/caddy/config
USER 10001:10001
RUN --network=none touch /tmp/services.caddy && caddy validate --config /etc/caddy/Caddyfile
ENTRYPOINT ["sh", "/etc/caddy/start.sh"]
CMD ["caddy", "run", "--config", "/etc/caddy/Caddyfile"]
EXPOSE 8080
HEALTHCHECK --interval=5s --timeout=3s --start-period=5s --retries=5 \
    CMD ["wget", "-q", "-T", "2", "-O", "/dev/null", "http://127.0.0.1:8080/health"]
