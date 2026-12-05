import { randomUUID } from 'node:crypto';
import { and, desc, eq, inArray } from 'drizzle-orm';
import {
  ACTIVE_DRAFT_STATUSES,
  isActiveDraftStatus,
  isDraftStatus,
  type ArticleDraftDiffEntry,
  type BoardDraftDetail as SharedBoardDraftDetail,
  type BoardDraftSummary as SharedBoardDraftSummary,
  type DraftActorType,
  type DraftStatus,
  type DraftThreeWayDiffResult,
} from '../shared/collaboration';

export type BoardDraftSummary = SharedBoardDraftSummary & {
  sourceJobId?: string | null;
};

export type BoardDraftDetail = SharedBoardDraftDetail & {
  sourceJobId?: string | null;
};
import { db } from './db/client';
import { withRlsContext, withSystemRlsContext, type DbRlsContext } from './db/rls';
import { boardDrafts } from './db/schema';
import { computeDraftChangeSummary, extractShapesFromSnapshot } from './lib/draftMerge';
import { checkActiveDraftQuota } from './lib/draftPolicy';

export type BoardDraftRecord = {
  draftId: string;
  boardOwnerId: string;
  boardId: string;
  baseRevision: number;
  baseSnapshot: unknown;
  draftSnapshot: unknown;
  articleDiffs: ArticleDraftDiffEntry[] | null;
  title: string;
  summary: string;
  status: DraftStatus;
  actorType: DraftActorType;
  actorUserId: string;
  actorName: string;
  layoutReport: unknown | null;
  reviewNote: string | null;
  mergedVersionId: string | null;
  sourceJobId?: string | null;
  createdAt: Date;
  updatedAt: Date;
};

export type ListBoardDraftsOptions = {
  status?: DraftStatus | 'active';
  rlsCtx?: DbRlsContext;
};

export interface BoardDraftRepository {
  listByBoard(
    boardOwnerId: string,
    boardId: string,
    options?: ListBoardDraftsOptions,
  ): Promise<BoardDraftRecord[]>;
  countActiveByBoard(
    boardOwnerId: string,
    boardId: string,
    rlsCtx?: DbRlsContext,
  ): Promise<number>;
  findById(
    boardOwnerId: string,
    boardId: string,
    draftId: string,
    rlsCtx?: DbRlsContext,
  ): Promise<BoardDraftRecord | null>;
  findBySourceJobId(
    sourceJobId: string,
    rlsCtx?: DbRlsContext,
  ): Promise<BoardDraftRecord | null>;
  findActiveEditingByActor(
    boardOwnerId: string,
    boardId: string,
    actorUserId: string,
    actorType?: DraftActorType,
    rlsCtx?: DbRlsContext,
  ): Promise<BoardDraftRecord | null>;
  insert(record: BoardDraftRecord, rlsCtx?: DbRlsContext): Promise<BoardDraftRecord>;
  update(
    boardOwnerId: string,
    boardId: string,
    draftId: string,
    patch: Partial<
      Pick<
        BoardDraftRecord,
        | 'draftSnapshot'
        | 'articleDiffs'
        | 'title'
        | 'summary'
        | 'status'
        | 'layoutReport'
        | 'reviewNote'
        | 'mergedVersionId'
        | 'sourceJobId'
        | 'updatedAt'
      >
    >,
    rlsCtx?: DbRlsContext,
  ): Promise<BoardDraftRecord | null>;
  deleteDraft(
    boardOwnerId: string,
    boardId: string,
    draftId: string,
    rlsCtx?: DbRlsContext,
  ): Promise<boolean>;
}

export function createBoardDraftId(): string {
  return `drf_${randomUUID().replace(/-/g, '')}`;
}

export function normalizeDraftActorType(value: unknown): DraftActorType {
  if (value === 'ai_builtin' || value === 'mcp_agent' || value === 'human') {
    return value;
  }
  return 'human';
}

export function normalizeDraftStatus(value: unknown, fallback: DraftStatus = 'editing'): DraftStatus {
  return isDraftStatus(value) ? value : fallback;
}

