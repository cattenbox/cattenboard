# Board Sharing (Read-only Public Link) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Let a board owner publish a read-only public link to a board (always showing the latest snapshot), optionally letting visitors read articles referenced on the board, with link disable/re-enable and link reset.

**Architecture:** Three nullable columns on `boards` hold share state (mirroring `articles.publicShareId`). Pure share-state transitions and access checks live in `server/publicBoards.ts` and are unit tested; Hono routes in `server/index.ts` call them. Frontend adds a `readOnly` mode to `CanvasBoard`, a `ShareBoardModal` opened from the existing Topbar share button, and a public `/public/boards/$shareId` route rendering `PublicBoardView`.

**Tech Stack:** Bun, Hono, Drizzle ORM (PostgreSQL), React 19, TanStack Router + Query, Konva / react-konva, Tailwind 4, `bun:test`.

**Spec:** `docs/superpowers/specs/2026-10-25-board-sharing-design.md`

## Global Constraints

- Share id format: `board_` + 32 lowercase hex chars, validated by `/^board_[a-f0-9]{32}$/`.
- "Shared" ⇔ `public_share_id IS NOT NULL AND shared_at IS NOT NULL`.
- Disabling share sets `shared_at = null` and keeps `public_share_id`; re-enabling reuses it.
- Reset replaces `public_share_id`; shared state and article toggle are unchanged.
- Every public "not accessible" case returns the same body: `{ error: 'Not found' }` with status 404.
- Shared-article readable only if: board shared AND `share_includes_articles` AND article id is referenced by a `type: 'article'` shape in the board snapshot AND `articles.userId = boards.userId`.
- Public endpoints rate-limited: `rateLimit({ windowMs: 60_000, max: 60 })` on `/public-boards/*`.
- All new UI copy goes into `src/i18n.ts` for both `en` and `zh` (the `Messages` type is `(typeof messages)[Language]`, so both must have identical keys).
- Out of scope: iframe embed, edit-permission links, link expiry, view analytics, board thumbnails.
- Commit messages end with `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.

## Deviations from spec (decided while planning)

1. **Share status endpoint.** The spec said `GET /boards/:boardId` would carry share fields. Boards reach the editor through several paths (home list passes a snapshot directly to `onOpenBoard`), so the editor never re-fetches `GET /boards/:boardId`. Instead the modal fetches `GET /boards/:boardId/share` on open.
2. **No endpoint integration tests.** The repo has no DB test harness (all tests are pure unit tests). Endpoint behaviour is covered by unit-testing the pure transition/access functions the routes call, plus a manual `curl` checklist in Task 9.
3. **Modal, not shadcn Dialog.** `src/components/ui` has no `dialog`/`switch`. The modal follows the existing custom pattern (`modalBackdropClassName`/`modalPanelClassName` from `homeStyles`, as in `ArticleInsertModal`) and a small inline switch button.
4. **Save before share.** A board that was never saved has no DB row. Enabling share first saves the board (via `saveBoardMutation.mutateAsync`) and then calls the share endpoint.

## File Structure

| File | Action | Responsibility |
|---|---|---|
| `server/publicBoards.ts` | Create | Pure: id creation/validation, path builder, share-state transitions, snapshot article extraction, article access check |
| `server/publicBoards.test.ts` | Create | Unit tests for the above |
| `server/db/schema.ts` | Modify | Add 3 columns + unique index to `boards` |
| `drizzle/0011_*.sql` | Generate | Migration |
| `server/index.ts` | Modify | Owner share routes, public board routes, meta route, rate limit |
| `functions/public/boards/[shareId].ts` | Create | Cloudflare Pages OG injection for crawlers |
| `src/i18n.ts` | Modify | New strings (en + zh) |
| `src/features/board/canvasGeometry.ts` | Modify | `getFitViewport()` pure helper |
| `tests/canvasFitViewport.test.ts` | Create | Tests for `getFitViewport` |
| `src/features/board/types.ts` | Modify | `readOnly?: boolean` on `CanvasBoardProps` |
| `src/features/board/components/CanvasBoard.tsx` | Modify | Honour `readOnly` |
| `src/hooks/useBoardShare.ts` | Create | `useBoardShareQuery`, `useBoardShareMutation`, `useResetBoardShareMutation` |
| `src/components/ShareBoardModal.tsx` | Create | Owner share UI |
| `src/components/Topbar.tsx` | Modify | `onShare` prop wired to the existing share button |
| `src/AppContext.ts`, `src/App.tsx`, `src/routeTree.tsx` | Modify | Modal state, wiring, public route |
| `src/features/board/components/PublicBoardView.tsx` | Create | Public read-only page + article sheet |
| `tests/publicBoardView.test.ts` | Create | Layout-class test (matches `tests/publicArticleView.test.ts` style) |

---

### Task 1: Pure share helpers (`server/publicBoards.ts`)

**Files:**
- Create: `server/publicBoards.ts`
- Test: `server/publicBoards.test.ts`

**Interfaces:**
- Produces (used by Task 3, 4):
  ```ts
  export type BoardShareState = { publicShareId: string | null; sharedAt: Date | null; shareIncludesArticles: boolean };
  export type SerializedBoardShare = { publicShareId: string | null; sharedAt: string | null; shareIncludesArticles: boolean; publicPath: string | null };
  export function createBoardShareId(): string;
  export function isBoardShareId(value: string): boolean;
  export function buildPublicBoardPath(shareId: string): string;
  export function isBoardShared(state: BoardShareState): boolean;
  export function applyShareToggle(current: BoardShareState, input: { enabled: boolean; includeArticles?: boolean }, now: Date, createId?: () => string): BoardShareState;
  export function applyShareReset(current: BoardShareState, createId?: () => string): BoardShareState;
  export function serializeBoardShare(state: BoardShareState): SerializedBoardShare;
  export function extractArticleIds(snapshot: unknown): Set<string>;
  export function canReadSharedArticle(board: BoardShareState & { snapshot: unknown }, articleId: string): boolean;
  ```

- [ ] **Step 1: Write the failing tests**

Create `server/publicBoards.test.ts`:

```ts
import { describe, expect, test } from 'bun:test';
import {
  applyShareReset,
  applyShareToggle,
  buildPublicBoardPath,
  canReadSharedArticle,
  createBoardShareId,
  extractArticleIds,
  isBoardShareId,
  isBoardShared,
  serializeBoardShare,
  type BoardShareState,
} from './publicBoards';

const unshared: BoardShareState = { publicShareId: null, sharedAt: null, shareIncludesArticles: false };
const now = new Date('2026-10-25T00:00:00.000Z');
const fixedId = () => 'board_' + 'a'.repeat(32);

describe('board share ids', () => {
  test('creates ids that pass validation', () => {
    const id = createBoardShareId();
    expect(id).toMatch(/^board_[a-f0-9]{32}$/);
    expect(isBoardShareId(id)).toBe(true);
  });

  test('rejects malformed ids', () => {
    expect(isBoardShareId('board_123')).toBe(false);
    expect(isBoardShareId('article_' + 'a'.repeat(32))).toBe(false);
    expect(isBoardShareId('board_' + 'A'.repeat(32))).toBe(false);
  });

  test('builds encoded public paths', () => {
    expect(buildPublicBoardPath('board_id with space')).toBe('/public/boards/board_id%20with%20space');
  });
});

describe('applyShareToggle', () => {
  test('enabling an unshared board creates an id and sets sharedAt', () => {
    const next = applyShareToggle(unshared, { enabled: true }, now, fixedId);
    expect(next).toEqual({ publicShareId: fixedId(), sharedAt: now, shareIncludesArticles: false });
    expect(isBoardShared(next)).toBe(true);
  });

  test('disabling keeps the id but clears sharedAt', () => {
    const shared = applyShareToggle(unshared, { enabled: true }, now, fixedId);
    const next = applyShareToggle(shared, { enabled: false }, now);
    expect(next.publicShareId).toBe(fixedId());
    expect(next.sharedAt).toBeNull();
    expect(isBoardShared(next)).toBe(false);
  });

  test('re-enabling reuses the previous id', () => {
    const disabled: BoardShareState = { publicShareId: fixedId(), sharedAt: null, shareIncludesArticles: true };
    const next = applyShareToggle(disabled, { enabled: true }, now, () => 'board_' + 'b'.repeat(32));
    expect(next.publicShareId).toBe(fixedId());
    expect(next.shareIncludesArticles).toBe(true);
  });

  test('enabling an already shared board keeps the original sharedAt', () => {
    const earlier = new Date('2026-01-01T00:00:00.000Z');
    const shared: BoardShareState = { publicShareId: fixedId(), sharedAt: earlier, shareIncludesArticles: false };
    expect(applyShareToggle(shared, { enabled: true }, now).sharedAt).toBe(earlier);
  });

  test('includeArticles updates only when provided', () => {
    const shared: BoardShareState = { publicShareId: fixedId(), sharedAt: now, shareIncludesArticles: false };
    expect(applyShareToggle(shared, { enabled: true, includeArticles: true }, now).shareIncludesArticles).toBe(true);
    expect(applyShareToggle({ ...shared, shareIncludesArticles: true }, { enabled: true }, now).shareIncludesArticles).toBe(true);
  });
});

