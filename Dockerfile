FROM oven/bun:1.2.4-alpine

WORKDIR /app

COPY package.json bun.lock ./
RUN bun install --frozen-lockfile --production

COPY server/ server/
COPY scripts/ scripts/
COPY drizzle/ drizzle/
COPY drizzle.config.ts ./

ENV NODE_ENV=production
ENV SERVER_PORT=8787

EXPOSE 8787

CMD ["sh", "scripts/start.sh"]
