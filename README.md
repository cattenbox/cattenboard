# Infinite Whiteboard

An open-source infinite canvas and long-form writing workspace. It combines a visual whiteboard, a Notion-like article editor, reusable media assets, and AI-assisted generation for articles, diagrams, routes, and images.

## Features

- Infinite canvas built with React Konva.
- Drag-to-create board elements: text, sticky notes, shapes, connectors, images, and article references.
- Connector snapping, dashed/solid lines, elbow/straight routing, and keyboard deletion.
- Rich article editor powered by TipTap with slash commands, Markdown import, tables, images, links, colors, highlights, and AI writing.
- Bidirectional references between boards and articles with circular-reference protection.
- Asset library for uploaded or AI-generated images and videos.
- AI generation through OpenRouter:
  - Generate articles.
  - Generate boards with article nodes.
  - Travel assistant and architecture assistant agents.
  - Optimize selected article text.
  - Optimize image prompts and generate images.
- Account-backed save with Clerk, Hono, PostgreSQL, and Drizzle ORM.
- File-based import/export for boards.
- Chinese and English UI.

## Tech Stack

- Frontend: React 19, Vite, React Router, TanStack Query
- Canvas: Konva + React Konva
- Editor: TipTap
- API: Hono on Bun
- Auth: Clerk
- Database: PostgreSQL + Drizzle ORM
- AI: OpenRouter
- Deployment: Docker / Docker Compose / Dokploy

## Requirements

- Bun 1.2 or newer
- Docker, for the local PostgreSQL database or production deployment
- Clerk application
- OpenRouter API key, for AI features

## Local Development

1. Install dependencies:

```bash
bun install
```

2. Create an environment file:

```bash
cp .env.example .env
```

3. Fill in the Clerk and OpenRouter values in `.env`.

4. Start PostgreSQL:

```bash
docker compose up -d postgres
```

5. Run database migrations:

```bash
bun run db:migrate
```

6. Start the API and frontend in separate terminals:

```bash
bun run server
bun run dev
```

The frontend runs at `http://localhost:5173`.
The API runs at `http://localhost:8787`.

## Environment Variables

| Variable | Required | Used by | Description |
| --- | --- | --- | --- |
| `VITE_CLERK_PUBLISHABLE_KEY` | Yes | Frontend build | Clerk publishable key. |
| `VITE_API_ENDPOINT` | Local dev only | Frontend build | API base URL when frontend and API are on different origins. Locally use `http://localhost:8787`. In production it defaults to the current origin. |
| `CLERK_SECRET_KEY` | Yes | API runtime | Clerk secret key for token verification. |
| `DATABASE_URL` | Yes | API runtime | PostgreSQL connection string. On Neon, use the **Pooled** (`-pooler`) URL with `sslmode=verify-full`. |
| `DIRECT_URL` | No | Migrations & backups | Direct (unpooled) PostgreSQL connection string used by `db:migrate`, Drizzle Kit, and backup/restore scripts. On Neon, use the **Direct** URL (without `-pooler`) with `sslmode=verify-full`. Falls back to `DATABASE_URL` when unset or blank. |
| `DB_CONNECT_TIMEOUT_MS` | No | API runtime & migrations | Client-side database connection timeout in ms. Defaults to `10000`. |
| `DB_QUERY_TIMEOUT_MS` | No | API runtime | Client-side query timeout in ms. Defaults to `20000`. |
| `DB_POOL_MAX` | No | API runtime | Maximum `pg.Pool` client count. Defaults to `10`. |
| `DB_IDLE_TIMEOUT_MS` | No | API runtime | Idle client release timeout in ms (allows Neon scale-to-zero). Defaults to `10000`. |
| `SERVER_PORT` | No | API runtime | API/static server port. Defaults to `8787`. |
| `DB_MIGRATION_MAX_ATTEMPTS` | No | API runtime | Startup migration retry count. Defaults to `30`. |
| `DB_MIGRATION_RETRY_SECONDS` | No | API runtime | Seconds between migration retries. Defaults to `5`. |
| `OPENROUTER_API_KEY` | For AI | API runtime | OpenRouter API key. |
| `OPENROUTER_TEXT_MODEL` | No | API runtime | Text model. Defaults to `google/gemini-2.5-flash`. |
| `OPENROUTER_IMAGE_MODEL` | No | API runtime | Image model. Defaults to `google/gemini-2.5-flash-image`. |
| `OPENROUTER_IMAGE_MODALITIES` | No | API runtime | Usually `image`. Use `image,text` only for models that support both output modalities. |
| `OPENROUTER_SITE_URL` | No | API runtime | Public site URL sent to OpenRouter. |
| `OPENROUTER_APP_NAME` | No | API runtime | App name sent to OpenRouter. |

