import { randomUUID } from 'node:crypto';
import { and, desc, eq, inArray } from 'drizzle-orm';
import { db } from './db/client';
import { boards, boardVersions } from './db/schema';
import { logger } from './logger';
import type { BaseRevision, SaveBoardInput, SaveBoardResult } from './boardSave';

export const AUTO_CHECKPOINT_INTERVAL_MS = 300_000;
export const MAX_VERSIONS_PER_BOARD = 50;

export type BoardVersionSummary = {
  versionId: string;
  boardId: string;
  revision: number;
  label: string;
  shapeCount: number;
  createdAt: string;
};

export type BoardVersionDetail = BoardVersionSummary & {
  snapshot: unknown;
};

export type BoardVersionRecord = {
  versionId: string;
  userId: string;
  boardId: string;
  revision: number;
  label: string;
  snapshot: unknown;
  createdAt: Date;
};

export type CurrentBoardRow = {
  userId: string;
  workspaceId: string;
  projectId: string;
  boardId: string;
  name: string;
  revision: number;
  snapshot: unknown;
};

export interface BoardVersionRepository {
  getLatestCreatedAt(userId: string, boardId: string): Promise<Date | null>;
  insert(record: BoardVersionRecord): Promise<BoardVersionRecord>;
  listByBoard(userId: string, boardId: string): Promise<BoardVersionRecord[]>;
  findById(userId: string, boardId: string, versionId: string): Promise<BoardVersionRecord | null>;
  pruneBeyondLimit(userId: string, boardId: string, maxKeep: number): Promise<number>;
  loadCurrentBoard(userId: string, boardId: string): Promise<CurrentBoardRow | null>;
}

export function createBoardVersionId(): string {
  return `ver_${randomUUID().replace(/-/g, '')}`;
}

export function countSnapshotShapes(snapshot: unknown): number {
  if (!snapshot || typeof snapshot !== 'object') return 0;
  const shapes = (snapshot as { shapes?: unknown }).shapes;
  return Array.isArray(shapes) ? shapes.length : 0;
}

export function shouldRecordBoardVersion(
  latestCreatedAt: Date | null | undefined,
  now: Date,
  checkpointLabel?: string,
  force = false,
): boolean {
  if (force) return true;
  if (typeof checkpointLabel === 'string' && checkpointLabel.trim().length > 0) {
    return true;
  }
  if (!latestCreatedAt) return true;
  return now.getTime() - latestCreatedAt.getTime() >= AUTO_CHECKPOINT_INTERVAL_MS;
}

export function serializeBoardVersionSummary(row: BoardVersionRecord): BoardVersionSummary {
  return {
    versionId: row.versionId,
    boardId: row.boardId,
    revision: row.revision,
    label: row.label,
    shapeCount: countSnapshotShapes(row.snapshot),
    createdAt: row.createdAt.toISOString(),
  };
}

export function serializeBoardVersionDetail(row: BoardVersionRecord): BoardVersionDetail {
  return {
    ...serializeBoardVersionSummary(row),
    snapshot: row.snapshot,
  };
}

export function createDrizzleBoardVersionRepository(database: typeof db = db): BoardVersionRepository {
  return {
    async getLatestCreatedAt(userId, boardId) {
      const [latest] = await database
        .select({ createdAt: boardVersions.createdAt })
        .from(boardVersions)
        .where(and(eq(boardVersions.userId, userId), eq(boardVersions.boardId, boardId)))
        .orderBy(desc(boardVersions.createdAt), desc(boardVersions.revision))
        .limit(1);
      return latest?.createdAt ?? null;
    },

    async insert(record) {
      const [created] = await database
        .insert(boardVersions)
        .values({
          versionId: record.versionId,
          userId: record.userId,
          boardId: record.boardId,
          revision: record.revision,
          label: record.label,
          snapshot: record.snapshot,
          createdAt: record.createdAt,
        })
        .returning();
      return created;
    },

    async listByBoard(userId, boardId) {
      return database
        .select()
        .from(boardVersions)
        .where(and(eq(boardVersions.userId, userId), eq(boardVersions.boardId, boardId)))
        .orderBy(desc(boardVersions.createdAt), desc(boardVersions.revision))
        .limit(MAX_VERSIONS_PER_BOARD);
    },

    async findById(userId, boardId, versionId) {
      const [found] = await database
        .select()
        .from(boardVersions)
        .where(
          and(
            eq(boardVersions.userId, userId),
            eq(boardVersions.boardId, boardId),
            eq(boardVersions.versionId, versionId),
          ),
        )
        .limit(1);
      return found ?? null;
    },

    async pruneBeyondLimit(userId, boardId, maxKeep) {
      const staleRows = await database
        .select({ versionId: boardVersions.versionId })
        .from(boardVersions)
        .where(and(eq(boardVersions.userId, userId), eq(boardVersions.boardId, boardId)))
        .orderBy(desc(boardVersions.createdAt), desc(boardVersions.revision))
        .offset(maxKeep);

      if (staleRows.length === 0) return 0;
      const staleIds = staleRows.map((r) => r.versionId);
      await database.delete(boardVersions).where(inArray(boardVersions.versionId, staleIds));
      return staleIds.length;
    },

    async loadCurrentBoard(userId, boardId) {
      const [board] = await database
        .select({
          userId: boards.userId,
          workspaceId: boards.workspaceId,
          projectId: boards.projectId,
          boardId: boards.boardId,
          name: boards.name,
          revision: boards.revision,
          snapshot: boards.snapshot,
        })
        .from(boards)
        .where(and(eq(boards.userId, userId), eq(boards.boardId, boardId)))
        .limit(1);
      return board ?? null;
    },
  };
}