export function normalizeArticleDraftDiffs(raw: unknown): ArticleDraftDiffEntry[] | null {
  if (!Array.isArray(raw)) return null;
  const entries: ArticleDraftDiffEntry[] = [];
  for (const item of raw) {
    if (!item || typeof item !== 'object' || Array.isArray(item)) continue;
    const obj = item as Record<string, unknown>;
    const articleId = typeof obj.articleId === 'string' ? obj.articleId.trim() : '';
    if (!articleId) continue;
    const title = typeof obj.title === 'string' ? obj.title.trim().slice(0, 180) : 'Untitled article';
    const baseTitle = typeof obj.baseTitle === 'string' ? obj.baseTitle.trim().slice(0, 180) : undefined;
    const baseMarkdown = typeof obj.baseMarkdown === 'string' ? obj.baseMarkdown : '';
    const draftMarkdown = typeof obj.draftMarkdown === 'string' ? obj.draftMarkdown : '';
    entries.push({
      articleId,
      title,
      ...(baseTitle !== undefined ? { baseTitle } : {}),
      baseMarkdown,
      draftMarkdown,
      ...(obj.baseContentJson !== undefined ? { baseContentJson: obj.baseContentJson } : {}),
      ...(obj.draftContentJson !== undefined ? { draftContentJson: obj.draftContentJson } : {}),
    });
  }
  return entries.length > 0 ? entries : null;
}

function normalizeSnapshotForDetail(raw: unknown): { shapes: unknown[]; title?: string } {
  const shapes = extractShapesFromSnapshot(raw);
  if (raw && typeof raw === 'object' && !Array.isArray(raw)) {
    const obj = raw as Record<string, unknown>;
    const title =
      typeof obj.title === 'string' && obj.title.trim()
        ? obj.title.trim()
        : typeof obj.name === 'string' && obj.name.trim()
          ? obj.name.trim()
          : undefined;
    return {
      ...obj,
      shapes,
      ...(title !== undefined ? { title } : {}),
    };
  }
  return { shapes };
}