describe('applyShareReset', () => {
  test('replaces the id and preserves the rest', () => {
    const shared: BoardShareState = { publicShareId: fixedId(), sharedAt: now, shareIncludesArticles: true };
    const next = applyShareReset(shared, () => 'board_' + 'c'.repeat(32));
    expect(next).toEqual({ publicShareId: 'board_' + 'c'.repeat(32), sharedAt: now, shareIncludesArticles: true });
  });
});

describe('serializeBoardShare', () => {
  test('returns a path only when shared', () => {
    const shared: BoardShareState = { publicShareId: fixedId(), sharedAt: now, shareIncludesArticles: false };
    expect(serializeBoardShare(shared)).toEqual({
      publicShareId: fixedId(),
      sharedAt: now.toISOString(),
      shareIncludesArticles: false,
      publicPath: `/public/boards/${fixedId()}`,
    });
    expect(serializeBoardShare({ ...shared, sharedAt: null }).publicPath).toBeNull();
  });
});

describe('extractArticleIds', () => {
  test('collects unique article ids from article shapes only', () => {
    const snapshot = {
      shapes: [
        { id: '1', type: 'article', articleId: 'a1' },
        { id: '2', type: 'article', articleId: 'a1' },
        { id: '3', type: 'article', articleId: 'a2' },
        { id: '4', type: 'sticky', articleId: 'not-an-article' },
        { id: '5', type: 'article' },
        { id: '6', type: 'article', articleId: 42 },
        null,
      ],
    };
    expect([...extractArticleIds(snapshot)].sort()).toEqual(['a1', 'a2']);
  });

  test('tolerates malformed snapshots', () => {
    expect(extractArticleIds(null).size).toBe(0);
    expect(extractArticleIds({}).size).toBe(0);
    expect(extractArticleIds({ shapes: 'nope' }).size).toBe(0);
  });
});

describe('canReadSharedArticle', () => {
  const snapshot = { shapes: [{ id: '1', type: 'article', articleId: 'a1' }] };
  const readable = { publicShareId: fixedId(), sharedAt: now, shareIncludesArticles: true, snapshot };

  test('allows referenced articles on a shared board with the toggle on', () => {
    expect(canReadSharedArticle(readable, 'a1')).toBe(true);
  });

  test('denies when the board is not shared', () => {
    expect(canReadSharedArticle({ ...readable, sharedAt: null }, 'a1')).toBe(false);
  });

  test('denies when the article toggle is off', () => {
    expect(canReadSharedArticle({ ...readable, shareIncludesArticles: false }, 'a1')).toBe(false);
  });

  test('denies articles not referenced by the snapshot', () => {
    expect(canReadSharedArticle(readable, 'a2')).toBe(false);
  });
});
```

- [ ] **Step 2: Run tests to verify they fail**

Run: `bun test server/publicBoards.test.ts`
Expected: FAIL — `Cannot find module './publicBoards'`.

- [ ] **Step 3: Implement `server/publicBoards.ts`**

```ts
import { randomUUID } from 'node:crypto';

export type BoardShareState = {
  publicShareId: string | null;
  sharedAt: Date | null;
  shareIncludesArticles: boolean;
};

export type SerializedBoardShare = {
  publicShareId: string | null;
  sharedAt: string | null;
  shareIncludesArticles: boolean;
  publicPath: string | null;
};

const BOARD_SHARE_ID_PATTERN = /^board_[a-f0-9]{32}$/;

export function createBoardShareId() {
  return `board_${randomUUID().replace(/-/g, '')}`;
}

export function isBoardShareId(value: string) {
  return BOARD_SHARE_ID_PATTERN.test(value);
}

export function buildPublicBoardPath(shareId: string) {
  return `/public/boards/${encodeURIComponent(shareId)}`;
}

export function isBoardShared(state: BoardShareState) {
  return Boolean(state.publicShareId && state.sharedAt);
}

export function applyShareToggle(
  current: BoardShareState,
  input: { enabled: boolean; includeArticles?: boolean },
  now: Date,
  createId: () => string = createBoardShareId,
): BoardShareState {
  const shareIncludesArticles = input.includeArticles ?? current.shareIncludesArticles;

  if (!input.enabled) {
    return { publicShareId: current.publicShareId, sharedAt: null, shareIncludesArticles };
  }

  return {
    publicShareId: current.publicShareId ?? createId(),
    sharedAt: current.sharedAt ?? now,
    shareIncludesArticles,
  };
}

export function applyShareReset(current: BoardShareState, createId: () => string = createBoardShareId): BoardShareState {
  return { ...current, publicShareId: createId() };
}

export function serializeBoardShare(state: BoardShareState): SerializedBoardShare {
  return {
    publicShareId: state.publicShareId,
    sharedAt: state.sharedAt ? state.sharedAt.toISOString() : null,
    shareIncludesArticles: state.shareIncludesArticles,
    publicPath: isBoardShared(state) && state.publicShareId ? buildPublicBoardPath(state.publicShareId) : null,
  };
}

export function extractArticleIds(snapshot: unknown): Set<string> {
  const ids = new Set<string>();
  const shapes = (snapshot as { shapes?: unknown } | null)?.shapes;
  if (!Array.isArray(shapes)) return ids;

  for (const shape of shapes) {
    if (!shape || typeof shape !== 'object') continue;
    const { type, articleId } = shape as { type?: unknown; articleId?: unknown };
    if (type === 'article' && typeof articleId === 'string' && articleId) ids.add(articleId);
  }
  return ids;
}

export function canReadSharedArticle(board: BoardShareState & { snapshot: unknown }, articleId: string) {
  return isBoardShared(board) && board.shareIncludesArticles && extractArticleIds(board.snapshot).has(articleId);
}
```

- [ ] **Step 4: Run tests to verify they pass**

Run: `bun test server/publicBoards.test.ts`
Expected: all tests PASS.

- [ ] **Step 5: Commit**

```bash
git add server/publicBoards.ts server/publicBoards.test.ts
git commit -m "feat(share): add pure board share helpers

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 2: Schema columns and migration

**Files:**
- Modify: `server/db/schema.ts:33-49` (the `boards` table)
- Generate: `drizzle/0011_<generated-name>.sql` and `drizzle/meta/*`

**Interfaces:**
- Produces: `boards.publicShareId` (text|null), `boards.sharedAt` (Date|null), `boards.shareIncludesArticles` (boolean) — consumed by Tasks 3–4.

- [ ] **Step 1: Edit the `boards` table**

In `server/db/schema.ts`, change the `boards` definition to:

```ts
export const boards = pgTable(
  'boards',
  {
    userId: text('user_id').notNull(),
    workspaceId: text('workspace_id').notNull().default('default'),
    projectId: text('project_id').notNull().default('default'),
    boardId: text('board_id').notNull().default('default'),
    name: text('name').notNull(),
    snapshot: jsonb('snapshot').notNull(),
    publicShareId: text('public_share_id'),
    sharedAt: timestamp('shared_at', { withTimezone: true }),
    shareIncludesArticles: boolean('share_includes_articles').notNull().default(false),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => ({
    pk: primaryKey({ columns: [table.userId, table.boardId] }),
    projectIdx: index('boards_project_idx').on(table.userId, table.projectId),
    publicShareIdIdx: uniqueIndex('boards_public_share_id_unique').on(table.publicShareId),
  }),
);
```

(`boolean` and `uniqueIndex` are already imported on line 1.)

- [ ] **Step 2: Generate the migration**

Run: `bun run db:generate`
Expected: a new `drizzle/0011_*.sql` containing three `ALTER TABLE "boards" ADD COLUMN` statements and `CREATE UNIQUE INDEX "boards_public_share_id_unique"`. Open it and confirm there are **no** `DROP` statements and nothing touching other tables.