Do not commit `.env`. Use `.env.example` as the public template.

## Scripts

```bash
bun run dev          # Start Vite dev server
bun run server       # Start Hono API
bun run build        # Type-check and build frontend
bun run start        # Start production Hono server
bun run db:generate  # Generate Drizzle migrations
bun run db:migrate   # Apply Drizzle migrations
bun run db:studio    # Open Drizzle Studio
```

## API

The API serves JSON endpoints and, in production, also serves the built frontend from `dist`.

Public:

- `GET /health`

Authenticated with a Clerk Bearer token:

- `GET /boards`
- `GET /boards/:boardId`
- `PUT /boards/:boardId`
- `DELETE /boards/:boardId`
- `POST /boards/generate-content`
- `GET /articles`
- `GET /articles/:articleId`
- `PUT /articles/:articleId`
- `DELETE /articles/:articleId`
- `POST /articles/optimize-selection`
- `POST /articles/generate-document`
- `POST /articles/generate-content`
- `GET /assets`
- `POST /assets`
- `DELETE /assets/:assetId`
- `POST /assets/optimize-prompt`
- `POST /assets/generate-image`

## Docker

The default `docker-compose.yml` is for local PostgreSQL only:

```bash
docker compose up -d postgres
```

For a production-like full stack, use `docker-compose.dokploy.yml`:

```bash
docker compose -f docker-compose.dokploy.yml up -d --build
```

The production container:

- Builds the Vite frontend.
- Runs Drizzle migrations on startup, with retries while PostgreSQL/DNS becomes available.
- Starts the Hono server.
- Serves both API and static frontend on port `8787`.

Because Vite environment variables are baked into the frontend build, `VITE_CLERK_PUBLISHABLE_KEY` must be set before the Docker image is built. `VITE_API_ENDPOINT` is only needed when the frontend and API are deployed on different origins.

## Deploying to Railway (Recommended Single-Service Setup)

This repository includes `.railway/railway.ts` (Railway Infrastructure as Code) and a two-stage `Dockerfile` so a **single Railway service** builds the Vite SPA (`dist/`), runs Drizzle PostgreSQL migrations on startup (`scripts/start.sh`), and serves both the frontend and `/api/*` endpoints from one origin (no Cloudflare Pages / split-service CORS needed).

1. In your Railway project, connect this GitHub repository as a single service (or apply `.railway/railway.ts` via `railway config apply`).
2. Attach a PostgreSQL database (recommended: **Neon** in `aws-us-west-2` to match Railway `us-west2`, or Railway Postgres) and set `DATABASE_URL` (Neon Pooled `-pooler` URL with `sslmode=verify-full`) plus optional `DIRECT_URL` (Neon Direct unpooled URL with `sslmode=verify-full` for startup migrations).
3. Configure service variables in Railway:

```env
DATABASE_URL=postgresql://<role>:<password>@<endpoint>-pooler.<region>.aws.neon.tech/neondb?sslmode=verify-full&channel_binding=require
DIRECT_URL=postgresql://<role>:<password>@<endpoint>.<region>.aws.neon.tech/neondb?sslmode=verify-full&channel_binding=require
VITE_CLERK_PUBLISHABLE_KEY=pk_live_xxx
CLERK_SECRET_KEY=sk_live_xxx
OPENROUTER_API_KEY=sk-or-xxx
OPENROUTER_SITE_URL=https://your-domain.com
TRUSTED_PROXY_HOPS=1
```

4. **Leave `VITE_API_ENDPOINT` and `CORS_ORIGINS` unset** (delete them if migrating from a two-service setup):
   - Frontend requests automatically use same-origin `/api/*`.
   - Same-origin requests and `RAILWAY_PUBLIC_DOMAIN` pass CORS automatically.
   - Public share links (`/public/boards/:shareId` and `/public/articles/:shareId`) inject Open Graph meta tags directly on the Bun/Hono server.
   - Railway injects `PORT` automatically and checks `/health` before switching traffic.
5. Point your custom domain directly to the Railway service and add that domain to Clerk's allowed origins.

## Deploying to Dokploy

Dokploy supports Docker Compose deployments from a Git repository. This repository includes `docker-compose.dokploy.yml` for the app service. Create PostgreSQL separately in Dokploy or use an external managed PostgreSQL instance, then pass its connection string through `DATABASE_URL`.

