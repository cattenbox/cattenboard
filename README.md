# Cattenbox

**An open-source infinite canvas where boards and long-form docs link to each other — and both your teammates and your AI agents can work on it.**

[**Try Cattenbox Free →**](https://cattenbox.com) *(10 free AI generations, no credit card)* · [**简体中文**](./README.zh-CN.md) · [**MCP for Claude Code / Codex / Cursor**](#let-your-ai-agents-draw-on-the-board-mcp) · [**Self-Hosting**](#self-hosting--local-development) · [**Issues & Feedback**](https://github.com/cattenbox/cattenboard/issues) *(Discord coming soon)*

<!-- Replace or supplement with the 30s MCP draft-diff / canvas-to-article demo GIF once recorded -->
![Cattenbox — Think on an infinite canvas. Write beside it.](./public/assets/cattenbox-og.png)

---

## Why Cattenbox?

Most of us think in two stages: sketch messy ideas on a whiteboard first, then write a structured document second — often with an AI tab open on the side. Across three separate tools, the visual map goes stale the moment writing starts.

**Cattenbox** (`cattenbox/cattenboard`) puts the infinite canvas, a Notion-like long-form editor, real-time multiplayer collaboration, and draft-reviewed AI agents inside one workspace:

- **Boards and long-form docs in one place**
  Drop article cards onto a board, embed live boards inside articles, and follow two-way links (with circular-reference protection). The TipTap v3 editor supports slash commands, Markdown import/export, tables, multi-column layouts, callouts, collapsible toggles, code blocks, and Mermaid previews.
- **Your AI agents can draw on the board — safely via drafts**
  Connect **Claude Code**, **Codex**, **Cursor**, or any MCP client (`14` tools + portable [Agent Skill](./skills/cattenbox-whiteboard/SKILL.md)). Agents never overwrite your live board by default: they draw in an isolated draft, auto-check geometry for overlaps or dangling connectors (`check_board_layout`), inspect a rendered PNG of their own work (`render_board_preview`), and submit a **green / amber / red visual diff** (`+` added / `~` modified / `-` deleted) for you to merge or reject — with version history and one-click rollback.
- **Built-in AI for the blank-page moment**
  Generate a board, article, or image from a single prompt (powered by Neon AI Gateway), cluster scattered sticky notes into themed frames, turn a selected paragraph into a diagram, or synthesize an entire board into a first-draft article.
- **Real-time multiplayer collaboration**
  Edit canvases and split-pane articles together over Yjs WebSockets with live cursors, viewport follow mode, pinned comments, offline buffering, per-person undo (undoing never reverts a teammate's edits), and role-based sharing links (`Owner`, `Editor`, `Commenter`, `Viewer`; free tier includes up to 3 concurrent editors per board).
- **Open-source & bilingual**
  MIT licensed, native English and 简体中文 UI with light and dark themes, plus board JSON / PNG / Mermaid import & export.

---

## Let Your AI Agents Draw on the Board (MCP)

Cattenbox exposes a Streamable HTTP MCP server at `/mcp` (also mounted at `/api/mcp`) so external coding and research agents (**Claude Code**, **Codex**, **Cursor**, **Orca**, and any MCP client) can read boards, propose diagrams or restructures in isolated drafts, self-verify layout and visual previews, and hand you a clean diff to review.

### Quick Setup (3 Steps)

1. Open **API & MCP Tokens** in Cattenbox ([cattenbox.com](https://cattenbox.com) or your self-hosted instance) and create a workspace API token (`cbx_...`). Tokens default to **Draft Protected** so external agents never mutate live boards directly (solo boards can optionally enable `Direct Write`).
2. Add the MCP server configuration to your client:

```json
{
  "mcpServers": {
    "cattenbox": {
      "url": "https://cattenbox.com/mcp",
      "headers": {
        "Authorization": "Bearer cbx_YOUR_API_TOKEN"
      }
    }
  }
}
```

*(Using a self-hosted instance? Replace `https://cattenbox.com/mcp` with `https://your-host/mcp`.)*

3. Install the official portable Agent Skill from [`skills/cattenbox-whiteboard/SKILL.md`](./skills/cattenbox-whiteboard/SKILL.md) into `.claude/skills/cattenbox-whiteboard/SKILL.md` (or click **Copy Agent Skill Guide** inside **API & MCP Tokens**). It walks agents through the review loop:

   `read_board` → `create_draft` → `update_draft` → `check_board_layout` → `render_board_preview` → `submit_draft` → you review the visual diff at `/boards/:boardId?draft=:draftId` and click **Merge**.

### Available MCP Tools (14)

**Workspace, Board & Article Tools (8)**

| Tool | Purpose |
| --- | --- |
| `search_workspace` | Search boards, articles, agents, and image assets (`{ query, projectId? }`). |
| `list_boards` | List boards in the active workspace (`{ projectId? }`). |
| `read_board` | Read board metadata, current `revision`, shape summary, and Mermaid representation (`{ boardId, boardOwnerId? }`). |
| `create_diagram_board` | Create a new `flowchart`, `sequence`, or `mindmap` board (`{ name, projectId?, diagramType, nodes, edges? }`). |
| `append_shapes_to_board` | Append validated shapes to an existing board; routes to an isolated draft unless solo `allow_direct_write` applies (`{ boardId, shapes, baseRevision? }`). |
| `list_articles` | List articles in the workspace (`{ projectId? }`). |
| `read_article` | Read full article content and HTML (`{ articleId }`). |
| `upsert_article` | Create or update an article from Markdown (`{ title, markdown, articleId?, boardId?, projectId? }`). |

**Draft Review, Layout Check & Visual Preview Tools (6)**

| Tool | Purpose |
| --- | --- |
| `create_draft` | Create an isolated draft on an existing board without touching the live canvas (`{ boardId, boardOwnerId?, title?, summary?, shapes?, articleDiffs? }`). |
| `update_draft` | Replace draft shapes or apply incremental `ops` (`addShapes`, `updateShapes`, `deleteShapeIds`) and/or `articleDiffs` (`{ boardId, draftId, ... }`). |
| `list_drafts` | List drafts on a board with status, actor provenance, `+N/~M/-K` summary, `layoutReport`, and `reviewUrl`. |
| `check_board_layout` | Deterministic geometry check returning `{ ok, issueCount, issues }` across overlaps, text overflow, frame bounds, dangling connectors, and aspect ratios with concrete numeric fix suggestions. |
| `render_board_preview` | Headless SVG → PNG rasterizer (`@resvg/resvg-js`, no Chromium required, zero external network I/O) returning an MCP `image/png` preview (`{ boardId, draftId?, frameId?, bbox?, theme? }`). |
| `submit_draft` | Run final layout check, mark the draft `ready_for_review`, notify online collaborators in real time, and return `{ draftId, status, reviewUrl, changeSummary, layoutReport }`. |

---

## Tech Stack

- **Frontend**: React 19, Vite 8, TanStack Router, TanStack Query, Tailwind CSS 4, shadcn/ui
- **Canvas & Realtime**: Konva + React Konva, Yjs (`yjs`, `y-protocols`, `y-indexeddb`, `fractional-indexing`)
- **Long-form Editor**: TipTap v3 (`@tiptap/extension-collaboration`, `@tiptap/extension-collaboration-caret`)
- **API & WebSocket Server**: Hono + Bun native WebSockets
- **Database**: PostgreSQL (Neon / Docker) + Drizzle ORM (with Row-Level Security defense-in-depth)
- **AI & Durable Workflows**: Neon AI Gateway, Trigger.dev v4 (with zero-key in-process local fallback), MCP Streamable HTTP, `@resvg/resvg-js`
- **Auth & Billing**: Clerk, Creem (optional)
- **Deployment**: Railway / Docker / Docker Compose / Dokploy

---

## Self-Hosting & Local Development

> **Upfront note on current self-hosting requirements:**
> Cattenbox currently requires a **Clerk** application (`VITE_CLERK_PUBLISHABLE_KEY` + `CLERK_SECRET_KEY`) for user/workspace authentication, and a **Neon AI Gateway** endpoint + token (`NEON_AI_GATEWAY_BASE_URL` + `NEON_AI_GATEWAY_TOKEN`) if you want built-in AI generation. Trigger.dev Cloud, S3 object storage, Resend email, and Creem billing are all **optional** (async AI jobs run automatically via the built-in local runner when `TRIGGER_SECRET_KEY` is unset). Making authentication pluggable for zero-Clerk self-hosting is on our roadmap.

### Prerequisites

- **Bun** (`1.4.5` pinned in `package.json` / Docker; `1.2+` works locally)
- **Docker** (for local PostgreSQL or container deployment)
- **Clerk** application keys
- **Neon AI Gateway** URL & token (optional if you only use manual canvas/docs/MCP without built-in AI generation)

### Local Quick Start

1. Clone the repository and install dependencies:

```bash
git clone https://github.com/cattenbox/cattenboard.git
cd cattenboard
bun install
```

2. Copy the environment template and fill in your Clerk (and optional Neon AI Gateway) keys:

```bash
cp .env.example .env
```

3. Start local PostgreSQL and run migrations:

```bash
docker compose up -d postgres
bun run db:migrate
```

4. Start the API/WebSocket server and Vite frontend in separate terminals:

```bash
bun run server
bun run dev
```

- Frontend: `http://localhost:5173`
- API & WebSocket server: `http://localhost:8787`

### Scripts

```bash
bun run dev                # Start Vite dev server (http://localhost:5173)
bun run server             # Start Hono API + WebSocket server (http://localhost:8787)
bun run build              # Type-check and build frontend into dist/
bun run start              # Start production Hono server
bun test                   # Run unit & integration test suite
bun run test:e2e           # Run Playwright end-to-end tests
bun run db:generate        # Generate Drizzle SQL migrations
bun run db:migrate         # Apply pending Drizzle migrations
bun run db:studio          # Open Drizzle Studio
bun run stats:attribution  # Print ?ref= channel signup & activation funnel table
```

### Environment Variables

| Variable | Required | Used by | Description |
| --- | --- | --- | --- |
| `VITE_CLERK_PUBLISHABLE_KEY` | Yes | Frontend build | Clerk publishable key. |
| `CLERK_SECRET_KEY` | Yes | API runtime | Clerk secret key for JWT verification. |
| `DATABASE_URL` | Yes | API runtime | PostgreSQL connection string. On Neon, use the **Pooled** (`-pooler`) URL with `sslmode=verify-full`. |
| `DIRECT_URL` | No | Migrations & backups | Direct (unpooled) PostgreSQL URL used by `db:migrate`, Drizzle Kit, and backup scripts. Falls back to `DATABASE_URL` when unset. |
| `VITE_API_ENDPOINT` | Local dev only | Frontend build | API base URL when frontend and API run on different origins (`http://localhost:8787` locally). Leave unset in single-service production. |
| `NEON_AI_GATEWAY_BASE_URL` | For built-in AI | API + Trigger worker | Neon AI Gateway base URL (`https://br-<branch>-api.ai.<cell>.<region>.aws.neon.tech`). |
| `NEON_AI_GATEWAY_TOKEN` | For built-in AI | API + Trigger worker | Neon AI Gateway Bearer token (`nt_live_...`). |
| `NEON_AI_TEXT_MODEL` | No | API + Trigger worker | Text model slug on Neon AI Gateway (default `gemini-3-flash`). |
| `NEON_AI_IMAGE_MODEL` | No | API + Trigger worker | Image model slug on Neon AI Gateway (default `gemini-3-1-flash-image`). |
| `PUBLIC_SITE_URL` | No | API runtime (SEO) | Canonical public site URL for Open Graph images, `canonical` links, `sitemap.xml`, and `robots.txt` (e.g. `https://cattenbox.com`). |
| `PUBLIC_APP_URL` | No | API runtime | Public app base URL for CORS allowlisting, email invite links, and MCP draft review URLs. |
| `VITE_DISCORD_INVITE_URL` | No | Frontend build | Optional `https://discord.gg/...` community link displayed in the landing page footer when set. |
| `ADMIN_STATS_TOKEN` | No | API runtime | Optional Bearer secret authorizing `GET /api/attribution/summary` (`?ref=` funnel stats). |
| `ADMIN_USER_IDS` | No | API runtime | Optional comma-separated Clerk `user_...` IDs allowed to query `GET /api/attribution/summary`. |
| `SERVER_PORT` | No | API runtime | HTTP/WebSocket port (default `8787`; Railway sets `PORT` automatically). |
| `TRUSTED_PROXY_HOPS` | No | API runtime | Reverse-proxy hop count for rate-limit IP & WebSocket origin headers (`1` for Railway / Dokploy Traefik). |
| `TRIGGER_SECRET_KEY` | No | API runtime | Optional Trigger.dev v4 key. When unset, all 6 async AI workflows run via the built-in local fallback. |
| `TRIGGER_INTERNAL_WEBHOOK_SECRET` | With Trigger | API + Trigger worker | Shared HMAC-SHA256 secret (`>= 16` chars) signing `/api/internal/ai-jobs/*` callbacks. |
| `INTERNAL_CALLBACK_BASE_URL` | With Trigger | Trigger worker | Public base URL for Trigger.dev worker callbacks to the Hono API. |

Do not commit `.env`. See [`.env.example`](./.env.example) for all optional S3, Resend, Creem, Sentry, and DB pool settings.

---

## API Overview

The server mounts JSON endpoints under `/api/*` (with backward-compatible root aliases) and serves the built SPA + SEO routes (`GET /`, `GET /public/articles/:shareId`, `GET /public/boards/:shareId`, `GET /sitemap.xml`, `GET /robots.txt`) when `dist/index.html` is present.

- **Public**: `GET /health` (`/api/health`), `GET /sitemap.xml`, `GET /robots.txt`, `GET /public-boards/:shareId`, `GET /public-articles/:shareId`, `POST /api/attribution/visit`
- **Boards & Built-in AI**: `GET/PUT/DELETE /api/boards`, `POST /api/boards/generate-content`, `POST /api/boards/ai-cluster`, `POST /api/boards/ai-synthesize-article`, `POST /api/ai-jobs/*`
- **Articles & Built-in AI**: `GET/PUT/DELETE /api/articles`, `POST /api/articles/optimize-selection`, `POST /api/articles/generate-document`, `POST /api/articles/generate-content`, `POST /api/articles/ai-selection-to-diagram`
- **Assets & Board Files**: `GET/POST/DELETE /api/assets`, `POST /api/assets/generate-image`, `POST/GET /api/board-files`
- **Realtime Collaboration & Sharing**: `POST /api/boards/:boardId/ws-ticket`, `WS /api/ws/boards/:boardId`, `GET/POST/PATCH/DELETE /api/boards/:boardId/collaborators`, `PUT/POST /api/boards/:boardId/share-links`, `GET /api/boards/shared-with-me`
- **Drafts, Versions & Comments**: `GET/POST /api/boards/:boardId/drafts`, `GET/PATCH/DELETE /api/boards/:boardId/drafts/:draftId`, `POST /api/boards/:boardId/drafts/:draftId/merge`, `POST /api/boards/:boardId/drafts/:draftId/reject`, `GET/POST /api/boards/:boardId/versions`, `GET/POST/PATCH/DELETE /api/boards/:boardId/comments`
- **MCP & Attribution**: `GET/POST/DELETE /api/api-tokens`, `POST /mcp` (`/api/mcp`), `POST /api/attribution/identify`, `GET /api/attribution/summary`

---

## Deployment

### Railway (Recommended Single-Service Setup)

This repository includes [`.railway/railway.ts`](./.railway/railway.ts) and a two-stage [`Dockerfile`](./Dockerfile) so a **single Railway service** builds the Vite SPA (`dist/`), runs Drizzle PostgreSQL migrations on startup (`scripts/start.sh`), and serves the frontend, `/api/*`, `/mcp`, and WebSockets from one origin:

1. Connect `cattenbox/cattenboard` to a Railway service (or apply `.railway/railway.ts` via `railway config apply`).
2. Attach PostgreSQL (recommended: **Neon** with Pooled `DATABASE_URL` + Direct `DIRECT_URL`, or Railway Postgres).
3. Set service variables:

```env
DATABASE_URL=postgresql://<role>:<password>@<endpoint>-pooler.<region>.aws.neon.tech/neondb?sslmode=verify-full&channel_binding=require
DIRECT_URL=postgresql://<role>:<password>@<endpoint>.<region>.aws.neon.tech/neondb?sslmode=verify-full&channel_binding=require
PUBLIC_SITE_URL=https://cattenbox.com
PUBLIC_APP_URL=https://cattenbox.com
VITE_CLERK_PUBLISHABLE_KEY=pk_live_xxx
CLERK_SECRET_KEY=sk_live_xxx
NEON_AI_GATEWAY_BASE_URL=https://br-your-branch-api.ai.c-5.ap-southeast-1.aws.neon.tech
NEON_AI_GATEWAY_TOKEN=nt_live_xxx
NEON_AI_TEXT_MODEL=gemini-3-flash
NEON_AI_IMAGE_MODEL=gemini-3-1-flash-image
TRUSTED_PROXY_HOPS=1
```

4. Leave `VITE_API_ENDPOINT` and `CORS_ORIGINS` unset so the SPA talks to same-origin `/api/*` automatically.
5. Add your custom domain in Railway and in Clerk's allowed origins.

### Docker Compose / Dokploy

- Local PostgreSQL only: `docker compose up -d postgres`
- Full production container stack (used by Dokploy): [`docker-compose.dokploy.yml`](./docker-compose.dokploy.yml)

```bash
docker compose -f docker-compose.dokploy.yml up -d --build
```

In Dokploy, point a Docker Compose project at `docker-compose.dokploy.yml`, configure your `DATABASE_URL`, `PUBLIC_SITE_URL`, `VITE_CLERK_PUBLISHABLE_KEY`, `CLERK_SECRET_KEY`, and `NEON_AI_GATEWAY_*` variables, and route your domain to internal port `8787`. Remember to rebuild whenever `VITE_*` build-time variables change.

### Neon PostgreSQL Notes

- Use Neon's **Pooled** (`-pooler`) URL for `DATABASE_URL` and **Direct** URL for `DIRECT_URL` (`sslmode=verify-full`).
- Run migrations and API traffic as the table owner role (e.g. `neondb_owner`). Non-`FORCE` Row-Level Security is enabled across all tables as defense-in-depth.
- Do not schedule periodic keepalive queries against Neon — `DB_CONNECT_TIMEOUT_MS` (`10000` ms) and `scripts/start.sh` migration retries handle Neon scale-to-zero wakeups cleanly.

---

## License

MIT. See [LICENSE](./LICENSE).