- [ ] **Step 3: Confirm the board upsert does not clobber share columns**

Read `server/index.ts` `app.put('/boards/:boardId', ...)` (≈line 1744). Its `onConflictDoUpdate.set` lists only `name, workspaceId, projectId, snapshot, updatedAt`, so share columns survive saves. No change needed — just verify.

- [ ] **Step 4: Typecheck**

Run: `bunx tsc --noEmit`
Expected: no errors.

- [ ] **Step 5: Commit**

```bash
git add server/db/schema.ts drizzle
git commit -m "feat(share): add board share columns

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

> Do **not** run `bun run db:migrate` against production from a dev machine. The Railway start script runs migrations on deploy (`bun server/db/migrate.ts`).

---

### Task 3: Owner share endpoints

**Files:**
- Modify: `server/index.ts` — imports (≈line 23) and new routes placed directly after `app.delete('/boards/:boardId', ...)` (≈line 1791 block end)

**Interfaces:**
- Consumes: Task 1 helpers; Task 2 columns; existing `getAuthScope`, `normalizeBoardId`, `db`, `boards`, `logger`, `Sentry`.
- Produces (HTTP, used by Task 7):
  - `GET  /boards/:boardId/share?workspaceId=<id>` → `200 SerializedBoardShare` | `404 { error: 'No saved board' }`
  - `PUT  /boards/:boardId/share` body `{ enabled: boolean; includeArticles?: boolean; workspaceId?: string }` → `200 SerializedBoardShare`
  - `POST /boards/:boardId/share/reset` body `{ workspaceId?: string }` → `200 SerializedBoardShare`
  - Auth failures use `getAuthScope`'s status (401/403).

- [ ] **Step 1: Add the import**

Next to the `publicArticles` import:

```ts
import {
  applyShareReset,
  applyShareToggle,
  canReadSharedArticle,
  isBoardShareId,
  serializeBoardShare,
  type BoardShareState,
} from './publicBoards';
```

(`canReadSharedArticle` and `isBoardShareId` are used in Task 4; importing now is fine.)

- [ ] **Step 2: Add a shared loader + the three routes**

Insert after the `app.delete('/boards/:boardId', ...)` handler:

```ts
async function loadBoardShareState(userId: string, workspaceId: string, boardId: string): Promise<BoardShareState | null> {
  const [board] = await db
    .select({
      publicShareId: boards.publicShareId,
      sharedAt: boards.sharedAt,
      shareIncludesArticles: boards.shareIncludesArticles,
    })
    .from(boards)
    .where(and(eq(boards.userId, userId), eq(boards.workspaceId, workspaceId), eq(boards.boardId, boardId)))
    .limit(1);
  return board ?? null;
}

async function saveBoardShareState(userId: string, boardId: string, state: BoardShareState) {
  await db
    .update(boards)
    .set({
      publicShareId: state.publicShareId,
      sharedAt: state.sharedAt,
      shareIncludesArticles: state.shareIncludesArticles,
    })
    .where(and(eq(boards.userId, userId), eq(boards.boardId, boardId)));
}

app.get('/boards/:boardId/share', async (context) => {
  try {
    const auth = await getAuthScope(context.req.header('authorization'), context.req.query('workspaceId'));
    if (!auth.ok) return context.json({ error: auth.error }, auth.status);

    const boardId = normalizeBoardId(context.req.param('boardId'));
    const state = await loadBoardShareState(auth.scope.dataOwnerId, auth.scope.workspaceId, boardId);
    if (!state) return context.json({ error: 'No saved board' }, 404);

    return context.json(serializeBoardShare(state));
  } catch (error) {
    logger.error(error);
    Sentry.captureException(error);
    return context.json({ error: 'Failed to load board share' }, 500);
  }
});

app.put('/boards/:boardId/share', async (context) => {
  try {
    const body = (await context.req.json().catch(() => ({}))) as { enabled?: unknown; includeArticles?: unknown; workspaceId?: unknown };
    if (typeof body.enabled !== 'boolean') {
      return context.json({ error: 'enabled must be a boolean' }, 400);
    }
    if (body.includeArticles !== undefined && typeof body.includeArticles !== 'boolean') {
      return context.json({ error: 'includeArticles must be a boolean' }, 400);
    }

    const auth = await getAuthScope(context.req.header('authorization'), typeof body.workspaceId === 'string' ? body.workspaceId : undefined);
    if (!auth.ok) return context.json({ error: auth.error }, auth.status);

    const userId = auth.scope.dataOwnerId;
    const boardId = normalizeBoardId(context.req.param('boardId'));
    const current = await loadBoardShareState(userId, auth.scope.workspaceId, boardId);
    if (!current) return context.json({ error: 'No saved board' }, 404);

    const next = applyShareToggle(current, { enabled: body.enabled, includeArticles: body.includeArticles }, new Date());
    await saveBoardShareState(userId, boardId, next);

    return context.json(serializeBoardShare(next));
  } catch (error) {
    logger.error(error);
    Sentry.captureException(error);
    return context.json({ error: 'Failed to update board share' }, 500);
  }
});

app.post('/boards/:boardId/share/reset', async (context) => {
  try {
    const body = (await context.req.json().catch(() => ({}))) as { workspaceId?: unknown };
    const auth = await getAuthScope(context.req.header('authorization'), typeof body.workspaceId === 'string' ? body.workspaceId : undefined);
    if (!auth.ok) return context.json({ error: auth.error }, auth.status);

    const userId = auth.scope.dataOwnerId;
    const boardId = normalizeBoardId(context.req.param('boardId'));
    const current = await loadBoardShareState(userId, auth.scope.workspaceId, boardId);
    if (!current) return context.json({ error: 'No saved board' }, 404);

    const next = applyShareReset(current);
    await saveBoardShareState(userId, boardId, next);

    return context.json(serializeBoardShare(next));
  } catch (error) {
    logger.error(error);
    Sentry.captureException(error);
    return context.json({ error: 'Failed to reset board share' }, 500);
  }
});
```

- [ ] **Step 3: Typecheck and run all tests**

Run: `bunx tsc --noEmit && bun test`
Expected: no type errors; all tests pass.

- [ ] **Step 4: Commit**

```bash
git add server/index.ts
git commit -m "feat(share): add owner board share endpoints

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 4: Public board endpoints, meta, rate limit, Pages OG function

**Files:**
- Modify: `server/index.ts` — rate-limit block (≈line 928), new public routes placed directly after the `app.get('/public-articles/:shareId', ...)` handler (≈line 1987), meta route next to `/public/articles/:shareId/meta` (≈line 2723)
- Create: `functions/public/boards/[shareId].ts`

**Interfaces:**
- Consumes: Task 1 `isBoardShareId`, `isBoardShared`, `canReadSharedArticle`; Task 2 columns.
- Produces (HTTP, used by Task 8):
  - `GET /public-boards/:shareId` → `200 { board: PublicBoard }` | `404 { error: 'Not found' }` where
    `PublicBoard = { name: string; snapshot: BoardSnapshot; updatedAt: string; shareIncludesArticles: boolean }`
  - `GET /public-boards/:shareId/articles/:articleId` → `200 { article: { title: string; html: string; updatedAt: string } }` | `404 { error: 'Not found' }`
  - `GET /public/boards/:shareId/meta` → `200 { title: string }` | `404`

- [ ] **Step 1: Add the rate limit**

After `app.use('/assets/optimize-prompt', ...)`:

```ts
app.use('/public-boards/*', rateLimit({ windowMs: 60_000, max: 60 }));
```

- [ ] **Step 2: Add `isBoardShared` to the Task 3 import list**

```ts
import {
  applyShareReset,
  applyShareToggle,
  canReadSharedArticle,
  isBoardShareId,
  isBoardShared,
  serializeBoardShare,
  type BoardShareState,
} from './publicBoards';
```

- [ ] **Step 3: Add the public routes after `/public-articles/:shareId`**