function toBoardDraftRecord(row: typeof boardDrafts.$inferSelect): BoardDraftRecord {
  return {
    draftId: row.draftId,
    boardOwnerId: row.boardOwnerId,
    boardId: row.boardId,
    baseRevision: row.baseRevision,
    baseSnapshot: row.baseSnapshot,
    draftSnapshot: row.draftSnapshot,
    articleDiffs: normalizeArticleDraftDiffs(row.articleDiffs),
    title: row.title,
    summary: row.summary,
    status: normalizeDraftStatus(row.status),
    actorType: normalizeDraftActorType(row.actorType),
    actorUserId: row.actorUserId,
    actorName: row.actorName,
    layoutReport: row.layoutReport ?? null,
    reviewNote: row.reviewNote ?? null,
    mergedVersionId: row.mergedVersionId ?? null,
    sourceJobId: row.sourceJobId ?? null,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

export function serializeBoardDraftSummary(row: BoardDraftRecord): BoardDraftSummary {
  return {
    draftId: row.draftId,
    boardOwnerId: row.boardOwnerId,
    boardId: row.boardId,
    baseRevision: row.baseRevision,
    title: row.title,
    summary: row.summary,
    status: row.status,
    actorType: row.actorType,
    actorUserId: row.actorUserId,
    actorName: row.actorName,
    layoutReport: row.layoutReport ?? null,
    reviewNote: row.reviewNote ?? null,
    mergedVersionId: row.mergedVersionId ?? null,
    sourceJobId: row.sourceJobId ?? null,
    changeSummary: computeDraftChangeSummary(row.baseSnapshot, row.draftSnapshot, row.articleDiffs),
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

export function serializeBoardDraftDetail(
  row: BoardDraftRecord,
  diffPlan?: DraftThreeWayDiffResult,
): BoardDraftDetail {
  return {
    ...serializeBoardDraftSummary(row),
    baseSnapshot: normalizeSnapshotForDetail(row.baseSnapshot),
    draftSnapshot: normalizeSnapshotForDetail(row.draftSnapshot),
    articleDiffs: row.articleDiffs ?? null,
    ...(diffPlan ? { diffPlan } : {}),
  };
}

export function createDrizzleBoardDraftRepository(
  database: typeof db = db,
): BoardDraftRepository {
  const run = async <T>(
    rlsCtx: DbRlsContext | undefined,
    fn: (tx: typeof db) => Promise<T>,
  ): Promise<T> => {
    if (typeof (database as { transaction?: unknown }).transaction === 'function') {
      if (rlsCtx) {
        return withRlsContext(rlsCtx, (tx) => fn(tx as unknown as typeof db), database as never);
      }
      return withSystemRlsContext((tx) => fn(tx as unknown as typeof db), database as never);
    }
    return fn(database);
  };

  return {
    async listByBoard(boardOwnerId, boardId, options = {}) {
      return run(options.rlsCtx, async (tx) => {
        const conditions = [
          eq(boardDrafts.boardOwnerId, boardOwnerId),
          eq(boardDrafts.boardId, boardId),
        ];
        if (options.status === 'active') {
          conditions.push(inArray(boardDrafts.status, [...ACTIVE_DRAFT_STATUSES]));
        } else if (options.status && isDraftStatus(options.status)) {
          conditions.push(eq(boardDrafts.status, options.status));
        }

        const rows = await tx
          .select()
          .from(boardDrafts)
          .where(and(...conditions))
          .orderBy(desc(boardDrafts.updatedAt), desc(boardDrafts.createdAt));

        return rows.map(toBoardDraftRecord);
      });
    },

    async countActiveByBoard(boardOwnerId, boardId, rlsCtx) {
      return run(rlsCtx, async (tx) => {
        const rows = await tx
          .select({ draftId: boardDrafts.draftId })
          .from(boardDrafts)
          .where(
            and(
              eq(boardDrafts.boardOwnerId, boardOwnerId),
              eq(boardDrafts.boardId, boardId),
              inArray(boardDrafts.status, [...ACTIVE_DRAFT_STATUSES]),
            ),
          );
        return rows.length;
      });
    },

    async findById(boardOwnerId, boardId, draftId, rlsCtx) {
      return run(rlsCtx, async (tx) => {
        const [row] = await tx
          .select()
          .from(boardDrafts)
          .where(
            and(
              eq(boardDrafts.boardOwnerId, boardOwnerId),
              eq(boardDrafts.boardId, boardId),
              eq(boardDrafts.draftId, draftId),
            ),
          )
          .limit(1);
        return row ? toBoardDraftRecord(row) : null;
      });
    },

    async findBySourceJobId(sourceJobId, rlsCtx) {
      return run(rlsCtx, async (tx) => {
        const [row] = await tx
          .select()
          .from(boardDrafts)
          .where(eq(boardDrafts.sourceJobId, sourceJobId))
          .orderBy(desc(boardDrafts.updatedAt), desc(boardDrafts.createdAt))
          .limit(1);
        return row ? toBoardDraftRecord(row) : null;
      });
    },

    async findActiveEditingByActor(boardOwnerId, boardId, actorUserId, actorType, rlsCtx) {
      return run(rlsCtx, async (tx) => {
        const conditions = [
          eq(boardDrafts.boardOwnerId, boardOwnerId),
          eq(boardDrafts.boardId, boardId),
          eq(boardDrafts.actorUserId, actorUserId),
          eq(boardDrafts.status, 'editing'),
        ];
        if (actorType) {
          conditions.push(eq(boardDrafts.actorType, actorType));
        }
        const [row] = await tx
          .select()
          .from(boardDrafts)
          .where(and(...conditions))
          .orderBy(desc(boardDrafts.updatedAt))
          .limit(1);
        return row ? toBoardDraftRecord(row) : null;
      });
    },

    async insert(record, rlsCtx) {
      return run(rlsCtx, async (tx) => {
        const [created] = await tx
          .insert(boardDrafts)
          .values({
            draftId: record.draftId,
            boardOwnerId: record.boardOwnerId,
            boardId: record.boardId,
            baseRevision: record.baseRevision,
            baseSnapshot: record.baseSnapshot,
            draftSnapshot: record.draftSnapshot,
            articleDiffs: record.articleDiffs,
            title: record.title,
            summary: record.summary,
            status: record.status,
            actorType: record.actorType,
            actorUserId: record.actorUserId,
            actorName: record.actorName,
            layoutReport: record.layoutReport,
            reviewNote: record.reviewNote,
            mergedVersionId: record.mergedVersionId,
            sourceJobId: record.sourceJobId ?? null,
            createdAt: record.createdAt,
            updatedAt: record.updatedAt,
          })
          .returning();
        return toBoardDraftRecord(created);
      });
    },

    async update(boardOwnerId, boardId, draftId, patch, rlsCtx) {
      return run(rlsCtx, async (tx) => {
        const [updated] = await tx
          .update(boardDrafts)
          .set({
            ...(patch.draftSnapshot !== undefined ? { draftSnapshot: patch.draftSnapshot } : {}),
            ...(patch.articleDiffs !== undefined ? { articleDiffs: patch.articleDiffs } : {}),
            ...(patch.title !== undefined ? { title: patch.title } : {}),
            ...(patch.summary !== undefined ? { summary: patch.summary } : {}),
            ...(patch.status !== undefined ? { status: patch.status } : {}),
            ...(patch.layoutReport !== undefined ? { layoutReport: patch.layoutReport } : {}),
            ...(patch.reviewNote !== undefined ? { reviewNote: patch.reviewNote } : {}),
            ...(patch.mergedVersionId !== undefined ? { mergedVersionId: patch.mergedVersionId } : {}),
            ...(patch.sourceJobId !== undefined ? { sourceJobId: patch.sourceJobId } : {}),
            updatedAt: patch.updatedAt ?? new Date(),
          })
          .where(
            and(
              eq(boardDrafts.boardOwnerId, boardOwnerId),
              eq(boardDrafts.boardId, boardId),
              eq(boardDrafts.draftId, draftId),
            ),
          )
          .returning();
        return updated ? toBoardDraftRecord(updated) : null;
      });
    },

    async deleteDraft(boardOwnerId, boardId, draftId, rlsCtx) {
      return run(rlsCtx, async (tx) => {
        const deleted = await tx
          .delete(boardDrafts)
          .where(
            and(
              eq(boardDrafts.boardOwnerId, boardOwnerId),
              eq(boardDrafts.boardId, boardId),
              eq(boardDrafts.draftId, draftId),
            ),
          )
          .returning({ draftId: boardDrafts.draftId });
        return deleted.length > 0;
      });
    },
  };
}

export function createInMemoryBoardDraftRepository(initialDrafts: BoardDraftRecord[] = []) {
  const store = new Map<string, BoardDraftRecord>(
    initialDrafts.map((draft) => [
      `${draft.boardOwnerId}:${draft.boardId}:${draft.draftId}`,
      { ...draft, sourceJobId: draft.sourceJobId ?? null },
    ]),
  );

  const keyFor = (ownerId: string, boardId: string, draftId: string) =>
    `${ownerId}:${boardId}:${draftId}`;

  const sortDrafts = (rows: BoardDraftRecord[]) =>
    [...rows].sort(
      (a, b) =>
        b.updatedAt.getTime() - a.updatedAt.getTime() ||
        b.createdAt.getTime() - a.createdAt.getTime(),
    );

  const repo: BoardDraftRepository & {
    clear(): void;
    all(): BoardDraftRecord[];
  } = {
    clear() {
      store.clear();
    },

    all() {
      return Array.from(store.values()).map((r) => ({ ...r }));
    },

    async listByBoard(boardOwnerId, boardId, options = {}) {
      const matching = Array.from(store.values()).filter((row) => {
        if (row.boardOwnerId !== boardOwnerId || row.boardId !== boardId) return false;
        if (options.status === 'active') return isActiveDraftStatus(row.status);
        if (options.status) return row.status === options.status;
        return true;
      });
      return sortDrafts(matching).map((r) => ({ ...r }));
    },

    async countActiveByBoard(boardOwnerId, boardId) {
      let count = 0;
      for (const row of store.values()) {
        if (
          row.boardOwnerId === boardOwnerId &&
          row.boardId === boardId &&
          isActiveDraftStatus(row.status)
        ) {
          count += 1;
        }
      }
      return count;
    },

    async findById(boardOwnerId, boardId, draftId) {
      const found = store.get(keyFor(boardOwnerId, boardId, draftId));
      return found ? { ...found } : null;
    },

    async findBySourceJobId(sourceJobId) {
      const matching = Array.from(store.values()).filter(
        (row) => (row.sourceJobId ?? null) === sourceJobId,
      );
      const sorted = sortDrafts(matching);
      return sorted[0] ? { ...sorted[0] } : null;
    },

    async findActiveEditingByActor(boardOwnerId, boardId, actorUserId, actorType) {
      const matching = Array.from(store.values()).filter(
        (row) =>
          row.boardOwnerId === boardOwnerId &&
          row.boardId === boardId &&
          row.actorUserId === actorUserId &&
          row.status === 'editing' &&
          (!actorType || row.actorType === actorType),
      );
      const sorted = sortDrafts(matching);
      return sorted[0] ? { ...sorted[0] } : null;
    },

    async insert(record) {
      const copy: BoardDraftRecord = {
        ...record,
        sourceJobId: record.sourceJobId ?? null,
        articleDiffs: record.articleDiffs ? record.articleDiffs.map((e) => ({ ...e })) : null,
      };
      store.set(keyFor(record.boardOwnerId, record.boardId, record.draftId), copy);
      return { ...copy };
    },

    async update(boardOwnerId, boardId, draftId, patch) {
      const key = keyFor(boardOwnerId, boardId, draftId);
      const existing = store.get(key);
      if (!existing) return null;
      const updated: BoardDraftRecord = {
        ...existing,
        ...(patch.draftSnapshot !== undefined ? { draftSnapshot: patch.draftSnapshot } : {}),
        ...(patch.articleDiffs !== undefined ? { articleDiffs: patch.articleDiffs } : {}),
        ...(patch.title !== undefined ? { title: patch.title } : {}),
        ...(patch.summary !== undefined ? { summary: patch.summary } : {}),
        ...(patch.status !== undefined ? { status: patch.status } : {}),
        ...(patch.layoutReport !== undefined ? { layoutReport: patch.layoutReport } : {}),
        ...(patch.reviewNote !== undefined ? { reviewNote: patch.reviewNote } : {}),
        ...(patch.mergedVersionId !== undefined ? { mergedVersionId: patch.mergedVersionId } : {}),
        ...(patch.sourceJobId !== undefined ? { sourceJobId: patch.sourceJobId } : {}),
        updatedAt: patch.updatedAt ?? new Date(),
      };
      store.set(key, updated);
      return { ...updated };
    },

    async deleteDraft(boardOwnerId, boardId, draftId) {
      return store.delete(keyFor(boardOwnerId, boardId, draftId));
    },
  };

  return repo;
}

export type CreateBoardDraftInput = {
  boardOwnerId: string;
  boardId: string;
  baseRevision: number;
  baseSnapshot: unknown;
  draftSnapshot: unknown;
  articleDiffs?: ArticleDraftDiffEntry[] | null;
  title?: string;
  summary?: string;
  status?: 'editing' | 'ready_for_review';
  actorType: DraftActorType;
  actorUserId: string;
  actorName: string;
  layoutReport?: unknown | null;
  sourceJobId?: string | null;
  maxActiveDrafts: number | null;
  rlsCtx?: DbRlsContext;
};

export type CreateBoardDraftResult =
  | {
      ok: true;
      record: BoardDraftRecord;
      summary: BoardDraftSummary;
      detail: BoardDraftDetail;
      activeDraftCount: number;
    }
  | {
      ok: false;
      status: 402;
      error: 'draft_limit_reached';
      maxActiveDrafts: number;
    };

export type BoardDraftService = ReturnType<typeof createBoardDraftService>;

export function createBoardDraftService(
  repo: BoardDraftRepository = createDrizzleBoardDraftRepository(),
  options: { now?: () => Date } = {},
) {
  const getNow = options.now ?? (() => new Date());

  const createDraft = async (input: CreateBoardDraftInput): Promise<CreateBoardDraftResult> => {
    const activeCount = await repo.countActiveByBoard(
      input.boardOwnerId,
      input.boardId,
      input.rlsCtx,
    );
    const quota = checkActiveDraftQuota({
      activeDraftCount: activeCount,
      maxActiveDrafts: input.maxActiveDrafts,
      isUpdatingOwnDraft: false,
    });
    if (!quota.allowed) {
      return {
        ok: false,
        status: 402,
        error: quota.error,
        maxActiveDrafts: quota.maxActiveDrafts,
      };
    }

    const now = getNow();
    const status: DraftStatus =
      input.status === 'ready_for_review' ? 'ready_for_review' : 'editing';
    const record = await repo.insert(
      {
        draftId: createBoardDraftId(),
        boardOwnerId: input.boardOwnerId,
        boardId: input.boardId,
        baseRevision: Math.max(1, Math.floor(input.baseRevision)),
        baseSnapshot: input.baseSnapshot,
        draftSnapshot: input.draftSnapshot,
        articleDiffs: input.articleDiffs ?? null,
        title: (input.title ?? '').trim().slice(0, 140),
        summary: (input.summary ?? '').trim().slice(0, 1000),
        status,
        actorType: input.actorType,
        actorUserId: input.actorUserId,
        actorName: input.actorName.trim().slice(0, 120),
        layoutReport: input.layoutReport ?? null,
        reviewNote: null,
        mergedVersionId: null,
        sourceJobId: input.sourceJobId ?? null,
        createdAt: now,
        updatedAt: now,
      },
      input.rlsCtx,
    );

    const activeDraftCount = await repo.countActiveByBoard(
      input.boardOwnerId,
      input.boardId,
      input.rlsCtx,
    );

    return {
      ok: true,
      record,
      summary: serializeBoardDraftSummary(record),
      detail: serializeBoardDraftDetail(record),
      activeDraftCount,
    };
  };

  /**
   * Used by MCP tools when routing mutations into a Draft: if the same agent actor
   * already owns an `'editing'` draft on this board, updates that draft in place
   * (bypassing Free 1-draft creation limit); otherwise enforces the active draft quota
   * and creates a new draft.
   */
  const upsertAgentDraft = async (
    input: CreateBoardDraftInput,
  ): Promise<
    | (Extract<CreateBoardDraftResult, { ok: true }> & { updatedExisting: boolean })
    | Extract<CreateBoardDraftResult, { ok: false }>
  > => {
    const existingEditing = await repo.findActiveEditingByActor(
      input.boardOwnerId,
      input.boardId,
      input.actorUserId,
      input.actorType,
      input.rlsCtx,
    );

    if (existingEditing) {
      const now = getNow();
      const mergedArticleDiffs = mergeArticleDiffLists(
        existingEditing.articleDiffs,
        input.articleDiffs ?? null,
      );
      const updated = await repo.update(
        input.boardOwnerId,
        input.boardId,
        existingEditing.draftId,
        {
          draftSnapshot: input.draftSnapshot,
          articleDiffs: mergedArticleDiffs,
          ...(input.title ? { title: input.title.trim().slice(0, 140) } : {}),
          ...(input.summary ? { summary: input.summary.trim().slice(0, 1000) } : {}),
          status: input.status ?? 'ready_for_review',
          ...(input.layoutReport !== undefined ? { layoutReport: input.layoutReport } : {}),
          ...(input.sourceJobId !== undefined ? { sourceJobId: input.sourceJobId } : {}),
          updatedAt: now,
        },
        input.rlsCtx,
      );
      if (updated) {
        const activeDraftCount = await repo.countActiveByBoard(
          input.boardOwnerId,
          input.boardId,
          input.rlsCtx,
        );
        return {
          ok: true,
          updatedExisting: true,
          record: updated,
          summary: serializeBoardDraftSummary(updated),
          detail: serializeBoardDraftDetail(updated),
          activeDraftCount,
        };
      }
    }

    const created = await createDraft(input);
    if (!created.ok) return created;
    return {
      ...created,
      updatedExisting: false,
    };
  };

  const listDrafts = async (
    boardOwnerId: string,
    boardId: string,
    options?: ListBoardDraftsOptions,
  ) => {
    const [rows, activeDraftCount] = await Promise.all([
      repo.listByBoard(boardOwnerId, boardId, options),
      repo.countActiveByBoard(boardOwnerId, boardId, options?.rlsCtx),
    ]);
    return {
      drafts: rows.map(serializeBoardDraftSummary),
      activeDraftCount,
    };
  };

  const getDraft = async (
    boardOwnerId: string,
    boardId: string,
    draftId: string,
    rlsCtx?: DbRlsContext,
  ): Promise<BoardDraftRecord | null> => {
    return repo.findById(boardOwnerId, boardId, draftId, rlsCtx);
  };

  const findBySourceJobId = async (
    sourceJobId: string,
    rlsCtx?: DbRlsContext,
  ): Promise<BoardDraftRecord | null> => {
    return repo.findBySourceJobId(sourceJobId, rlsCtx);
  };

  const countActiveDrafts = async (
    boardOwnerId: string,
    boardId: string,
    rlsCtx?: DbRlsContext,
  ): Promise<number> => {
    return repo.countActiveByBoard(boardOwnerId, boardId, rlsCtx);
  };

  const updateDraft = async (
    boardOwnerId: string,
    boardId: string,
    draftId: string,
    patch: {
      draftSnapshot?: unknown;
      articleDiffs?: ArticleDraftDiffEntry[] | null;
      title?: string;
      summary?: string;
      status?: 'editing' | 'ready_for_review' | 'changes_requested';
      layoutReport?: unknown | null;
      reviewNote?: string | null;
    },
    rlsCtx?: DbRlsContext,
  ) => {
    const existing = await repo.findById(boardOwnerId, boardId, draftId, rlsCtx);
    if (!existing) {
      return { ok: false as const, status: 404 as const, error: 'Draft not found' };
    }
    if (existing.status === 'merged' || existing.status === 'discarded') {
      return {
        ok: false as const,
        status: 409 as const,
        error: 'draft_not_editable',
      };
    }

    const updated = await repo.update(
      boardOwnerId,
      boardId,
      draftId,
      {
        ...(patch.draftSnapshot !== undefined ? { draftSnapshot: patch.draftSnapshot } : {}),
        ...(patch.articleDiffs !== undefined ? { articleDiffs: patch.articleDiffs } : {}),
        ...(patch.title !== undefined ? { title: patch.title.trim().slice(0, 140) } : {}),
        ...(patch.summary !== undefined ? { summary: patch.summary.trim().slice(0, 1000) } : {}),
        ...(patch.status !== undefined ? { status: patch.status } : {}),
        ...(patch.layoutReport !== undefined ? { layoutReport: patch.layoutReport } : {}),
        ...(patch.reviewNote !== undefined
          ? { reviewNote: patch.reviewNote === null ? null : patch.reviewNote.trim().slice(0, 1000) }
          : {}),
        updatedAt: getNow(),
      },
      rlsCtx,
    );

    if (!updated) {
      return { ok: false as const, status: 404 as const, error: 'Draft not found' };
    }

    const activeDraftCount = await repo.countActiveByBoard(boardOwnerId, boardId, rlsCtx);
    return {
      ok: true as const,
      record: updated,
      summary: serializeBoardDraftSummary(updated),
      detail: serializeBoardDraftDetail(updated),
      activeDraftCount,
    };
  };

  const markMerged = async (
    boardOwnerId: string,
    boardId: string,
    draftId: string,
    mergedVersionId: string | null,
    rlsCtx?: DbRlsContext,
  ) => {
    const updated = await repo.update(
      boardOwnerId,
      boardId,
      draftId,
      {
        status: 'merged',
        mergedVersionId,
        updatedAt: getNow(),
      },
      rlsCtx,
    );
    if (!updated) return null;
    const activeDraftCount = await repo.countActiveByBoard(boardOwnerId, boardId, rlsCtx);
    return {
      record: updated,
      summary: serializeBoardDraftSummary(updated),
      activeDraftCount,
    };
  };

  const rejectDraft = async (
    boardOwnerId: string,
    boardId: string,
    draftId: string,
    reviewNote: string | null,
    rlsCtx?: DbRlsContext,
  ) => {
    const existing = await repo.findById(boardOwnerId, boardId, draftId, rlsCtx);
    if (!existing) {
      return { ok: false as const, status: 404 as const, error: 'Draft not found' };
    }
    if (existing.status === 'merged' || existing.status === 'discarded') {
      return { ok: false as const, status: 409 as const, error: 'draft_not_editable' };
    }
    const updated = await repo.update(
      boardOwnerId,
      boardId,
      draftId,
      {
        status: 'changes_requested',
        reviewNote: reviewNote ? reviewNote.trim().slice(0, 1000) : null,
        updatedAt: getNow(),
      },
      rlsCtx,
    );
    if (!updated) {
      return { ok: false as const, status: 404 as const, error: 'Draft not found' };
    }
    const activeDraftCount = await repo.countActiveByBoard(boardOwnerId, boardId, rlsCtx);
    return {
      ok: true as const,
      record: updated,
      summary: serializeBoardDraftSummary(updated),
      activeDraftCount,
    };
  };

  const discardDraft = async (
    boardOwnerId: string,
    boardId: string,
    draftId: string,
    rlsCtx?: DbRlsContext,
  ) => {
    const existing = await repo.findById(boardOwnerId, boardId, draftId, rlsCtx);
    if (!existing) {
      return { ok: false as const, status: 404 as const, error: 'Draft not found' };
    }
    if (existing.status === 'merged') {
      return { ok: false as const, status: 409 as const, error: 'draft_already_merged' };
    }
    const updated = await repo.update(
      boardOwnerId,
      boardId,
      draftId,
      {
        status: 'discarded',
        updatedAt: getNow(),
      },
      rlsCtx,
    );
    if (!updated) {
      return { ok: false as const, status: 404 as const, error: 'Draft not found' };
    }
    const activeDraftCount = await repo.countActiveByBoard(boardOwnerId, boardId, rlsCtx);
    return {
      ok: true as const,
      record: updated,
      summary: serializeBoardDraftSummary(updated),
      activeDraftCount,
    };
  };

  return {
    repo,
    createDraft,
    upsertAgentDraft,
    listDrafts,
    getDraft,
    findBySourceJobId,
    countActiveDrafts,
    updateDraft,
    markMerged,
    rejectDraft,
    discardDraft,
  };
}

function mergeArticleDiffLists(
  existing: ArticleDraftDiffEntry[] | null,
  incoming: ArticleDraftDiffEntry[] | null,
): ArticleDraftDiffEntry[] | null {
  if (!existing && !incoming) return null;
  const byId = new Map<string, ArticleDraftDiffEntry>();
  for (const entry of existing ?? []) {
    byId.set(entry.articleId, { ...entry });
  }
  for (const entry of incoming ?? []) {
    const prev = byId.get(entry.articleId);
    if (prev) {
      byId.set(entry.articleId, {
        ...prev,
        title: entry.title,
        draftMarkdown: entry.draftMarkdown,
        ...(entry.draftContentJson !== undefined ? { draftContentJson: entry.draftContentJson } : {}),
      });
    } else {
      byId.set(entry.articleId, { ...entry });
    }
  }
  return Array.from(byId.values());
}

export const defaultBoardDraftService = createBoardDraftService();