1. Push this repository to GitHub, GitLab, Gitea, or another Git provider supported by Dokploy.

2. In Dokploy, create a new Docker Compose project.

3. Select this repository and set the compose path to:

```text
docker-compose.dokploy.yml
```

4. Create or attach a PostgreSQL database in Dokploy.

5. Add environment variables in Dokploy:

```env
DATABASE_URL=postgres://user:password@host:5432/database

VITE_CLERK_PUBLISHABLE_KEY=pk_live_xxx

CLERK_SECRET_KEY=sk_live_xxx
OPENROUTER_API_KEY=sk-or-xxx
OPENROUTER_TEXT_MODEL=google/gemini-2.5-flash
OPENROUTER_IMAGE_MODEL=google/gemini-2.5-flash-image
OPENROUTER_IMAGE_MODALITIES=image
OPENROUTER_SITE_URL=https://whiteboard.example.com
OPENROUTER_APP_NAME=Infinite Whiteboard
```

If the database is created by Dokploy, use the internal connection string provided by Dokploy for services in the same project/network. The hostname in `DATABASE_URL` must be resolvable from the app container. If PostgreSQL is created in a separate Dokploy project/network, either attach the services to the same network or use a reachable public/private database endpoint.

6. Configure a domain in Dokploy for the `app` service on port `8787`.

7. Deploy the compose project.

8. In Clerk, add your production domain to the allowed origins and redirect URLs.

9. Redeploy after changing any `VITE_*` variable, because those values are compiled into the frontend bundle.

Useful Dokploy docs:

- [Docker Compose deployments](https://docs.dokploy.com/docs/core/docker-compose)
- [Applications and deployment methods](https://docs.dokploy.com/docs/core/applications)
- [Auto deploy](https://docs.dokploy.com/docs/core/auto-deploy)

## Production Notes

- Use live Clerk keys in production.
- Use a dedicated PostgreSQL database and a strong password.
- Keep `CLERK_SECRET_KEY` and `OPENROUTER_API_KEY` out of Git.
- If you change the public domain, update `OPENROUTER_SITE_URL` and Clerk allowed origins. Set `VITE_API_ENDPOINT` only if the API is not served from the same domain as the frontend.
- The Dokploy compose file intentionally does not publish `ports`; route the `app` service through Dokploy Domains/Traefik on internal port `8787`.
- AI image generation depends on the selected OpenRouter model supporting image output.
- Large uploaded/generated media is currently stored in PostgreSQL as data URLs. For heavy production use, move media blobs to object storage.

## Troubleshooting

### Neon PostgreSQL connection & scale-to-zero notes

- **Pooled vs Direct URLs**: Set `DATABASE_URL` to Neon's **Pooled** (`-pooler`) connection string for runtime API traffic, and `DIRECT_URL` to Neon's **Direct** (unpooled) connection string for `bun run db:migrate`, `drizzle-kit`, and backups (`.github/workflows/db-backup.yml` and `scripts/db-backup.sh` prefer `DIRECT_URL` and fall back to `DATABASE_URL`).
- **SSL & channel binding**: Use `sslmode=verify-full` so `pg` (`node-postgres` v8.21+) verifies Neon's TLS certificate without emitting `sslmode=require` deprecation warnings. `channel_binding=require` is verified compatible with Bun `1.2.4` and `pg@8.21.0`.
- **Table owner role & RLS**: Run migrations and serve traffic as the Neon table owner role (e.g. `neondb_owner`). All application tables have non-`FORCE` Row Level Security enabled as defense-in-depth, which the table owner bypasses while non-owner roles are blocked by default.
- **Scale-to-zero**: Neon suspends idle compute automatically and resumes on demand (typically within ~1–2s), covered by `DB_CONNECT_TIMEOUT_MS` (default `10000` ms) and `scripts/start.sh` migration retries. Do **not** schedule periodic keepalive queries against Neon, as waking idle compute consumes Neon compute hours unnecessarily.

### `getaddrinfo EAI_AGAIN <database-host>`

The app container cannot resolve the database hostname in `DATABASE_URL`.

Check:

- The database service is running.
- The hostname in `DATABASE_URL` is the internal hostname Dokploy exposes to the app service.
- The app and database are on the same Docker network if you use an internal hostname.
- If the database is external, use its reachable host name instead of a Dokploy-internal service name.

The Docker startup script retries migrations for a short period, but a permanently unreachable hostname must be fixed in Dokploy networking or `DATABASE_URL`.

## License

MIT. See [LICENSE](./LICENSE).