```ts
const publicNotFound = (context: Context) => context.json({ error: 'Not found' }, 404);

async function loadSharedBoard(shareId: string) {
  if (!isBoardShareId(shareId)) return null;
  const [board] = await db
    .select({
      userId: boards.userId,
      name: boards.name,
      snapshot: boards.snapshot,
      updatedAt: boards.updatedAt,
      publicShareId: boards.publicShareId,
      sharedAt: boards.sharedAt,
      shareIncludesArticles: boards.shareIncludesArticles,
    })
    .from(boards)
    .where(eq(boards.publicShareId, shareId))
    .limit(1);
  return board && isBoardShared(board) ? board : null;
}

app.get('/public-boards/:shareId', async (context) => {
  try {
    const board = await loadSharedBoard(context.req.param('shareId').trim());
    if (!board) return publicNotFound(context);

    return context.json({
      board: {
        name: board.name,
        snapshot: board.snapshot,
        updatedAt: board.updatedAt.toISOString(),
        shareIncludesArticles: board.shareIncludesArticles,
      },
    });
  } catch (error) {
    logger.error(error);
    Sentry.captureException(error);
    return context.json({ error: 'Failed to load public board' }, 500);
  }
});

app.get('/public-boards/:shareId/articles/:articleId', async (context) => {
  try {
    const board = await loadSharedBoard(context.req.param('shareId').trim());
    const articleId = normalizeArticleId(context.req.param('articleId'));
    if (!board || !canReadSharedArticle(board, articleId)) return publicNotFound(context);

    const [article] = await db
      .select({ title: articles.title, html: articles.html, updatedAt: articles.updatedAt })
      .from(articles)
      .where(and(eq(articles.userId, board.userId), eq(articles.articleId, articleId)))
      .limit(1);
    if (!article) return publicNotFound(context);

    return context.json({ article: { title: article.title, html: article.html, updatedAt: article.updatedAt.toISOString() } });
  } catch (error) {
    logger.error(error);
    Sentry.captureException(error);
    return context.json({ error: 'Failed to load public article' }, 500);
  }
});
```

Notes for the implementer:
- `Context` is already imported from `hono` (line 16); `normalizeArticleId` already exists in this file.
- `loadSharedBoard` returns `null` for malformed, missing and disabled shares alike — that is what keeps the 404s indistinguishable.

- [ ] **Step 4: Add the meta route after `/public/articles/:shareId/meta`**

```ts
// Board meta endpoint for Cloudflare Pages OG injection
app.get('/public/boards/:shareId/meta', async (context) => {
  try {
    const board = await loadSharedBoard(decodeURIComponent(context.req.param('shareId')));
    if (board) return context.json({ title: board.name });
  } catch {
    // fall through
  }
  return context.json({ error: 'Not found' }, 404);
});
```

- [ ] **Step 5: Create `functions/public/boards/[shareId].ts`**

```ts
// Cloudflare Pages Function: injects OG meta tags for public board links
// so social media crawlers see the board title.

interface Env {
  API_ENDPOINT: string;
}

function escapeHtml(str: string): string {
  return str
    .replace(/&/g, '&amp;')
    .replace(/"/g, '&quot;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

const SOCIAL_CRAWLERS = /bot|crawl|spider|facebook|twitter|linkedin|slack|discord|telegram|whatsapp/i;

export const onRequestGet: PagesFunction<Env> = async (context) => {
  const userAgent = context.request.headers.get('user-agent') ?? '';
  if (!SOCIAL_CRAWLERS.test(userAgent)) {
    return context.next();
  }

  const shareId = context.params.shareId as string;
  const apiEndpoint = context.env.API_ENDPOINT;
  if (!apiEndpoint) {
    return context.next();
  }

  try {
    const res = await fetch(`${apiEndpoint}/public/boards/${encodeURIComponent(shareId)}/meta`);
    if (!res.ok) return context.next();

    const board = (await res.json()) as { title: string };
    const asset = await context.env.ASSETS.fetch(new URL('/', context.request.url));
    const html = await asset.text();

    const ogTags = `
    <meta property="og:title" content="${escapeHtml(board.title)}" />
    <meta property="og:type" content="website" />
    <meta name="twitter:card" content="summary" />
    <meta name="twitter:title" content="${escapeHtml(board.title)}" />`;

    return new Response(html.replace('</head>', `${ogTags}\n</head>`), {
      headers: { 'Content-Type': 'text/html; charset=utf-8' },
    });
  } catch {
    return context.next();
  }
};
```

- [ ] **Step 6: Typecheck and run tests**

Run: `bunx tsc --noEmit && bun test`
Expected: pass. (If `functions/` is excluded from the root tsconfig, that is expected — the article function is handled the same way.)

- [ ] **Step 7: Commit**

```bash
git add server/index.ts "functions/public/boards/[shareId].ts"
git commit -m "feat(share): add public board endpoints and OG meta

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 5: i18n strings

**Files:**
- Modify: `src/i18n.ts` — add keys in `en` right after `publicArticleNotFound` (≈line 341) and in `zh` right after `publicArticleNotFound` (≈line 760)

**Interfaces:**
- Produces (used by Tasks 7–8): the keys below on `Messages`. `{count}` is replaced at the call site with `.replace('{count}', String(n))`.

- [ ] **Step 1: Add to `en`**

```ts
    shareBoardTitle: 'Share board',
    shareBoardPublicAccess: 'Public access',
    shareBoardPublicAccessHint: 'Anyone with the link can view this board (read-only).',
    shareBoardCopyLink: 'Copy link',
    shareBoardIncludeArticles: 'Also share {count} referenced articles',
    shareBoardIncludeArticlesWarning: 'Visitors will be able to read the full text of these articles.',
    shareBoardReset: 'Reset link',
    shareBoardResetHint: 'The current link stops working immediately.',
    shareBoardResetConfirm: 'Reset link',
    shareBoardResetCancel: 'Cancel',
    shareBoardUpdateFailed: 'Could not update sharing',
    shareBoardLoading: 'Loading share settings…',
    publicBoardReadOnly: 'Read-only',
    publicBoardCreateYourOwn: 'Create your own board with Whiteboard',
    publicBoardNotFound: 'This link is no longer available.',
    publicBoardLoadFailed: 'Public board failed to load',
    publicBoardRateLimited: 'Too many requests. Please try again shortly.',
    publicBoardArticleNotShared: 'This article is not shared',
    publicBoardArticleUnavailable: 'This article has been deleted or is unavailable.',
```

- [ ] **Step 2: Add to `zh`**

```ts
    shareBoardTitle: '分享画板',
    shareBoardPublicAccess: '公开访问',
    shareBoardPublicAccessHint: '任何拿到链接的人都能查看此画板（只读）。',
    shareBoardCopyLink: '复制链接',
    shareBoardIncludeArticles: '同时公开引用的 {count} 篇文章',
    shareBoardIncludeArticlesWarning: '开启后访问者可以阅读这些文章的全文。',
    shareBoardReset: '重置链接',
    shareBoardResetHint: '当前链接将立即失效。',
    shareBoardResetConfirm: '确认重置',
    shareBoardResetCancel: '取消',
    shareBoardUpdateFailed: '分享设置更新失败',
    shareBoardLoading: '正在加载分享设置…',
    publicBoardReadOnly: '只读',
    publicBoardCreateYourOwn: '用 Whiteboard 创建你自己的画板',
    publicBoardNotFound: '链接已失效。',
    publicBoardLoadFailed: '公开画板加载失败',
    publicBoardRateLimited: '请求过于频繁，请稍后再试。',
    publicBoardArticleNotShared: '该文章未公开',
    publicBoardArticleUnavailable: '文章已删除或不可访问。',
```

- [ ] **Step 3: Typecheck**

Run: `bunx tsc --noEmit`
Expected: no errors (a missing key in one language surfaces as a type error wherever `Messages` is used).

- [ ] **Step 4: Commit**

```bash
git add src/i18n.ts
git commit -m "feat(share): add board sharing copy

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 6: `CanvasBoard` read-only mode + fit-to-content helper

**Files:**
- Modify: `src/features/board/canvasGeometry.ts` (append `getFitViewport`)
- Create: `tests/canvasFitViewport.test.ts`
- Modify: `src/features/board/types.ts` (`CanvasBoardProps`)
- Modify: `src/features/board/components/CanvasBoard.tsx`

**Interfaces:**
- Produces:
  ```ts
  // canvasGeometry.ts
  export function getFitViewport(
    shapes: BoardShape[],
    viewport: { width: number; height: number },
    options?: { padding?: number; maxScale?: number; minScale?: number },
  ): { scale: number; position: Point } | null; // null when no bounded/positioned shapes
  // types.ts
  CanvasBoardProps.readOnly?: boolean
  ```

- [ ] **Step 1: Write the failing test**

Create `tests/canvasFitViewport.test.ts`:

