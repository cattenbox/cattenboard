# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Project Overview

Infinite Whiteboard — a full-stack collaborative canvas app with rich text editing and AI generation. React 19 frontend + Hono/Bun backend + PostgreSQL.

## Commands

```bash
# Dev (run both in separate terminals)
bun run dev          # Vite frontend on http://localhost:5173
bun run server       # Hono API on http://localhost:8787

# Build & Production
bun run build        # TypeScript check + Vite build → /dist
bun run start        # Production server (serves built frontend + API)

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

**Monolithic repo** with frontend (`src/`) and backend (`server/`) sharing TypeScript types.

### Frontend (`src/`)
- **React 19** with **TanStack Router** (file-based routes in `src/routeTree.tsx`) and **TanStack Query** for server state
- **Konva/React Konva** for infinite canvas rendering (`src/features/board/`, `src/components/CanvasBoard.tsx`)
- **TipTap** rich text editor with extensions (`src/features/articles/`)
- **AppContext** (`src/AppContext.ts`) — large React Context holding global board state (shapes, viewport, selection, save status, undo/redo, tools)
- **Clerk** for authentication with protected routes
- **shadcn/ui** components in `src/components/ui/`, Tailwind CSS 4
- **i18n** — English/Chinese via `src/i18n.ts`
- Feature modules: `home/`, `board/`, `articles/`, `agents/`, `assets/`

### Backend (`server/`)
- **Hono** framework on **Bun** runtime
  - `server/index.ts` — process bootstrap only (env, Sentry, `Bun.serve`)
  - `server/app.ts` — the Hono app: global middleware, router mounting, static frontend
  - `server/routes/*.ts` — one router per domain (`billing`, `workspaces`, `agents`, `boards`, `articles`, `assets`, `public`); add new endpoints here
  - `server/lib/*.ts` — helpers shared by routers (auth scope, input validation, AI usage, OpenRouter, article/diagram parsing, shared service instances)
- **Drizzle ORM** with PostgreSQL (`server/db/schema.ts` for tables, `server/db/client.ts` for connection)
- Auth middleware verifies Clerk Bearer tokens
- AI endpoints stream responses via **OpenRouter** (`server/openRouterStream.ts`)
- Safety checks for prompt injection (`server/aiSafety.ts`)
- Billing/usage tracking (`server/billing.ts`)

### Database Schema (Drizzle, `server/db/schema.ts`)
Key tables: `workspaces`, `projects`, `boards` (JSONB snapshots), `articles` (TipTap JSON), `assets` (data URLs), `agents`, `userBilling`

### Path Alias
`@/*` maps to `./src/*` (configured in tsconfig and vite)

## Environment Variables

Copy `.env.example` to `.env`. Required: `DATABASE_URL`, `CLERK_SECRET_KEY`, `VITE_CLERK_PUBLISHABLE_KEY`, `OPENROUTER_API_KEY`.

## Key Patterns

- API hooks live in `src/hooks/` (e.g., `useGenerateBoardMutation`, `useAgentsQuery`)
- Board state is JSONB-serialized snapshots, not normalized rows
- Assets stored as data URLs in PostgreSQL (not object storage)
- Vite config splits chunks: auth, editor, canvas, react, query, ui, vendor
