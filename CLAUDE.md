# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Project Overview

Cattenbox (`cattenbox/cattenboard`) — a full-stack real-time collaborative infinite canvas and long-form writing workspace with 4-tier permissions, built-in AI generation (Neon AI Gateway), isolated AI/MCP Drafts with Visual Diff merge, and a 14-tool MCP server. React 19 frontend + Hono/Bun backend + Bun native WebSockets (Yjs CRDT) + PostgreSQL.

## Commands

```bash
# Dev (run both in separate terminals)
bun run dev          # Vite frontend on http://localhost:5173
bun run server       # Hono API + WS server on http://localhost:8787

# Build & Production
bun run build        # TypeScript check + Vite build → /dist
bun run start        # Production server (serves built frontend + API + WS)

# Database
bun run db:generate  # Generate Drizzle migrations from schema changes
bun run db:migrate   # Apply pending migrations
bun run db:studio    # Open Drizzle Studio UI

# Tests (Bun native test runner)
bun test             # Run all tests in /tests
bun test tests/billing.test.ts  # Run a single test file

# Type checking
bunx tsc --noEmit

# Local PostgreSQL
docker compose up -d
```

## Architecture

**Monolithic repo** with frontend (`src/`), backend (`server/`), shared contracts (`shared/`), and portable Agent Skills (`skills/`).

### Frontend (`src/`)
- **React 19** with **TanStack Router** (routes in `src/routeTree.tsx`, including `/boards/$boardId`, `/share/$shareToken`, and `?draft=:draftId` review deep links) and **TanStack Query** for server state
- **Konva/React Konva** for infinite canvas rendering (`src/features/board/`, `src/components/CanvasBoard.tsx`)
- **TipTap v3** rich text editor (`src/features/articles/`) with `@tiptap/extension-collaboration` & `@tiptap/extension-collaboration-caret` for split-pane multiplayer editing
- **Realtime Collaboration & AI Harness UI** (`src/features/collaboration/`, `src/components/collaboration/`):
  - `BoardCollaborationStore` (Yjs `Y.Map` shapes, fractional indexing, personal-scoped `Y.UndoManager`, 40ms Awareness drag throttling, IndexedDB offline buffering) + `BunWebSocketProvider`
  - Presence & RBAC UI: `CollaboratorsAvatarStack`, `RemoteCursorsOverlay`, `ViewportFollowBanner`, `ConnectionStatusPill`, `ReadonlySeatBanner`, `UnsyncedRecoveryDialog`, `CollaborationShareModal`
  - Visual Diff & Provenance UI: `CanvasDiffOverlay` (3-color `+`/`~`/`-` diff + 3-way conflict resolution), `DraftReviewDrawer`, `DraftReviewBanner`, `ArticleDiffView`, `VersionHistoryDrawer` (`human` / `ai_builtin` / `mcp_agent` provenance badges)
  - `src/components/ApiTokensModal.tsx` — API & MCP token management (`allowDirectWrite` policy toggle), MCP JSON config snippet, and one-click **Agent Skill & Verify-Fix Harness** setup copy
- **AppContext** (`src/AppContext.ts`) — React Context holding global board state (shapes, viewport, selection, save status, undo/redo, tools)
- **Clerk** for authentication with protected routes; **shadcn/ui** components in `src/components/ui/`, Tailwind CSS 4, `DESIGN.md` tokens
- **i18n** — 100% English/Chinese parity via `src/i18n.ts`
- Feature modules: `home/`, `board/`, `articles/`, `agents/`, `assets/`, `collaboration/`

### Backend (`server/`)
- **Hono** framework + **Bun native WebSockets** on **Bun** runtime:
  - `server/index.ts` — process bootstrap (env, Sentry, `Bun.serve` with WebSocket upgrade handler)
  - `server/app.ts` — Hono app: global middleware, `/api/*` + backward-compatible root router mounting, static SPA serving & OG meta injection
  - `server/routes/*.ts` — domain routers: `billing`, `workspaces`, `agents`, `collaboration`, `boards`, `articles`, `public`, `assets`, `boardFiles`, `apiTokens`, `mcp`, `unfurl`, `boardVersions`, `boardComments`, `boardDrafts`, `aiJobs`, `internalAiJobs`
  - `server/aiJobs.ts` & `server/jobs/*.ts` — Durable AI Job state machine (`ai_jobs`), Trigger.dev v4 `TriggerJobDispatcher`, HMAC-SHA256 internal callback verification (`internalAuth.ts`), and zero-key in-process `LocalAsyncJobDispatcher` + `localRunners.ts` fallback
  - `trigger/` — Trigger.dev v4 Durable Worker tasks (`trigger.config.ts`, `tsconfig.trigger.json`, `trigger/queues.ts`, `trigger/streams.ts`, `trigger/tasks/llmSubtasks.ts`, 6 parent workflow tasks, `trigger/lib/{workflowCore,layoutAutoFix,aiGatewayClient,internalApi}.ts`)
  - `server/collaboration/*.ts` — Phase 1 real-time Yjs engine: `wsServer.ts` (one-time WS tickets, Origin checks, 25s heartbeat), `roomManager.ts` (multiplexed `0x00`–`0x03` frames, server-side RBAC write enforcement, Free 3-seat deduplicated editor admission & read-only overflow, `draft_event` & `comment_event` broadcasts), `roomBus.ts`, `yjsPersistence.ts` (lazy migration, throttled compaction, legacy snapshot projection)
  - `server/boardAccess.ts` & `server/boardDrafts.ts` — 4-tier RBAC (`owner` / `editor` / `commenter` / `viewer`) and Draft lifecycle service
  - `server/lib/*.ts` — shared helpers (`auth`, `apiTokens`, `draftPolicy`, `draftMerge`, `boardLayoutCheck`, `boardSvgRenderer`, `canvasAi`, `mermaidBoard`, `articleContent`, `neonAiGateway`, `aiUsage`, `linkSafety`, `emailNotifier`, `validation`)
