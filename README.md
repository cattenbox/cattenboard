# Infinite Whiteboard (Cattenbox)

An open-source real-time multiplayer infinite canvas, long-form writing workspace, and human-AI collaboration platform. It combines a Yjs-powered Konva whiteboard, a collaborative TipTap v3 Notion-like article editor, reusable media assets, AI-assisted generation, and a 14-tool MCP AI Harness with isolated Drafts, Visual Diff merge, structural layout checking, and headless PNG previews.

## Features

- **Infinite canvas & rich authoring**:
  - Built with React Konva: text, sticky notes, shapes, frames, connectors (snapping, dashed/solid, elbow/curve/straight routing), images, videos, PDF pages, web bookmarks, sub-boards, and article references.
  - Rich article editor powered by TipTap v3 with slash commands, Markdown import/export, tables, columns, callouts, collapsible toggles, code blocks, Mermaid preview, and AI writing.
  - Bidirectional references between boards and articles with circular-reference protection.
  - Asset library for uploaded or AI-generated images and videos, plus board JSON/PNG/Mermaid import/export.
- **Real-time Multiplayer & 4-Tier RBAC (Phase 1)**:
  - Bun native WebSocket + **Yjs CRDT** real-time synchronization for both canvas shapes and split-pane TipTap v3 articles (with offline IndexedDB buffering and automatic reconnect merge).
  - Personal-scoped `Y.UndoManager` (undoing never reverts another collaborator's work), live multi-color cursors, remote selection boxes, viewport Follow mode, and real-time pin comments.
  - 4-tier RBAC (`Owner`, `Editor`, `Commenter`, `Viewer`), external email invitations, tiered share links with optional expiration/reset, and Free-tier 3 concurrent editor seats (deduplicated per user across tabs) with graceful read-only spectator overflow.
- **Human-AI Collaboration Harness — Drafts, Visual Diff & Provenance (Phase 2)**:
  - Isolated `board_drafts` branches protect the live canvas: external MCP writes and multi-user built-in AI edits route to a Draft instead of mutating live collaborator sessions.
  - 3-color Canvas Visual Diff (`+` Added in green, `~` Modified in amber, `-` Deleted in red) and inline Article Diff drawer with partial selection, 3-way attribute-level merge, conflict resolution (`Keep Main` / `Accept Draft`), and atomic single-transaction Yjs merge.
  - Operation-level `board_versions` provenance (`Human`, `AI`, `MCP Agent`) with `+N / ~M / -K` summaries, historical Diff comparison, and one-click rollback.
- **MCP Server (14 Tools), Verify-Fix Loop & Official Agent Skill (Phase 3)**:
  - Streamable HTTP MCP endpoint (`/mcp` and `/api/mcp`) authenticated via workspace API tokens (`cbx_...`).
  - Deterministic geometry engine (`check_board_layout`) and zero-Chromium headless SVG → PNG rasterizer (`render_board_preview` via `@resvg/resvg-js`, zero external network I/O / SSRF-safe).
  - Portable official Agent Skill at [`skills/cattenbox-whiteboard/SKILL.md`](./skills/cattenbox-whiteboard/SKILL.md) with one-click copy inside **API & MCP Tokens**.
- **Built-in Neon AI Gateway, Auth & Billing**:
  - Generate articles, diagram boards, sticky clustering, article synthesis, text optimization, and images through Neon AI Gateway.
  - Account-backed workspaces via Clerk organizations, Hono, PostgreSQL + Drizzle ORM, and Creem billing.
  - Full English and Chinese (EN/ZH) UI with light and dark themes.

## Tech Stack

- Frontend: React 19, Vite, TanStack Router, TanStack Query, Tailwind CSS 4
- Canvas & Realtime: Konva + React Konva, Yjs CRDT (`yjs`, `y-protocols`, `y-indexeddb`, `fractional-indexing`)
- Editor: TipTap v3 (`@tiptap/extension-collaboration`, `@tiptap/extension-collaboration-caret`)
- API & Realtime Server: Hono + Bun native WebSockets
- Auth & Billing: Clerk, Creem
- Database: PostgreSQL + Drizzle ORM
- AI & MCP: Neon AI Gateway, MCP Streamable HTTP (14 tools), `@resvg/resvg-js` headless preview
- Deployment: Railway / Docker / Docker Compose / Dokploy

## Requirements

- Bun 1.4.5 (pinned in package.json)
- Docker, for the local PostgreSQL database or production deployment
- Clerk application
- Neon AI Gateway base URL and token (`NEON_AI_GATEWAY_BASE_URL`, `NEON_AI_GATEWAY_TOKEN`), for AI features

## Local Development

1. Install dependencies:

```bash
bun install
```

2. Create an environment file:

```bash
cp .env.example .env
```

3. Fill in the Clerk and Neon AI Gateway values in `.env`.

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
| `NEON_AI_GATEWAY_BASE_URL` | For AI | API + Trigger worker | Neon AI Gateway host URL (e.g. `https://br-<branch>-api.ai.<cell>.<region>.aws.neon.tech`). Trailing `/` or `/v1` is normalized automatically. |
| `NEON_AI_GATEWAY_TOKEN` | For AI | API + Trigger worker | Neon AI Gateway Bearer token (`nt_live_...`). |
| `NEON_AI_TEXT_MODEL` | No | API + Trigger worker | Text model slug on Neon AI Gateway. Defaults to `gemini-3-flash`. |
| `NEON_AI_IMAGE_MODEL` | No | API + Trigger worker | Image model slug on Neon AI Gateway. Defaults to `gemini-3-1-flash-image`. |
| `TRIGGER_PROJECT_REF` | No | Trigger.dev CLI | Trigger.dev v4 Cloud project ref (defaults to `proj_soxkusdbwzervhwmumtb`). |
| `TRIGGER_SECRET_KEY` | No | API runtime | Trigger.dev v4 secret key (`tr_prod_...` / `tr_dev_...`). Leave unset in local dev to use the zero-key in-process `LocalAsyncJobDispatcher` fallback automatically. |
| `TRIGGER_INTERNAL_WEBHOOK_SECRET` | With Trigger | API + Trigger worker | Shared HMAC-SHA256 secret signing internal `/api/internal/ai-jobs/*` callbacks (`>= 16` chars). |
| `INTERNAL_CALLBACK_BASE_URL` | With Trigger | Trigger worker | Base URL for Trigger.dev worker callbacks to the Hono API (e.g. `https://whiteboard-api.cattenbox.com`). |
| `TRIGGER_API_URL` | No | API runtime & Frontend | Trigger.dev Realtime API origin (defaults to `https://api.trigger.dev`). |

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

## MCP Server & Official Agent Skill (`cattenbox-whiteboard`)

Cattenbox exposes a Streamable HTTP MCP server at `/mcp` (also mounted at `/api/mcp`) so external AI agents (**Claude Code**, **Codex**, **Cursor**, **Orca**, and any MCP client) can read boards, propose changes in isolated Drafts, verify layout geometry and rendered PNG previews, and submit human-reviewable Visual Diffs.

### Quick Setup

1. Open **API & MCP Tokens** in the Cattenbox UI and create a workspace API token (`cbx_...`). Tokens default to **Draft Protected** so external agents never overwrite live boards directly (solo boards can optionally enable `Direct Write`).
2. Copy the MCP JSON config from the modal into your client:

```json
{
  "mcpServers": {
    "cattenbox": {
      "url": "https://your-cattenbox-host/mcp",
      "headers": {
        "Authorization": "Bearer cbx_YOUR_API_TOKEN"
      }
    }
  }
}
```

3. Install the official portable Agent Skill from [`skills/cattenbox-whiteboard/SKILL.md`](./skills/cattenbox-whiteboard/SKILL.md) into `.claude/skills/cattenbox-whiteboard/SKILL.md` (or click **Copy Agent Skill Guide** inside **API & MCP Tokens**). It enforces the closed loop:

   `read_board` → `create_draft` → `update_draft` → `check_board_layout` → `render_board_preview` → `submit_draft` → human reviews `/boards/:boardId?draft=:draftId` and clicks **Merge**.

### Available MCP Tools (14)

**Workspace, Board & Article Tools (8)**

| Tool | Purpose |
| --- | --- |
| `search_workspace` | Search boards, articles, agents, and image assets (`{ query, projectId? }`). |
| `list_boards` | List boards in the active workspace (`{ projectId? }`). |
| `read_board` | Read board metadata, current `revision`, shape summary, and Mermaid representation (`{ boardId, boardOwnerId? }`). |
| `create_diagram_board` | Create a brand-new `flowchart`, `sequence`, or `mindmap` board (`{ name, projectId?, diagramType, nodes, edges? }`). |
| `append_shapes_to_board` | Append validated shapes to an existing board; automatically routes to an isolated Draft unless solo `allow_direct_write` applies (`{ boardId, shapes, baseRevision? }`). |
| `list_articles` | List articles in the workspace (`{ projectId? }`). |
| `read_article` | Read full article content and HTML (`{ articleId }`). |
| `upsert_article` | Create or update an article from Markdown (`{ title, markdown, articleId?, boardId?, projectId? }`). |

**Phase 3 AI Harness Tools (6)**

| Tool | Purpose |
| --- | --- |
| `create_draft` | Create an isolated `editing` draft on an existing board without mutating the live canvas (`{ boardId, boardOwnerId?, title?, summary?, shapes?, articleDiffs? }`). |
| `update_draft` | Replace draft shapes or apply incremental `ops` (`addShapes`, `updateShapes`, `deleteShapeIds`) and/or `articleDiffs` (`{ boardId, draftId, ... }`). |
| `list_drafts` | List drafts on a board with status, actor provenance, `+N/~M/-K` summary, `layoutReport`, and `reviewUrl` (`{ boardId, boardOwnerId?, status?: 'active' \| 'editing' \| 'ready_for_review' \| 'changes_requested' \| 'merged' \| 'discarded' }`; optional aliases `'pending_review'` and `'rejected'` also accepted). |
| `check_board_layout` | Deterministic geometry check returning `{ ok, issueCount, issues }` across `node_overlap`, `text_overflow`, `frame_out_of_bounds`, `dangling_connector`, and `extreme_aspect_ratio` with concrete numeric `suggestion` fixes (`{ boardId, draftId?, boardOwnerId?, frameId? }`). |
| `render_board_preview` | Zero-Chromium headless SVG → PNG rasterizer (`@resvg/resvg-js`, `<= 1280x800`, zero external network I/O) returning an MCP `image/png` block (`{ boardId, draftId?, boardOwnerId?, frameId?, bbox?, theme? }`). |
| `submit_draft` | Run final layout check, transition draft to `ready_for_review`, broadcast real-time `draft_event` to online collaborators, and return `{ draftId, status: 'ready_for_review', reviewUrl, changeSummary, layoutReport }` (`{ boardId, draftId, boardOwnerId?, title?, summary? }`). |

## API

The API serves JSON endpoints under `/api/*` (plus backward-compatible root paths) and, in production, also serves the built frontend from `dist`.

Public:

- `GET /health` (`/api/health`)
- `GET /public-boards/:shareId`, `GET /public-articles/:shareId`

Authenticated with a Clerk Bearer token (or workspace `cbx_...` API token where supported):

- Boards & AI: `GET/PUT/DELETE /boards`, `POST /boards/generate-content`, `POST /boards/ai-cluster`, `POST /boards/ai-synthesize-article`
- Articles & AI: `GET/PUT/DELETE /articles`, `POST /articles/optimize-selection`, `POST /articles/generate-document`, `POST /articles/generate-content`, `POST /articles/ai-selection-to-diagram`
- Assets & Board Files: `GET/POST/DELETE /assets`, `POST /assets/optimize-prompt`, `POST /assets/generate-image`, `POST/GET /board-files`
- Realtime Collaboration & RBAC: `POST /boards/:boardId/ws-ticket`, `WS /api/ws/boards/:boardId`, `GET/POST/PATCH/DELETE /boards/:boardId/members`, `GET/POST/DELETE /boards/:boardId/share-links`, `GET /boards/shared-with-me`
- Drafts, Versions & Comments: `GET/POST /boards/:boardId/drafts`, `GET/PATCH/DELETE /boards/:boardId/drafts/:draftId`, `POST /boards/:boardId/drafts/:draftId/merge`, `POST /boards/:boardId/drafts/:draftId/reject`, `GET/POST /boards/:boardId/versions`, `GET/POST/PATCH/DELETE /boards/:boardId/comments`
- API Tokens & MCP: `GET/POST/DELETE /api-tokens`, `POST /mcp` (`/api/mcp`)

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
2. Attach a PostgreSQL database (recommended: **Neon** in Singapore `aws-ap-southeast-1`, or Railway Postgres) and set `DATABASE_URL` (Neon Pooled `-pooler` URL with `sslmode=verify-full`) plus optional `DIRECT_URL` (Neon Direct unpooled URL with `sslmode=verify-full` for startup migrations).
3. Configure service variables in Railway:

```env
DATABASE_URL=postgresql://<role>:<password>@<endpoint>-pooler.<region>.aws.neon.tech/neondb?sslmode=verify-full&channel_binding=require
DIRECT_URL=postgresql://<role>:<password>@<endpoint>.<region>.aws.neon.tech/neondb?sslmode=verify-full&channel_binding=require
VITE_CLERK_PUBLISHABLE_KEY=pk_live_xxx
CLERK_SECRET_KEY=sk_live_xxx
NEON_AI_GATEWAY_BASE_URL=https://br-your-branch-api.ai.c-5.ap-southeast-1.aws.neon.tech
NEON_AI_GATEWAY_TOKEN=nt_live_xxx
NEON_AI_TEXT_MODEL=gemini-3-flash
NEON_AI_IMAGE_MODEL=gemini-3-1-flash-image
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
NEON_AI_GATEWAY_BASE_URL=https://br-your-branch-api.ai.c-5.ap-southeast-1.aws.neon.tech
NEON_AI_GATEWAY_TOKEN=nt_live_xxx
NEON_AI_TEXT_MODEL=gemini-3-flash
NEON_AI_IMAGE_MODEL=gemini-3-1-flash-image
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
- Keep `CLERK_SECRET_KEY` and `NEON_AI_GATEWAY_TOKEN` out of Git.
- If you change the public domain, update Clerk allowed origins and `PUBLIC_APP_URL`. Set `VITE_API_ENDPOINT` only if the API is not served from the same domain as the frontend.
- The Dokploy compose file intentionally does not publish `ports`; route the `app` service through Dokploy Domains/Traefik on internal port `8787`.
- AI image generation uses Neon AI Gateway's native Gemini `generateContent` route for `gemini-*` image models (default `gemini-3-1-flash-image`) or `/v1/chat/completions` for non-Gemini image models.
- Large uploaded/generated media is currently stored in PostgreSQL as data URLs. For heavy production use, move media blobs to object storage.

## Troubleshooting

### Neon PostgreSQL connection & scale-to-zero notes

- **Pooled vs Direct URLs**: Set `DATABASE_URL` to Neon's **Pooled** (`-pooler`) connection string for runtime API traffic, and `DIRECT_URL` to Neon's **Direct** (unpooled) connection string for `bun run db:migrate`, `drizzle-kit`, and backups (`.github/workflows/db-backup.yml` and `scripts/db-backup.sh` prefer `DIRECT_URL` and fall back to `DATABASE_URL`).
- **SSL & channel binding**: Use `sslmode=verify-full` so `pg` (`node-postgres` v8.21+) verifies Neon's TLS certificate without emitting `sslmode=require` deprecation warnings. `channel_binding=require` was verified with Bun `1.2.4` and `pg@8.21.0`.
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
