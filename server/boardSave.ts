import { and, eq, sql } from 'drizzle-orm';
import { boards } from './db/schema';
import type { db as appDb } from './db/client';
import { recordBoardVersionForDatabase } from './boardVersions';

type BoardDb = typeof appDb;

/**
 * What the client believes is stored, sent with every save:
 *   undefined – no expectation (clients that predate revisions, or an explicit overwrite)
 *   0         – the client believes the board does not exist yet
 *   n > 0     – the revision the client loaded or last saved
 */
export type BaseRevision = number | undefined;

export function parseBaseRevision(value: unknown): { ok: true; baseRevision: BaseRevision } | { ok: false } {
  if (value === undefined || value === null) return { ok: true, baseRevision: undefined };
  if (typeof value === 'number' && Number.isInteger(value) && value >= 0) {
    return { ok: true, baseRevision: value };
  }
  return { ok: false };
}

export type SaveBoardInput = {
  userId: string;
  workspaceId: string;
  projectId: string;
  boardId: string;
  name: string;
  snapshot: unknown;
  baseRevision: BaseRevision;
  checkpointLabel?: string;
};

export type SaveBoardResult =
  | { ok: true; revision: number }
  | { ok: false; conflict: true; revision: number; updatedAt: Date };

export type BoardSaveHookInfo = {
  userId: string;
  boardId: string;
  revision: number;
  snapshot: unknown;
  checkpointLabel?: string;
  now: Date;
};

export function createBoardSaver(
  database: BoardDb,
  options: { onSaved?: (info: BoardSaveHookInfo) => Promise<void> | void } = {},
) {
  const notifySaved =
    options.onSaved ??
    ((info: BoardSaveHookInfo) =>
      recordBoardVersionForDatabase(database, {
        userId: info.userId,
        boardId: info.boardId,
        revision: info.revision,
        snapshot: info.snapshot,
        checkpointLabel: info.checkpointLabel,
        now: info.now,
      }));

  const insertNew = async (input: SaveBoardInput, now: Date) => {
    const [created] = await database
      .insert(boards)
      .values({
        userId: input.userId,
        workspaceId: input.workspaceId,
        projectId: input.projectId,
        boardId: input.boardId,
        name: input.name,
        snapshot: input.snapshot,
        revision: 1,
        updatedAt: now,
      })
      .onConflictDoNothing()
      .returning({ revision: boards.revision });
    return created;
  };

  const readCurrent = async (input: SaveBoardInput) => {
    const [current] = await database
      .select({ revision: boards.revision, updatedAt: boards.updatedAt })
      .from(boards)
      .where(and(eq(boards.userId, input.userId), eq(boards.boardId, input.boardId)))
      .limit(1);
    return current;
  };

  const completeSuccess = async (input: SaveBoardInput, revision: number, now: Date): Promise<SaveBoardResult> => {
    try {
      await notifySaved({
        userId: input.userId,
        boardId: input.boardId,
        revision,
        snapshot: input.snapshot,
        checkpointLabel: input.checkpointLabel,
        now,
      });
    } catch {
      // Checkpoint hook must never fail a successful board save.
    }
    return { ok: true, revision };
  };

  return async function saveBoard(input: SaveBoardInput): Promise<SaveBoardResult> {
    const now = new Date();
    const changes = {
      name: input.name,
      workspaceId: input.workspaceId,
      projectId: input.projectId,
      snapshot: input.snapshot,
      revision: sql`${boards.revision} + 1`,
      updatedAt: now,
    };

    // No expectation: last write wins, as before revisions existed.
    if (input.baseRevision === undefined) {
      const [saved] = await database
        .insert(boards)
        .values({
          userId: input.userId,
          workspaceId: input.workspaceId,
          projectId: input.projectId,
          boardId: input.boardId,
          name: input.name,
          snapshot: input.snapshot,
          revision: 1,
          updatedAt: now,
        })
        .onConflictDoUpdate({ target: [boards.userId, boards.boardId], set: changes })
        .returning({ revision: boards.revision });
      return completeSuccess(input, saved.revision, now);
    }

    if (input.baseRevision > 0) {
      // The revision check and the bump happen in one statement, so two
      // concurrent saves from the same base cannot both succeed.
      const [updated] = await database
        .update(boards)
        .set(changes)
        .where(
          and(
            eq(boards.userId, input.userId),
            eq(boards.boardId, input.boardId),
            eq(boards.revision, input.baseRevision),
          ),
        )
        .returning({ revision: boards.revision });
      if (updated) return completeSuccess(input, updated.revision, now);

      const current = await readCurrent(input);
      if (current) return { ok: false, conflict: true, revision: current.revision, updatedAt: current.updatedAt };
      // The board was deleted elsewhere; saving the open copy recreates it.
    }

    const created = await insertNew(input, now);
    if (created) return completeSuccess(input, created.revision, now);

    const current = await readCurrent(input);
    if (current) return { ok: false, conflict: true, revision: current.revision, updatedAt: current.updatedAt };
    throw new Error('Board save failed: row neither inserted nor found');
  };
}
