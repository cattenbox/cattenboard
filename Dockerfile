# Stage 1: Build the Vite SPA bundle
FROM oven/bun:1.4.5 AS build

WORKDIR /app

COPY package.json bun.lock ./
RUN bun install --frozen-lockfile

COPY tsconfig.json tsconfig.node.json vite.config.ts components.json index.html ./
COPY public ./public
COPY shared ./shared
COPY src ./src

# Railway passes service variables as Docker build args when declared here.
# Leave VITE_API_ENDPOINT unset in single-service Railway deploys so the SPA
# calls same-origin /api/* automatically without CORS overhead.
ARG VITE_CLERK_PUBLISHABLE_KEY=""
ARG VITE_API_ENDPOINT=""
ARG VITE_SENTRY_DSN=""
ARG VITE_ANALYTICS_SCRIPT=""
ARG VITE_DISCORD_INVITE_URL=""
ARG SENTRY_ORG=""
ARG SENTRY_PROJECT=""
ARG SENTRY_AUTH_TOKEN=""

RUN bun run build
# Sentry uploads during the build. Keep source maps out of the public runtime.
RUN find dist/assets -type f -name '*.map' -delete

# Stage 2: Minimal production runtime serving both API (/api/*) and SPA (dist/)
FROM oven/bun:1.4.5-slim AS runtime

WORKDIR /app

COPY package.json bun.lock ./
RUN bun install --frozen-lockfile --production

COPY --from=build /app/dist ./dist
COPY --from=build /app/shared ./shared
COPY server ./server
COPY trigger ./trigger
COPY scripts ./scripts
COPY drizzle ./drizzle
COPY drizzle.config.ts ./

ENV NODE_ENV=production
ENV SERVER_PORT=8787

EXPOSE 8787

CMD ["sh", "scripts/start.sh"]
