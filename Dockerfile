FROM oven/bun:1.2.4-alpine

WORKDIR /app

COPY package.json bun.lock ./
RUN bun install --frozen-lockfile

COPY . .

ARG VITE_CLERK_PUBLISHABLE_KEY
ENV VITE_CLERK_PUBLISHABLE_KEY=$VITE_CLERK_PUBLISHABLE_KEY

RUN bun run build

ENV NODE_ENV=production
ENV SERVER_PORT=8787

EXPOSE 8787

CMD ["sh", "scripts/start.sh"]