```ts
import { describe, expect, test } from 'bun:test';
import { getFitViewport } from '../src/features/board/canvasGeometry';
import type { BoardShape } from '../src/types';

const sticky = (id: string, x: number, y: number, width: number, height: number): BoardShape =>
  ({ id, type: 'sticky', x, y, width, height, fill: '#fff', text: '' });

describe('getFitViewport', () => {
  test('returns null for an empty board', () => {
    expect(getFitViewport([], { width: 1000, height: 800 })).toBeNull();
  });

  test('centres content and scales it to fit inside the padding', () => {
    const result = getFitViewport([sticky('a', 0, 0, 400, 200), sticky('b', 600, 400, 400, 200)], { width: 1000, height: 800 }, { padding: 100 });
    // content box: 0..1000 x 0..600 → available 800x600 → scale = min(0.8, 1) = 0.8
    expect(result?.scale).toBeCloseTo(0.8);
    // centre of content (500,300) maps to centre of viewport (500,400)
    expect(result!.position.x + 500 * result!.scale).toBeCloseTo(500);
    expect(result!.position.y + 300 * result!.scale).toBeCloseTo(400);
  });

  test('never zooms in past maxScale', () => {
    const result = getFitViewport([sticky('a', 0, 0, 10, 10)], { width: 1000, height: 800 }, { maxScale: 1 });
    expect(result?.scale).toBe(1);
  });

  test('never zooms out past minScale', () => {
    const result = getFitViewport([sticky('a', 0, 0, 100000, 100000)], { width: 1000, height: 800 }, { minScale: 0.2 });
    expect(result?.scale).toBe(0.2);
  });
});
```

- [ ] **Step 2: Run to verify it fails**

Run: `bun test tests/canvasFitViewport.test.ts`
Expected: FAIL — `getFitViewport` is not exported.

- [ ] **Step 3: Implement `getFitViewport`** (append to `src/features/board/canvasGeometry.ts`; `BoardShape`, `Point`, `hasBounds` and `getShapeBounds` are already in scope there. `pen` and `connector` shapes have no `x/y` — their `points` are absolute canvas coordinates.)

```ts
export function getFitViewport(
  shapes: BoardShape[],
  viewport: { width: number; height: number },
  options: { padding?: number; maxScale?: number; minScale?: number } = {},
): { scale: number; position: Point } | null {
  const { padding = 80, maxScale = 1, minScale = 0.2 } = options;
  let left = Infinity;
  let top = Infinity;
  let right = -Infinity;
  let bottom = -Infinity;

  for (const shape of shapes) {
    if (hasBounds(shape)) {
      const bounds = getShapeBounds(shape);
      left = Math.min(left, bounds.left);
      top = Math.min(top, bounds.top);
      right = Math.max(right, bounds.right);
      bottom = Math.max(bottom, bounds.bottom);
    } else if (shape.type === 'pen' || shape.type === 'connector') {
      for (let i = 0; i + 1 < shape.points.length; i += 2) {
        left = Math.min(left, shape.points[i]);
        right = Math.max(right, shape.points[i]);
        top = Math.min(top, shape.points[i + 1]);
        bottom = Math.max(bottom, shape.points[i + 1]);
      }
    }
  }

  if (!Number.isFinite(left) || !Number.isFinite(top)) return null;

  const contentWidth = Math.max(right - left, 1);
  const contentHeight = Math.max(bottom - top, 1);
  const availableWidth = Math.max(viewport.width - padding * 2, 1);
  const availableHeight = Math.max(viewport.height - padding * 2, 1);
  const scale = Math.min(maxScale, Math.max(minScale, Math.min(availableWidth / contentWidth, availableHeight / contentHeight)));
  const centerX = (left + right) / 2;
  const centerY = (top + bottom) / 2;

  return {
    scale,
    position: { x: viewport.width / 2 - centerX * scale, y: viewport.height / 2 - centerY * scale },
  };
}
```

- [ ] **Step 4: Run to verify it passes**

Run: `bun test tests/canvasFitViewport.test.ts`
Expected: PASS.

- [ ] **Step 5: Add the prop type**

In `src/features/board/types.ts`, add to `CanvasBoardProps` after `onToolChange?`:

```ts
  /** Public viewer mode: pan/zoom only; no selection, editing, drops or shortcuts. */
  readOnly?: boolean;
```

- [ ] **Step 6: Honour `readOnly` in `CanvasBoard.tsx`**

Make these exact changes:

1. Rename the destructured tool prop and derive the effective tool (top of the component, lines ≈58–72):
   ```ts
   export function CanvasBoard({
     activeTool: activeToolProp,
     ...
     onToolChange,
     readOnly = false,
   }: CanvasBoardProps) {
     const activeTool: Tool = readOnly ? 'hand' : activeToolProp;
   ```
   Every existing `activeTool` reference now sees `'hand'` in read-only mode, which already gives: stage draggable, no shape creation in `handlePointerDown`, `ShapeNode draggable={activeTool === 'select'}` false, empty-canvas hint hidden. (`Tool` is already imported from `@/types` on line 8.)

2. Keyboard — first line inside `handleKeyDown` (≈line 248):
   ```ts
   if (readOnly) return;
   ```
   Add `readOnly` to that `useEffect`'s dependency array.

3. Drop — first line inside `handleDrop` (≈line 620), after `event.preventDefault();`:
   ```ts
   if (readOnly) return;
   ```

4. Shape callbacks — in `shapeCallbacks` (≈line 779) guard selection, text editing and transforms:
   ```ts
   onSelectShape: (id) => { if (!readOnlyRef.current) selectSingleRef.current(id); },
   ...
   onOpenTextEditor: (shape) => { if (!readOnlyRef.current) openTextEditorRef.current(shape); },
   ```
   and define, next to `propsRef` (≈line 99):
   ```ts
   const readOnlyRef = useRef(readOnly);
   readOnlyRef.current = readOnly;
   ```
   `onOpenArticle` stays unguarded — the public viewer uses it to open the article sheet.

5. Connector handles — at the top of `renderConnectorHandles` (≈line 801):
   ```ts
   if (readOnly) return null;
   ```

6. Transformer — render it only when editable:
   ```tsx
   {readOnly ? null : <Transformer ref={transformerRef} ... />}
   ```

- [ ] **Step 7: Typecheck, test, build**

Run: `bunx tsc --noEmit && bun test && bun run build`
Expected: all pass. The editor route passes no `readOnly`, so behaviour there is unchanged.

- [ ] **Step 8: Commit**

```bash
git add src/features/board tests/canvasFitViewport.test.ts
git commit -m "feat(board): add read-only canvas mode and fit-to-content helper

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 7: Owner share UI (hooks, modal, Topbar wiring)

**Files:**
- Create: `src/hooks/useBoardShare.ts`
- Create: `src/components/ShareBoardModal.tsx`
- Modify: `src/components/Topbar.tsx` (add `onShare` prop, wire the `Share2` button at ≈line 164)
- Modify: `src/AppContext.ts` (add `onOpenShare: () => void`)
- Modify: `src/App.tsx` (state, context value, render modal near `ArticleInsertModal` ≈line 968)
- Modify: `src/routeTree.tsx` (pass `onShare={ctx.onOpenShare}` to `Topbar` ≈line 180)

**Interfaces:**
- Consumes: Task 3 HTTP contract; Task 5 strings; existing `useSaveBoardMutation`, `showToast`, `homeStyles` modal classes.
- Produces:
  ```ts
  export type BoardShareInfo = { publicShareId: string | null; sharedAt: string | null; shareIncludesArticles: boolean; publicPath: string | null };
  export function boardShareQueryKey(boardId: string, workspaceId: string): readonly ['board-share', string, string];
  export function useBoardShareQuery(o: { apiEndpoint?: string; boardId: string; workspaceId: string; getToken: () => Promise<string | null>; enabled: boolean }): UseQueryResult<BoardShareInfo | null>;
  export function useBoardShareMutation(o: { apiEndpoint?: string; boardId: string; workspaceId: string; getToken: () => Promise<string | null> }): UseMutationResult<BoardShareInfo, Error, { enabled: boolean; includeArticles?: boolean }>;
  export function useResetBoardShareMutation(o: same as above): UseMutationResult<BoardShareInfo, Error, void>;
  ```

- [ ] **Step 1: Create `src/hooks/useBoardShare.ts`**

```ts
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';

export type BoardShareInfo = {
  publicShareId: string | null;
  sharedAt: string | null;
  shareIncludesArticles: boolean;
  publicPath: string | null;
};

type BoardShareOptions = {
  apiEndpoint?: string;
  boardId: string;
  workspaceId: string;
  getToken: () => Promise<string | null>;
};

export function boardShareQueryKey(boardId: string, workspaceId: string) {
  return ['board-share', boardId, workspaceId] as const;
}