- **Drizzle ORM** with PostgreSQL (`server/db/schema.ts` for tables, `server/db/client.ts` for connection)
- Auth middleware verifies Clerk Bearer tokens (`org_role` v1/v2) and workspace `cbx_...` API tokens
- AI endpoints stream responses via **Neon AI Gateway** (`server/aiGatewayStream.ts`, `server/lib/neonAiGateway.ts`) with prompt injection safety (`server/aiSafety.ts`) and Creem billing/entitlements (`server/billing.ts`)

### MCP Server (14 Tools) & Official Agent Skill (Phase 3)
- **Endpoint**: Streamable HTTP at `/mcp` and `/api/mcp` (`server/routes/mcp.ts`), authenticated with workspace API tokens (`Bearer cbx_...`).
- **8 Workspace / Board / Article Tools**: `search_workspace`, `list_boards`, `read_board`, `create_diagram_board`, `append_shapes_to_board` (routes to Draft by default unless solo `allow_direct_write`), `list_articles`, `read_article`, `upsert_article`.
- **6 Phase 3 AI Harness Tools**:
  - `create_draft`, `update_draft` (full replacement or incremental `ops: { addShapes, updateShapes, deleteShapeIds }` + `articleDiffs`), `list_drafts` (canonical statuses: `active`, `editing`, `ready_for_review`, `changes_requested`, `merged`, `discarded`, with optional aliases `pending_review` and `rejected`)
  - `check_board_layout` (`server/lib/boardLayoutCheck.ts`) — deterministic geometry checks (`node_overlap`, `text_overflow`, `frame_out_of_bounds`, `dangling_connector`, `extreme_aspect_ratio`) with numeric `suggestion` payloads
  - `render_board_preview` (`server/lib/boardSvgRenderer.ts` + `@resvg/resvg-js`) — zero-Chromium, zero-network-I/O (SSRF-safe) SVG → PNG rasterizer returning MCP `image/png` (`<= 1280x800`)
  - `submit_draft` — final layout check, transitions to `ready_for_review`, broadcasts `draft_event`, returns `{ draftId, status: 'ready_for_review', reviewUrl, changeSummary, layoutReport }` (`/boards/:boardId?draft=:draftId`)
- **Official Agent Skill**: `skills/cattenbox-whiteboard/SKILL.md` — portable skill teaching external agents (Claude Code, Codex, Cursor, Orca) the mandatory `read_board` → `create_draft` → `update_draft` → `check_board_layout` → `render_board_preview` → `submit_draft` loop.

### Database Schema (Drizzle, `server/db/schema.ts`)
Key tables:
- Core: `workspaces`, `projects`, `boards` (JSONB snapshots + optimistic `revision`), `articles` (TipTap JSON + HTML), `assets`, `board_files` (bytea/S3), `agents`, `user_billing`, `billing_checkouts`
- Multiplayer & RBAC (Phase 1): `board_yjs_docs`, `board_yjs_updates`, `board_members`, `board_share_links`, `board_comments`
- AI Harness & Provenance (Phase 2/3): `board_drafts`, `board_versions` (`actorType`, `actorName`, `changeSummary`, `sourceDraftId`), `api_tokens` (`allowDirectWrite`)
- Durable AI Workflows (Trigger.dev v4): `ai_jobs` (idempotency keys, step progress, Waitpoint token & revision loops, CAS credit refund ledger)

### Path Alias
`@/*` maps to `./src/*` (configured in tsconfig and vite).

## Environment Variables

Copy `.env.example` to `.env`. Required: `DATABASE_URL`, `CLERK_SECRET_KEY`, `VITE_CLERK_PUBLISHABLE_KEY`, `NEON_AI_GATEWAY_BASE_URL`, `NEON_AI_GATEWAY_TOKEN` (optional model overrides: `NEON_AI_TEXT_MODEL`, `NEON_AI_IMAGE_MODEL`).
Optional Trigger.dev v4 Durable Worker variables: `TRIGGER_PROJECT_REF` (`proj_soxkusdbwzervhwmumtb`), `TRIGGER_SECRET_KEY`, `TRIGGER_INTERNAL_WEBHOOK_SECRET`, `INTERNAL_CALLBACK_BASE_URL`, `TRIGGER_API_URL`. When `TRIGGER_SECRET_KEY` is unset, `createApp()` automatically wires `LocalAsyncJobDispatcher` + `registerAllLocalJobRunners` so async AI jobs, Waitpoint draft revisions, and refunds run identically in-process with zero Trigger keys.

## Key Patterns

- Shared cross-stack types & collaboration/draft contracts live in `shared/collaboration.ts`
- API hooks live in `src/hooks/` (e.g., `useGenerateBoardMutation`, `useAgentsQuery`)
- Cloud boards sync via Yjs (`board_yjs_docs`/`board_yjs_updates`) and project snapshots back to `boards.snapshot`; local unsigned-in mode runs pure in-memory Yjs
- External MCP writes and multi-user built-in AI edits isolate into `board_drafts` and merge atomically into the live `Y.Doc` in one transaction
- Vite config splits chunks: auth, editor, canvas, react, query, ui, vendor