export function createInMemoryBoardVersionRepository(initialBoards: CurrentBoardRow[] = []) {
  const versionRows: BoardVersionRecord[] = [];
  const boardMap = new Map<string, CurrentBoardRow>(
    initialBoards.map((b) => [`${b.userId}:${b.boardId}`, { ...b }]),
  );

  const sortVersions = (list: BoardVersionRecord[]) =>
    [...list].sort(
      (a, b) => b.createdAt.getTime() - a.createdAt.getTime() || b.revision - a.revision,
    );

  const repo: BoardVersionRepository & {
    setBoard(row: CurrentBoardRow): void;
    getBoard(userId: string, boardId: string): CurrentBoardRow | null;
  } = {
    setBoard(row) {
      boardMap.set(`${row.userId}:${row.boardId}`, { ...row });
    },

    getBoard(userId, boardId) {
      return boardMap.get(`${userId}:${boardId}`) ?? null;
    },

    async getLatestCreatedAt(userId, boardId) {
      const matching = sortVersions(
        versionRows.filter((v) => v.userId === userId && v.boardId === boardId),
      );
      return matching[0]?.createdAt ?? null;
    },

    async insert(record) {
      const copy = { ...record };
      versionRows.push(copy);
      return { ...copy };
    },

    async listByBoard(userId, boardId) {
      return sortVersions(versionRows.filter((v) => v.userId === userId && v.boardId === boardId))
        .slice(0, MAX_VERSIONS_PER_BOARD)
        .map((v) => ({ ...v }));
    },

    async findById(userId, boardId, versionId) {
      const found = versionRows.find(
        (v) => v.userId === userId && v.boardId === boardId && v.versionId === versionId,
      );
      return found ? { ...found } : null;
    },

    async pruneBeyondLimit(userId, boardId, maxKeep) {
      const matching = sortVersions(
        versionRows.filter((v) => v.userId === userId && v.boardId === boardId),
      );
      if (matching.length <= maxKeep) return 0;
      const toRemove = new Set(matching.slice(maxKeep).map((v) => v.versionId));
      let removed = 0;
      for (let i = versionRows.length - 1; i >= 0; i -= 1) {
        if (toRemove.has(versionRows[i].versionId)) {
          versionRows.splice(i, 1);
          removed += 1;
        }
      }
      return removed;
    },

    async loadCurrentBoard(userId, boardId) {
      const row = boardMap.get(`${userId}:${boardId}`);
      return row ? { ...row } : null;
    },
  };

  return repo;
}

export type RecordCheckpointInput = {
  userId: string;
  boardId: string;
  revision: number;
  snapshot: unknown;
  checkpointLabel?: string;
  force?: boolean;
  now?: Date;
};

export type BoardVersionService = ReturnType<typeof createBoardVersionService>;