async function requestShare(options: BoardShareOptions, path: string, init: RequestInit = {}) {
  const endpoint = options.apiEndpoint?.replace(/\/$/, '');
  if (!endpoint) throw new Error('No API endpoint');

  const token = await options.getToken();
  return fetch(`${endpoint}/boards/${encodeURIComponent(options.boardId)}${path}`, {
    ...init,
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
  });
}

export function useBoardShareQuery(options: BoardShareOptions & { enabled: boolean }) {
  return useQuery({
    queryKey: boardShareQueryKey(options.boardId, options.workspaceId),
    enabled: options.enabled,
    queryFn: async (): Promise<BoardShareInfo | null> => {
      const response = await requestShare(options, `/share?workspaceId=${encodeURIComponent(options.workspaceId)}`);
      // A board that has never been saved has no row yet: treat as "not shared".
      if (response.status === 404) return null;
      if (!response.ok) throw new Error('Failed to load share');
      return (await response.json()) as BoardShareInfo;
    },
  });
}

export function useBoardShareMutation(options: BoardShareOptions) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (input: { enabled: boolean; includeArticles?: boolean }) => {
      const response = await requestShare(options, '/share', {
        method: 'PUT',
        body: JSON.stringify({ ...input, workspaceId: options.workspaceId }),
      });
      if (!response.ok) throw new Error('Failed to update share');
      return (await response.json()) as BoardShareInfo;
    },
    onSuccess: (data) => queryClient.setQueryData(boardShareQueryKey(options.boardId, options.workspaceId), data),
  });
}

export function useResetBoardShareMutation(options: BoardShareOptions) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async () => {
      const response = await requestShare(options, '/share/reset', {
        method: 'POST',
        body: JSON.stringify({ workspaceId: options.workspaceId }),
      });
      if (!response.ok) throw new Error('Failed to reset share');
      return (await response.json()) as BoardShareInfo;
    },
    onSuccess: (data) => queryClient.setQueryData(boardShareQueryKey(options.boardId, options.workspaceId), data),
  });
}
```

- [ ] **Step 2: Create `src/components/ShareBoardModal.tsx`**

```tsx
import { Copy, X } from 'lucide-react';
import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { showToast } from '@/lib/notifications';
import {
  modalBackdropClassName,
  modalHeaderClassName,
  modalPanelClassName,
  modalSubtitleClassName,
  modalTitleClassName,
} from '@/features/home/components/homeStyles';
import { useBoardShareMutation, useBoardShareQuery, useResetBoardShareMutation } from '@/hooks/useBoardShare';
import type { Messages } from '../i18n';

type ShareBoardModalProps = {
  apiEndpoint?: string;
  boardId: string;
  workspaceId: string;
  articleCount: number;
  t: Messages;
  getToken: () => Promise<string | null>;
  /** Persist the board so it has a DB row before the first share. Resolves false on failure. */
  ensureSaved: () => Promise<boolean>;
  onClose: () => void;
};

function ShareSwitch({ checked, disabled, label, onChange }: { checked: boolean; disabled?: boolean; label: string; onChange: (next: boolean) => void }) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      disabled={disabled}
      onClick={() => onChange(!checked)}
      className={`relative h-6 w-11 shrink-0 rounded-full transition-colors disabled:opacity-50 ${checked ? 'bg-slate-900' : 'bg-slate-300'}`}
    >
      <span className={`absolute top-0.5 size-5 rounded-full bg-white shadow transition-transform ${checked ? 'translate-x-5' : 'translate-x-0.5'}`} />
    </button>
  );
}

export function ShareBoardModal({ apiEndpoint, boardId, workspaceId, articleCount, t, getToken, ensureSaved, onClose }: ShareBoardModalProps) {
  const options = { apiEndpoint, boardId, workspaceId, getToken };
  const shareQuery = useBoardShareQuery({ ...options, enabled: true });
  const shareMutation = useBoardShareMutation(options);
  const resetMutation = useResetBoardShareMutation(options);
  const [confirmingReset, setConfirmingReset] = useState(false);

  const share = shareQuery.data ?? null;
  const isShared = Boolean(share?.publicPath);
  const busy = shareQuery.isLoading || shareMutation.isPending || resetMutation.isPending;
  const publicUrl = share?.publicPath ? `${window.location.origin}${share.publicPath}` : '';

  const updateShare = async (input: { enabled: boolean; includeArticles?: boolean }) => {
    try {
      if (input.enabled && !share && !(await ensureSaved())) return;
      await shareMutation.mutateAsync(input);
    } catch {
      showToast(t.shareBoardUpdateFailed, 'error');
    }
  };

  const copyLink = async () => {
    try {
      await navigator.clipboard.writeText(publicUrl);
      showToast(t.linkCopied, 'success');
    } catch {
      showToast(t.shareBoardUpdateFailed, 'error');
    }
  };

  const resetLink = async () => {
    try {
      await resetMutation.mutateAsync();
      setConfirmingReset(false);
    } catch {
      showToast(t.shareBoardUpdateFailed, 'error');
    }
  };

  return (
    <div className={modalBackdropClassName} role="presentation" onMouseDown={onClose}>
      <section className={modalPanelClassName} role="dialog" aria-modal="true" aria-labelledby="share-board-title" onMouseDown={(event) => event.stopPropagation()}>
        <div className={modalHeaderClassName}>
          <h2 className={modalTitleClassName} id="share-board-title">{t.shareBoardTitle}</h2>
          <Button type="button" variant="ghost" size="icon" aria-label={t.close} onClick={onClose}>
            <X size={16} />
          </Button>
        </div>

        {shareQuery.isLoading ? <p className={modalSubtitleClassName}>{t.shareBoardLoading}</p> : null}

        <div className="flex items-start justify-between gap-4">
          <div className="grid gap-1">
            <span className="text-sm font-bold text-slate-900">{t.shareBoardPublicAccess}</span>
            <span className={modalSubtitleClassName}>{t.shareBoardPublicAccessHint}</span>
          </div>
          <ShareSwitch checked={isShared} disabled={busy} label={t.shareBoardPublicAccess} onChange={(enabled) => void updateShare({ enabled })} />
        </div>

        {isShared ? (
          <>
            <div className="flex items-center gap-2">
              <Input readOnly value={publicUrl} onFocus={(event) => event.currentTarget.select()} />
              <Button type="button" variant="outline" onClick={() => void copyLink()}>
                <Copy size={14} />
                {t.shareBoardCopyLink}
              </Button>
            </div>

            {articleCount > 0 ? (
              <div className="flex items-start justify-between gap-4">
                <div className="grid gap-1">
                  <span className="text-sm font-bold text-slate-900">{t.shareBoardIncludeArticles.replace('{count}', String(articleCount))}</span>
                  {share?.shareIncludesArticles ? <span className="text-xs font-semibold text-amber-700">⚠ {t.shareBoardIncludeArticlesWarning}</span> : null}
                </div>
                <ShareSwitch
                  checked={Boolean(share?.shareIncludesArticles)}
                  disabled={busy}
                  label={t.shareBoardIncludeArticles.replace('{count}', String(articleCount))}
                  onChange={(includeArticles) => void updateShare({ enabled: true, includeArticles })}
                />
              </div>
            ) : null}

            {confirmingReset ? (
              <div className="grid gap-2 rounded-lg border border-slate-200 bg-slate-50 p-3">
                <span className="text-sm text-slate-700">{t.shareBoardResetHint}</span>
                <div className="flex gap-2">
                  <Button type="button" variant="destructive" disabled={busy} onClick={() => void resetLink()}>{t.shareBoardResetConfirm}</Button>
                  <Button type="button" variant="outline" disabled={busy} onClick={() => setConfirmingReset(false)}>{t.shareBoardResetCancel}</Button>
                </div>
              </div>
            ) : (
              <button type="button" className="justify-self-start text-xs font-semibold text-slate-500 underline underline-offset-4" onClick={() => setConfirmingReset(true)}>
                {t.shareBoardReset} · {t.shareBoardResetHint}
              </button>
            )}
          </>
        ) : null}
      </section>
    </div>
  );
}
```

(`t.close` already exists in both languages; `Button` supports `variant="ghost"` and `variant="destructive"`.)

- [ ] **Step 3: Wire `Topbar`**

In `src/components/Topbar.tsx`: add `onShare: () => void;` to `TopbarProps`, destructure `onShare`, and add `onClick={onShare}` to the existing `Share2` button.

- [ ] **Step 4: Wire `AppContext`, `App`, `routeTree`**

`src/AppContext.ts` — under `// Board actions` add:
```ts
  onOpenShare: () => void;
```

