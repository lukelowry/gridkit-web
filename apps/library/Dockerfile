# syntax=docker/dockerfile:1
FROM node:24.23.0-alpine AS base
WORKDIR /app

FROM base AS dependencies
RUN corepack enable
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY --parents apps/library/package.json packages/library/package.json ./
RUN --mount=type=cache,target=/root/.local/share/pnpm/store pnpm install --frozen-lockfile --filter library-server... --ignore-scripts --prod

FROM base
COPY --from=dependencies /app/ ./
COPY --parents apps/library/src packages/library/src ./
USER 10001:10001
EXPOSE 8080
HEALTHCHECK --interval=5s --timeout=3s --start-period=5s --retries=5 \
    CMD ["wget", "-q", "-T", "2", "-O", "/dev/null", "http://127.0.0.1:8080/health"]
CMD ["node", "apps/library/src/main.ts"]
