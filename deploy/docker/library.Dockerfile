FROM node:24.23.0-bookworm-slim
WORKDIR /app
RUN corepack enable
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY apps/library/package.json apps/library/
COPY packages/library/package.json packages/library/
RUN --mount=type=cache,target=/root/.local/share/pnpm/store pnpm install --frozen-lockfile --filter @gridkit/library-service... --ignore-scripts --prod
COPY packages/library/src packages/library/src
COPY apps/library/src apps/library/src
USER 10001:10001
EXPOSE 8080
HEALTHCHECK --interval=5s --timeout=3s --start-period=5s --retries=5 \
    CMD ["node", "-e", "fetch('http://127.0.0.1:8080/health').then(r => process.exit(r.status === 204 ? 0 : 1))"]
CMD ["node", "apps/library/src/main.ts"]