`src/App.tsx`:
1. Import: `import { ShareBoardModal } from './components/ShareBoardModal';`
2. State next to `articleInsertOpen`: `const [shareOpen, setShareOpen] = useState(false);`
3. An awaitable save used only by the modal (place right after `saveBoard`):
   ```ts
   const ensureBoardSaved = useCallback(async () => {
     if (!authEnabled || !apiEndpoint || !isSignedIn) {
       notify(authEnabled ? t.authSetupRequired : t.noDatabase, 'error');
       return false;
     }
     try {
       await saveBoardMutation.mutateAsync({ snapshot, mode: 'manual' });
       lastSavedBoardVersionRef.current = boardChangeVersionRef.current;
       return true;
     } catch {
       notify(t.saveFailed, 'error');
       return false;
     }
   }, [apiEndpoint, authEnabled, isSignedIn, notify, saveBoardMutation, snapshot, t.authSetupRequired, t.noDatabase, t.saveFailed]);
   ```
4. In `appContextValue`: `onOpenShare: () => setShareOpen(true),` (setters are stable; no dependency change needed).
5. Render after the `articleInsertOpen` block:
   ```tsx
   {shareOpen ? (
     <ShareBoardModal
       apiEndpoint={apiEndpoint}
       boardId={boardId}
       workspaceId={workspaceId}
       articleCount={new Set(shapes.filter((shape) => shape.type === 'article').map((shape) => shape.articleId)).size}
       t={t}
       getToken={getActiveWorkspaceToken}
       ensureSaved={ensureBoardSaved}
       onClose={() => setShareOpen(false)}
     />
   ) : null}
   ```

`src/routeTree.tsx` — add `onShare={ctx.onOpenShare}` to the `<Topbar ... />` props.

- [ ] **Step 5: Typecheck, test, build**

Run: `bunx tsc --noEmit && bun test && bun run build`
Expected: pass.

- [ ] **Step 6: Manual smoke test (dev)**

`bun run server` + `bun run dev`, sign in, open a board, click Share:
- toggling on shows a link; reopening the modal shows the same link;
- toggling off hides link; toggling on again shows the **same** link;
- with an article card on the board, the article switch appears and shows the warning when on;
- Reset → confirm → link changes.

- [ ] **Step 7: Commit**

```bash
git add src/hooks/useBoardShare.ts src/components/ShareBoardModal.tsx src/components/Topbar.tsx src/AppContext.ts src/App.tsx src/routeTree.tsx src/i18n.ts
git commit -m "feat(share): add board share modal

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 8: Public board page

**Files:**
- Create: `src/features/board/components/PublicBoardView.tsx`
- Create: `tests/publicBoardView.test.ts`
- Modify: `src/routeTree.tsx` (new public route, registered next to `publicArticleRoute` in the route tree ≈line 369)

**Interfaces:**
- Consumes: Task 4 HTTP contract; Task 6 `CanvasBoard readOnly` + `getFitViewport`; Task 5 strings; `publicArticleSurfaceClassName` from `PublicArticleView.tsx`; `Sheet`, `SheetContent`, `SheetHeader`, `SheetTitle` from `@/components/ui/sheet`.
- Produces: `export function PublicBoardView(props: { apiEndpoint?: string; shareId?: string; t: Messages })`, `export const publicBoardPageClassName: string`.

- [ ] **Step 1: Write the failing layout test**

Create `tests/publicBoardView.test.ts`:

```ts
import { describe, expect, test } from 'bun:test';
import { publicBoardPageClassName } from '../src/features/board/components/PublicBoardView';

describe('public board view layout', () => {
  test('fills the viewport without page scroll, since the canvas pans itself', () => {
    expect(publicBoardPageClassName).toContain('h-screen');
    expect(publicBoardPageClassName).toContain('overflow-hidden');
  });
});
```

- [ ] **Step 2: Run to verify it fails**

Run: `bun test tests/publicBoardView.test.ts`
Expected: FAIL — module not found.

- [ ] **Step 3: Extract the default board style**

`CanvasBoard` requires a `style` prop, but `BoardSnapshot` does not store one (style is the editor's current drawing style; it does not affect how existing shapes render). Move `initialStyle` out of `src/App.tsx` (lines ≈46–59) so the public page can reuse it:

Create `src/features/board/defaultStyle.ts`:
```ts
import type { BoardStyle } from '@/types';

export const DEFAULT_BOARD_STYLE: BoardStyle = {
  fill: '#e0f2fe',
  stroke: '#0284c7',
  strokeWidth: 3,
  opacity: 1,
  textColor: '#334155',
  fontFamily: 'Inter, ui-sans-serif, system-ui',
  fontSize: 26,
  connectorRouting: 'straight',
  lineStyle: 'solid',
  connectorArrowHead: 'end',
  textAlign: 'left',
  verticalAlign: 'top',
};
```
Then in `src/App.tsx` delete the `initialStyle` declaration, add `import { DEFAULT_BOARD_STYLE } from '@/features/board/defaultStyle';`, and replace every `initialStyle` reference with `DEFAULT_BOARD_STYLE` (currently `useState<BoardStyle>(initialStyle)` and `initialStyle.fontFamily`; run `grep -n initialStyle src/App.tsx` to catch all). If the literal in `App.tsx` has changed since this plan was written, move the current one instead — this is a move, not a rewrite.

- [ ] **Step 4: Create `PublicBoardView.tsx`**

```tsx
import { useEffect, useState } from 'react';
import { CanvasBoard } from '@/features/board/components/CanvasBoard';
import { DEFAULT_BOARD_STYLE } from '@/features/board/defaultStyle';
import { getFitViewport } from '@/features/board/canvasGeometry';
import { publicArticleSurfaceClassName } from '@/features/articles/components/PublicArticleView';
import { Sheet, SheetContent, SheetHeader, SheetTitle } from '@/components/ui/sheet';
import { showToast } from '@/lib/notifications';
import type { Messages } from '@/i18n';
import type { BoardSnapshot, Point } from '@/types';

export const publicBoardPageClassName = 'relative h-screen w-screen overflow-hidden bg-[#f7f8fa]';

const HEADER_HEIGHT = 48;

type PublicBoard = { name: string; snapshot: BoardSnapshot; updatedAt: string; shareIncludesArticles: boolean };
type PublicArticle = { title: string; html: string; updatedAt: string };

type PublicBoardViewProps = { apiEndpoint?: string; shareId?: string; t: Messages };

const noop = () => {};