export function createBoardVersionService(
  repo: BoardVersionRepository = createDrizzleBoardVersionRepository(),
  options: { now?: () => Date; maxKeep?: number } = {},
) {
  const getNow = options.now ?? (() => new Date());
  const maxKeep = options.maxKeep ?? MAX_VERSIONS_PER_BOARD;

  const recordCheckpointIfNeeded = async (
    input: RecordCheckpointInput,
  ): Promise<BoardVersionSummary | null> => {
    const now = input.now ?? getNow();
    const label = typeof input.checkpointLabel === 'string' ? input.checkpointLabel.trim().slice(0, 120) : '';
    const latestCreatedAt = input.force ? null : await repo.getLatestCreatedAt(input.userId, input.boardId);

    if (!shouldRecordBoardVersion(latestCreatedAt, now, label, Boolean(input.force))) {
      return null;
    }

    const inserted = await repo.insert({
      versionId: createBoardVersionId(),
      userId: input.userId,
      boardId: input.boardId,
      revision: input.revision,
      label,
      snapshot: input.snapshot,
      createdAt: now,
    });

    await repo.pruneBeyondLimit(input.userId, input.boardId, maxKeep);
    return serializeBoardVersionSummary(inserted);
  };

  const recordCheckpointSafely = async (input: RecordCheckpointInput): Promise<void> => {
    try {
      await recordCheckpointIfNeeded(input);
    } catch (err) {
      logger.error({ err, boardId: input.boardId }, 'Failed to record board version checkpoint');
    }
  };

  const listVersions = async (
    userId: string,
    boardId: string,
    options?: { limit?: number },
  ): Promise<BoardVersionSummary[]> => {
    const rows = await repo.listByBoard(userId, boardId);
    const bounded =
      typeof options?.limit === 'number' && options.limit >= 0
        ? rows.slice(0, options.limit)
        : rows;
    return bounded.map(serializeBoardVersionSummary);
  };

  /**
   * Checks whether `versionId` exists and falls within the newest `maxVisibleVersions`
   * window (10 on Free tier, 50 on Premium tier).
   */
  const checkVersionVisibility = async (
    userId: string,
    boardId: string,
    versionId: string,
    maxVisibleVersions: number,
  ): Promise<'visible' | 'exceeds_limit' | 'not_found'> => {
    const rows = await repo.listByBoard(userId, boardId);
    const index = rows.findIndex((row) => row.versionId === versionId);
    if (index === -1) return 'not_found';
    return index < maxVisibleVersions ? 'visible' : 'exceeds_limit';
  };

  const getVersion = async (
    userId: string,
    boardId: string,
    versionId: string,
  ): Promise<BoardVersionDetail | null> => {
    const row = await repo.findById(userId, boardId, versionId);
    return row ? serializeBoardVersionDetail(row) : null;
  };

  const createManualCheckpoint = async (
    userId: string,
    boardId: string,
    label?: string,
  ): Promise<BoardVersionSummary | null> => {
    const current = await repo.loadCurrentBoard(userId, boardId);
    if (!current) return null;

    const cleanLabel = typeof label === 'string' && label.trim() ? label.trim().slice(0, 120) : 'Manual checkpoint';
    return recordCheckpointIfNeeded({
      userId,
      boardId,
      revision: current.revision,
      snapshot: current.snapshot,
      checkpointLabel: cleanLabel,
      force: true,
    });
  };

  const restoreVersion = async (
    userId: string,
    boardId: string,
    versionId: string,
    baseRevision: BaseRevision,
    saveBoardFn: (input: SaveBoardInput) => Promise<SaveBoardResult>,
  ): Promise<
    | { status: 'not_found' }
    | { status: 'conflict'; revision: number; updatedAt: Date }
    | { status: 'ok'; snapshot: Record<string, unknown>; revision: number }
  > => {
    const [current, target] = await Promise.all([
      repo.loadCurrentBoard(userId, boardId),
      repo.findById(userId, boardId, versionId),
    ]);

    if (!current || !target) {
      return { status: 'not_found' };
    }

    // Always capture a pre-restore checkpoint of the current board state first.
    await recordCheckpointIfNeeded({
      userId,
      boardId,
      revision: current.revision,
      snapshot: current.snapshot,
      checkpointLabel: `Before restore to r${target.revision}`,
      force: true,
    });

    const targetSnapshotObj =
      target.snapshot && typeof target.snapshot === 'object'
        ? (target.snapshot as Record<string, unknown>)
        : {};
    const restoredName =
      typeof targetSnapshotObj.name === 'string' && targetSnapshotObj.name.trim()
        ? targetSnapshotObj.name.trim()
        : current.name;

    const restoredSnapshot: Record<string, unknown> = {
      ...targetSnapshotObj,
      boardId,
      workspaceId: current.workspaceId,
      projectId: current.projectId,
      name: restoredName,
    };

    const saveResult = await saveBoardFn({
      userId,
      workspaceId: current.workspaceId,
      projectId: current.projectId,
      boardId,
      name: restoredName,
      snapshot: restoredSnapshot,
      baseRevision,
      checkpointLabel: `Restored from r${target.revision}`,
    });

    if (!saveResult.ok) {
      return {
        status: 'conflict',
        revision: saveResult.revision,
        updatedAt: saveResult.updatedAt,
      };
    }

    return {
      status: 'ok',
      snapshot: restoredSnapshot,
      revision: saveResult.revision,
    };
  };

  return {
    recordCheckpointIfNeeded,
    recordCheckpointSafely,
    listVersions,
    checkVersionVisibility,
    getVersion,
    createManualCheckpoint,
    restoreVersion,
  };
}

export const defaultBoardVersionService = createBoardVersionService();

export async function recordBoardVersionForDatabase(
  database: typeof db,
  input: RecordCheckpointInput,
): Promise<void> {
  const service = createBoardVersionService(createDrizzleBoardVersionRepository(database));
  await service.recordCheckpointSafely(input);
}
