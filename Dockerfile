ARG NODE_IMAGE=node:24-bookworm-slim
FROM ${NODE_IMAGE} AS base
WORKDIR /app

FROM base AS build
COPY package.json package-lock.json ./
RUN npm ci --no-audit --no-fund --ignore-scripts
COPY tsconfig.json vite.config.ts components.json ./
COPY scripts/render-shell.mjs scripts/precache.mjs scripts/check-shell.mjs ./scripts/
COPY src/ ./src/
COPY public/ ./public/
COPY shared/ ./shared/
COPY server/ ./server/
RUN npm run build

# This optional, disposable test target is never an ancestor of the runtime image.
FROM base AS verification-tools
RUN apt-get update \
    && DEBIAN_FRONTEND=noninteractive apt-get install -y --no-install-recommends \
       postgresql redis-server chromium fonts-liberation \
    && rm -rf /var/lib/apt/lists/*

FROM verification-tools AS browser
COPY --from=build /app/ ./
COPY scripts/check-live-browser.mjs scripts/check-schedules-browser.mjs ./scripts/
USER node
ENV CHROMIUM_EXECUTABLE_PATH=/usr/bin/chromium
# Test local onboarding with no external interface, then simulate a network outage.
RUN --network=none timeout 120s node --import tsx scripts/check-live-browser.mjs
COPY scripts/check-*browser.mjs ./scripts/
RUN timeout 120s node --import tsx scripts/check-browser.mjs

FROM browser AS verify
COPY tests/ ./tests/
COPY scripts/*.ts ./scripts/
COPY scripts/init-postgres.sql scripts/container-test.sh scripts/create-deployment.mjs scripts/preflight.mjs ./scripts/
RUN --network=none sh scripts/container-test.sh

FROM build AS release
RUN npm prune --omit=dev --no-audit --no-fund --ignore-scripts

# Explicit one-shot job only. The regular application never receives the local data mount.
FROM release AS migration
COPY scripts/*.ts ./scripts/
USER node
CMD ["node", "--import", "tsx", "scripts/migrate-local.ts"]

FROM base AS runtime
ENV NODE_ENV=production GATHER_MODE=production API_HOST=0.0.0.0 PORT=3000
COPY --from=release /app/node_modules ./node_modules
COPY --from=build /app/dist/client ./dist/client
COPY --from=build /app/server ./server
COPY --from=build /app/shared ./shared
COPY package.json tsconfig.json ./
USER node
EXPOSE 3000
HEALTHCHECK --interval=15s --timeout=5s --start-period=20s --retries=4 \
  CMD ["node", "-e", "fetch('http://127.0.0.1:'+process.env.PORT+'/api/ready',{signal:AbortSignal.timeout(3500)}).then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"]
CMD ["node", "--import", "tsx", "server/serve.ts"]