export function PublicBoardView({ apiEndpoint, shareId, t }: PublicBoardViewProps) {
  const endpoint = apiEndpoint?.replace(/\/$/, '');
  const [board, setBoard] = useState<PublicBoard | null>(null);
  const [loading, setLoading] = useState(Boolean(shareId));
  const [error, setError] = useState('');
  const [viewport, setViewport] = useState<{ scale: number; position: Point }>({ scale: 1, position: { x: 0, y: 0 } });
  const [articleOpen, setArticleOpen] = useState(false);
  const [article, setArticle] = useState<PublicArticle | null>(null);
  const [articleError, setArticleError] = useState('');

  useEffect(() => {
    if (!endpoint || !shareId) {
      setLoading(false);
      setError(t.publicBoardNotFound);
      return;
    }

    let cancelled = false;
    setLoading(true);
    setError('');

    fetch(`${endpoint}/public-boards/${encodeURIComponent(shareId)}`)
      .then(async (response) => {
        if (response.status === 404) throw new Error(t.publicBoardNotFound);
        if (response.status === 429) throw new Error(t.publicBoardRateLimited);
        if (!response.ok) throw new Error(t.publicBoardLoadFailed);
        const data = (await response.json()) as { board?: PublicBoard };
        if (!data.board) throw new Error(t.publicBoardNotFound);
        return data.board;
      })
      .then((nextBoard) => {
        if (cancelled) return;
        setBoard(nextBoard);
        const fit = getFitViewport(nextBoard.snapshot.shapes, { width: window.innerWidth, height: window.innerHeight - HEADER_HEIGHT });
        setViewport(fit ?? { scale: nextBoard.snapshot.viewport.scale, position: nextBoard.snapshot.viewport.position });
      })
      .catch((nextError: Error) => {
        if (!cancelled) setError(nextError.message || t.publicBoardLoadFailed);
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [endpoint, shareId, t.publicBoardLoadFailed, t.publicBoardNotFound, t.publicBoardRateLimited]);

  const openArticle = (articleId: string) => {
    if (!board?.shareIncludesArticles) {
      showToast(t.publicBoardArticleNotShared, 'info');
      return;
    }
    if (!endpoint || !shareId) return;

    setArticle(null);
    setArticleError('');
    setArticleOpen(true);
    fetch(`${endpoint}/public-boards/${encodeURIComponent(shareId)}/articles/${encodeURIComponent(articleId)}`)
      .then(async (response) => {
        if (response.status === 429) throw new Error(t.publicBoardRateLimited);
        if (!response.ok) throw new Error(t.publicBoardArticleUnavailable);
        const data = (await response.json()) as { article?: PublicArticle };
        if (!data.article) throw new Error(t.publicBoardArticleUnavailable);
        setArticle(data.article);
      })
      .catch((nextError: Error) => setArticleError(nextError.message || t.publicBoardArticleUnavailable));
  };

  return (
    <main className={publicBoardPageClassName}>
      <header className="absolute inset-x-0 top-0 z-20 flex items-center justify-between gap-3 border-b border-slate-200 bg-white/90 px-4 backdrop-blur" style={{ height: HEADER_HEIGHT }}>
        <div className="flex min-w-0 items-center gap-2">
          <span className="truncate text-sm font-black text-slate-950">{board?.name ?? ''}</span>
          {board ? <span className="rounded-md bg-slate-100 px-2 py-0.5 text-[11px] font-bold text-slate-600">{t.publicBoardReadOnly}</span> : null}
        </div>
        <a href="/" className="shrink-0 text-xs font-semibold text-slate-600 underline underline-offset-4">{t.publicBoardCreateYourOwn}</a>
      </header>

      {loading ? <div className="absolute inset-0 top-12 animate-pulse bg-slate-100" /> : null}

      {!loading && error ? (
        <div className="absolute inset-0 top-12 grid place-items-center p-6">
          <div className="rounded-lg border border-slate-200 bg-white p-6 text-sm font-semibold text-slate-600 shadow-sm">{error}</div>
        </div>
      ) : null}

      {!loading && board ? (
        <div className="absolute inset-x-0 bottom-0" style={{ top: HEADER_HEIGHT }}>
          <CanvasBoard
            readOnly
            activeTool="hand"
            shapes={board.snapshot.shapes}
            style={DEFAULT_BOARD_STYLE}
            t={t}
            onShapesChange={noop}
            onSelect={noop}
            scale={viewport.scale}
            position={viewport.position}
            onViewportChange={(next) => setViewport((current) => ({ scale: next.scale ?? current.scale, position: next.position ?? current.position }))}
            onArticleOpen={openArticle}
          />
        </div>
      ) : null}

      <Sheet open={articleOpen} onOpenChange={setArticleOpen}>
        <SheetContent side="right" className="w-full overflow-y-auto sm:max-w-xl">
          <SheetHeader>
            <SheetTitle>{article?.title ?? ''}</SheetTitle>
          </SheetHeader>
          <div className="px-4 pb-8">
            {!article && !articleError ? <div className="h-32 animate-pulse rounded-lg bg-slate-100" /> : null}
            {articleError ? <p className="text-sm font-semibold text-slate-600">{articleError}</p> : null}
            {article ? <div className={publicArticleSurfaceClassName} dangerouslySetInnerHTML={{ __html: article.html }} /> : null}
          </div>
        </SheetContent>
      </Sheet>
    </main>
  );
}
```

Notes:
- `CanvasBoard` sizes its stage to `window.innerWidth × window.innerHeight` (`handleResize`, ≈line 193), so the stage is `HEADER_HEIGHT` taller than its container. The container and `publicBoardPageClassName` both clip (`overflow-hidden`), so this only hides the bottom 48px of stage, which `getFitViewport` already accounts for by fitting into `innerHeight - HEADER_HEIGHT`.
- Article HTML is the same server-stored `articles.html` that `PublicArticleView` already renders with `dangerouslySetInnerHTML`; no new XSS surface.

- [ ] **Step 5: Run the layout test**

Run: `bun test tests/publicBoardView.test.ts`
Expected: PASS.

- [ ] **Step 6: Add the route**

In `src/routeTree.tsx`, after `publicArticleRoute`:

```tsx
const publicBoardRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/public/boards/$shareId',
  component: function PublicBoardPage() {
    const { apiEndpoint, t } = useAppContext();
    const { shareId } = publicBoardRoute.useParams();
    return <PublicBoardView apiEndpoint={apiEndpoint} shareId={shareId} t={t} />;
  },
});
```

Import `PublicBoardView` at the top, and add `publicBoardRoute` next to `publicArticleRoute` in the `addChildren([...])` list (≈line 369).

- [ ] **Step 7: Typecheck, test, build**

Run: `bunx tsc --noEmit && bun test && bun run build`
Expected: pass.

- [ ] **Step 8: Commit**

```bash
git add src/features/board/components/PublicBoardView.tsx src/features/board/defaultStyle.ts src/App.tsx tests/publicBoardView.test.ts src/routeTree.tsx
git commit -m "feat(share): add public board page

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 9: End-to-end verification

**Files:** none (verification only; fix-forward in the relevant task's files if anything fails)

- [ ] **Step 1: Full automated checks**

Run: `bunx tsc --noEmit && bun test && bun run build`
Expected: all pass.

- [ ] **Step 2: Local DB migration**

With local Postgres (`docker compose up -d`) and `.env` pointing at it: `bun run db:migrate`
Expected: migration applies; `\d boards` shows the three new columns and `boards_public_share_id_unique`.

- [ ] **Step 3: API checklist with curl** (dev server on :8787; `TOKEN` = a Clerk session token from the browser devtools; `BOARD` = a saved board id)

```bash
API=http://localhost:8787
curl -s -X PUT "$API/boards/$BOARD/share" -H "Authorization: Bearer $TOKEN" -H 'Content-Type: application/json' -d '{"enabled":true}'
# → publicPath present; note SHARE id
curl -s "$API/public-boards/$SHARE" | head -c 200                       # → {"board":{...
curl -s -X PUT "$API/boards/$BOARD/share" -H "Authorization: Bearer $TOKEN" -H 'Content-Type: application/json' -d '{"enabled":false}'
curl -s -o /dev/null -w '%{http_code}\n' "$API/public-boards/$SHARE"    # → 404
curl -s -X PUT "$API/boards/$BOARD/share" -H "Authorization: Bearer $TOKEN" -H 'Content-Type: application/json' -d '{"enabled":true}'
# → same publicShareId as before
curl -s -X POST "$API/boards/$BOARD/share/reset" -H "Authorization: Bearer $TOKEN" -H 'Content-Type: application/json' -d '{}'
curl -s -o /dev/null -w '%{http_code}\n' "$API/public-boards/$SHARE"    # → 404 (old id)
curl -s -o /dev/null -w '%{http_code}\n' -X PUT "$API/boards/$BOARD/share" -H 'Content-Type: application/json' -d '{"enabled":true}'  # → 401
curl -s "$API/public-boards/board_bad"                                   # → {"error":"Not found"}
```

Article access (board with an article card, `ART` = its articleId, `NEW` = current share id):
```bash
curl -s -o /dev/null -w '%{http_code}\n' "$API/public-boards/$NEW/articles/$ART"   # toggle off → 404
curl -s -X PUT "$API/boards/$BOARD/share" -H "Authorization: Bearer $TOKEN" -H 'Content-Type: application/json' -d '{"enabled":true,"includeArticles":true}'
curl -s -o /dev/null -w '%{http_code}\n' "$API/public-boards/$NEW/articles/$ART"   # → 200
curl -s -o /dev/null -w '%{http_code}\n' "$API/public-boards/$NEW/articles/some-other-article"  # → 404
```

- [ ] **Step 4: Browser checklist** (incognito window, public URL)

- Board renders and is fitted to content; header shows name + 只读 + 引流 link.
- Cannot select, drag, resize, edit text, delete, or use shortcuts (try Delete, Cmd+A, Cmd+Z, arrow keys); wheel zoom and drag-pan work.
- Double-click article card: toggle off → toast「该文章未公开」; toggle on → sheet shows article HTML; deleted article → 「文章已删除或不可访问。」.
- Disabled/reset link → 「链接已失效。」.
- Editor route still behaves exactly as before (select, draw, shortcuts).

- [ ] **Step 5: Hand off**

Use superpowers:finishing-a-development-branch to decide merge/PR.
