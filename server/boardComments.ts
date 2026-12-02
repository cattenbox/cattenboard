import { randomUUID } from 'node:crypto';
import { and, asc, eq, or } from 'drizzle-orm';
import { db } from './db/client';
import { boardComments, boards } from './db/schema';
import { canCommentOnSharedBoard, isBoardShareId, isBoardShared } from './publicBoards';

export const MAX_COMMENT_BODY_LENGTH = 1000;

export type BoardCommentItem = {
  commentId: string;
  boardId: string;
  parentCommentId?: string | null;
  x: number;
  y: number;
  targetShapeId?: string | null;
  authorUserId: string;
  authorName: string;
  body: string;
  reaction?: string | null;
  resolvedAt?: string | null;
  createdAt: string;
};

export type BoardCommentRecord = {
  commentId: string;
  boardOwnerId: string;
  boardId: string;
  parentCommentId: string | null;
  x: number;
  y: number;
  targetShapeId: string | null;
  authorUserId: string;
  authorName: string;
  body: string;
  reaction: string | null;
  resolvedAt: Date | null;
  createdAt: Date;
};

export type SharedBoardLookup = {
  userId: string;
  boardId: string;
  publicShareId: string | null;
  sharedAt: Date | null;
  shareIncludesArticles: boolean;
  allowPublicComments: boolean;
};

export interface BoardCommentRepository {
  boardExists(ownerId: string, boardId: string): Promise<boolean>;
  findSharedBoard(shareId: string): Promise<SharedBoardLookup | null>;
  listByBoard(ownerId: string, boardId: string): Promise<BoardCommentRecord[]>;
  findById(ownerId: string, boardId: string, commentId: string): Promise<BoardCommentRecord | null>;
  insert(record: BoardCommentRecord): Promise<BoardCommentRecord>;
  update(
    ownerId: string,
    boardId: string,
    commentId: string,
    patch: { resolvedAt?: Date | null; reaction?: string | null },
  ): Promise<BoardCommentRecord | null>;
  deleteComment(ownerId: string, boardId: string, commentId: string): Promise<boolean>;
}

export function createBoardCommentId(): string {
  return `cmt_${randomUUID().replace(/-/g, '')}`;
}

export function sanitizeCommentBody(
  raw: unknown,
): { ok: true; body: string } | { ok: false; error: string } {
  if (typeof raw !== 'string') {
    return { ok: false, error: 'Comment body is required' };
  }
  const cleaned = raw.replace(/\u0000/g, '').trim();
  if (!cleaned) {
    return { ok: false, error: 'Comment body cannot be empty' };
  }
  if (cleaned.length > MAX_COMMENT_BODY_LENGTH) {
    return { ok: false, error: `Comment body must be ${MAX_COMMENT_BODY_LENGTH} characters or fewer` };
  }
  return { ok: true, body: cleaned };
}

export function deriveAuthorName(explicitName: unknown, claims: Record<string, unknown>): string {
  if (typeof explicitName === 'string' && explicitName.trim()) {
    return explicitName.replace(/\u0000/g, '').trim().slice(0, 80);
  }
  const candidates = [claims.name, claims.full_name, claims.username, claims.email];
  for (const candidate of candidates) {
    if (typeof candidate === 'string' && candidate.trim()) {
      return candidate.trim().slice(0, 80);
    }
  }
  return 'Member';
}

export function serializeBoardComment(row: BoardCommentRecord): BoardCommentItem {
  return {
    commentId: row.commentId,
    boardId: row.boardId,
    parentCommentId: row.parentCommentId ?? null,
    x: row.x,
    y: row.y,
    targetShapeId: row.targetShapeId ?? null,
    authorUserId: row.authorUserId,
    authorName: row.authorName,
    body: row.body,
    reaction: row.reaction ?? null,
    resolvedAt: row.resolvedAt ? row.resolvedAt.toISOString() : null,
    createdAt: row.createdAt.toISOString(),
  };
}

export function createDrizzleBoardCommentRepository(database: typeof db = db): BoardCommentRepository {
  return {
    async boardExists(ownerId, boardId) {
      const [row] = await database
        .select({ boardId: boards.boardId })
        .from(boards)
        .where(and(eq(boards.userId, ownerId), eq(boards.boardId, boardId)))
        .limit(1);
      return Boolean(row);
    },

    async findSharedBoard(shareId) {
      if (!isBoardShareId(shareId)) return null;
      const [row] = await database
        .select({
          userId: boards.userId,
          boardId: boards.boardId,
          publicShareId: boards.publicShareId,
          sharedAt: boards.sharedAt,
          shareIncludesArticles: boards.shareIncludesArticles,
          allowPublicComments: boards.allowPublicComments,
        })
        .from(boards)
        .where(eq(boards.publicShareId, shareId))
        .limit(1);
      return row ?? null;
    },

    async listByBoard(ownerId, boardId) {
      return database
        .select()
        .from(boardComments)
        .where(and(eq(boardComments.boardOwnerId, ownerId), eq(boardComments.boardId, boardId)))
        .orderBy(asc(boardComments.createdAt));
    },

    async findById(ownerId, boardId, commentId) {
      const [row] = await database
        .select()
        .from(boardComments)
        .where(
          and(
            eq(boardComments.boardOwnerId, ownerId),
            eq(boardComments.boardId, boardId),
            eq(boardComments.commentId, commentId),
          ),
        )
        .limit(1);
      return row ?? null;
    },

    async insert(record) {
      const [inserted] = await database
        .insert(boardComments)
        .values({
          commentId: record.commentId,
          boardOwnerId: record.boardOwnerId,
          boardId: record.boardId,
          parentCommentId: record.parentCommentId,
          x: record.x,
          y: record.y,
          targetShapeId: record.targetShapeId,
          authorUserId: record.authorUserId,
          authorName: record.authorName,
          body: record.body,
          reaction: record.reaction,
          resolvedAt: record.resolvedAt,
          createdAt: record.createdAt,
        })
        .returning();
      return inserted;
    },

    async update(ownerId, boardId, commentId, patch) {
      const [updated] = await database
        .update(boardComments)
        .set({
          ...(patch.resolvedAt !== undefined ? { resolvedAt: patch.resolvedAt } : {}),
          ...(patch.reaction !== undefined ? { reaction: patch.reaction } : {}),
        })
        .where(
          and(
            eq(boardComments.boardOwnerId, ownerId),
            eq(boardComments.boardId, boardId),
            eq(boardComments.commentId, commentId),
          ),
        )
        .returning();
      return updated ?? null;
    },

    async deleteComment(ownerId, boardId, commentId) {
      const deleted = await database
        .delete(boardComments)
        .where(
          and(
            eq(boardComments.boardOwnerId, ownerId),
            eq(boardComments.boardId, boardId),
            or(
              eq(boardComments.commentId, commentId),
              eq(boardComments.parentCommentId, commentId),
            ),
          ),
        )
        .returning({ commentId: boardComments.commentId });
      return deleted.length > 0;
    },
  };
}

export function createInMemoryBoardCommentRepository(initialBoards: SharedBoardLookup[] = []) {
  const boardsStore = new Map<string, SharedBoardLookup>(
    initialBoards.map((b) => [`${b.userId}:${b.boardId}`, { ...b }]),
  );
  const commentsStore = new Map<string, BoardCommentRecord>();

  const repo: BoardCommentRepository & {
    upsertBoard(board: SharedBoardLookup): void;
  } = {
    upsertBoard(board) {
      boardsStore.set(`${board.userId}:${board.boardId}`, { ...board });
    },

    async boardExists(ownerId, boardId) {
      return boardsStore.has(`${ownerId}:${boardId}`);
    },

    async findSharedBoard(shareId) {
      if (!isBoardShareId(shareId)) return null;
      for (const b of boardsStore.values()) {
        if (b.publicShareId === shareId) return { ...b };
      }
      return null;
    },

    async listByBoard(ownerId, boardId) {
      return Array.from(commentsStore.values())
        .filter((c) => c.boardOwnerId === ownerId && c.boardId === boardId)
        .sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime())
        .map((c) => ({ ...c }));
    },

    async findById(ownerId, boardId, commentId) {
      const found = commentsStore.get(commentId);
      if (!found || found.boardOwnerId !== ownerId || found.boardId !== boardId) return null;
      return { ...found };
    },

    async insert(record) {
      const copy = { ...record };
      commentsStore.set(copy.commentId, copy);
      return { ...copy };
    },

    async update(ownerId, boardId, commentId, patch) {
      const found = commentsStore.get(commentId);
      if (!found || found.boardOwnerId !== ownerId || found.boardId !== boardId) return null;
      if (patch.resolvedAt !== undefined) found.resolvedAt = patch.resolvedAt;
      if (patch.reaction !== undefined) found.reaction = patch.reaction;
      return { ...found };
    },

    async deleteComment(ownerId, boardId, commentId) {
      const target = commentsStore.get(commentId);
      if (!target || target.boardOwnerId !== ownerId || target.boardId !== boardId) return false;
      commentsStore.delete(commentId);
      for (const [id, item] of commentsStore.entries()) {
        if (item.boardOwnerId === ownerId && item.boardId === boardId && item.parentCommentId === commentId) {
          commentsStore.delete(id);
        }
      }
      return true;
    },
  };

  return repo;
}

export type CreateCommentPayload = {
  x?: unknown;
  y?: unknown;
  targetShapeId?: unknown;
  parentCommentId?: unknown;
  body?: unknown;
  authorName?: unknown;
  reaction?: unknown;
};

export type BoardCommentService = ReturnType<typeof createBoardCommentService>;

export function createBoardCommentService(
  repo: BoardCommentRepository = createDrizzleBoardCommentRepository(),
  options: { now?: () => Date } = {},
) {
  const getNow = options.now ?? (() => new Date());

  const listOwnerComments = async (ownerId: string, boardId: string): Promise<BoardCommentItem[]> => {
    const rows = await repo.listByBoard(ownerId, boardId);
    return rows.map(serializeBoardComment);
  };

  const addCommentToBoard = async (
    ownerId: string,
    boardId: string,
    authorUserId: string,
    claims: Record<string, unknown>,
    payload: CreateCommentPayload,
  ): Promise<
    | { status: 'ok'; comment: BoardCommentItem }
    | { status: 'bad_request'; error: string }
    | { status: 'not_found'; error: string }
  > => {
    const bodyCheck = sanitizeCommentBody(payload.body);
    if (!bodyCheck.ok) {
      return { status: 'bad_request', error: bodyCheck.error };
    }

    const parentCommentId =
      typeof payload.parentCommentId === 'string' && payload.parentCommentId.trim()
        ? payload.parentCommentId.trim().slice(0, 80)
        : null;

    let parent: BoardCommentRecord | null = null;
    if (parentCommentId) {
      parent = await repo.findById(ownerId, boardId, parentCommentId);
      if (!parent) {
        return { status: 'not_found', error: 'Parent comment not found' };
      }
    }

    const rawX = payload.x !== undefined ? Number(payload.x) : parent?.x;
    const rawY = payload.y !== undefined ? Number(payload.y) : parent?.y;

    if (typeof rawX !== 'number' || !Number.isFinite(rawX) || typeof rawY !== 'number' || !Number.isFinite(rawY)) {
      return { status: 'bad_request', error: 'Valid numeric x and y coordinates are required' };
    }

    const x = Math.round(Math.max(-1_000_000, Math.min(1_000_000, rawX)));
    const y = Math.round(Math.max(-1_000_000, Math.min(1_000_000, rawY)));

    const targetShapeId =
      typeof payload.targetShapeId === 'string' && payload.targetShapeId.trim()
        ? payload.targetShapeId.trim().slice(0, 120)
        : parent?.targetShapeId ?? null;

    const reaction =
      typeof payload.reaction === 'string' && payload.reaction.trim()
        ? payload.reaction.trim().slice(0, 32)
        : null;

    const created = await repo.insert({
      commentId: createBoardCommentId(),
      boardOwnerId: ownerId,
      boardId,
      parentCommentId,
      x,
      y,
      targetShapeId,
      authorUserId,
      authorName: deriveAuthorName(payload.authorName, claims),
      body: bodyCheck.body,
      reaction,
      resolvedAt: null,
      createdAt: getNow(),
    });

    return { status: 'ok', comment: serializeBoardComment(created) };
  };

  const createOwnerComment = async (
    ownerId: string,
    boardId: string,
    authorUserId: string,
    claims: Record<string, unknown>,
    payload: CreateCommentPayload,
  ) => {
    const exists = await repo.boardExists(ownerId, boardId);
    if (!exists) {
      return { status: 'not_found' as const, error: 'No saved board' };
    }
    return addCommentToBoard(ownerId, boardId, authorUserId, claims, payload);
  };

  const updateOwnerComment = async (
    ownerId: string,
    boardId: string,
    commentId: string,
    input: { resolved?: unknown; reaction?: unknown },
  ): Promise<
    | { status: 'ok'; comment: BoardCommentItem }
    | { status: 'bad_request'; error: string }
    | { status: 'not_found'; error: string }
  > => {
    const patch: { resolvedAt?: Date | null; reaction?: string | null } = {};

    if (input.resolved !== undefined) {
      if (typeof input.resolved !== 'boolean') {
        return { status: 'bad_request', error: 'resolved must be a boolean' };
      }
      patch.resolvedAt = input.resolved ? getNow() : null;
    }

    if (input.reaction !== undefined) {
      if (input.reaction !== null && typeof input.reaction !== 'string') {
        return { status: 'bad_request', error: 'reaction must be a string or null' };
      }
      patch.reaction =
        typeof input.reaction === 'string' && input.reaction.trim()
          ? input.reaction.trim().slice(0, 32)
          : null;
    }

    const updated = await repo.update(ownerId, boardId, commentId, patch);
    if (!updated) {
      return { status: 'not_found', error: 'Comment not found' };
    }
    return { status: 'ok', comment: serializeBoardComment(updated) };
  };

  const deleteOwnerComment = async (
    ownerId: string,
    boardId: string,
    commentId: string,
  ): Promise<boolean> => {
    return repo.deleteComment(ownerId, boardId, commentId);
  };

  const getOwnerComment = async (
    ownerId: string,
    boardId: string,
    commentId: string,
  ): Promise<BoardCommentItem | null> => {
    const row = await repo.findById(ownerId, boardId, commentId);
    return row ? serializeBoardComment(row) : null;
  };

  const listPublicBoardComments = async (
    shareId: string,
  ): Promise<{ status: 'not_found' } | { status: 'ok'; comments: BoardCommentItem[] }> => {
    const board = await repo.findSharedBoard(shareId);
    if (!board || !isBoardShared(board)) {
      return { status: 'not_found' };
    }
    if (!canCommentOnSharedBoard(board)) {
      return { status: 'ok', comments: [] };
    }
    const rows = await repo.listByBoard(board.userId, board.boardId);
    return { status: 'ok', comments: rows.map(serializeBoardComment) };
  };

  const createPublicBoardComment = async (
    shareId: string,
    authorUserId: string,
    claims: Record<string, unknown>,
    payload: CreateCommentPayload,
  ): Promise<
    | { status: 'ok'; comment: BoardCommentItem }
    | { status: 'bad_request'; error: string }
    | { status: 'forbidden'; error: string }
    | { status: 'not_found'; error: string }
  > => {
    const board = await repo.findSharedBoard(shareId);
    if (!board || !isBoardShared(board)) {
      return { status: 'not_found', error: 'Not found' };
    }
    if (!canCommentOnSharedBoard(board)) {
      return { status: 'forbidden', error: 'Public comments are disabled for this board' };
    }

    return addCommentToBoard(board.userId, board.boardId, authorUserId, claims, payload);
  };

  const deletePublicBoardComment = async (
    shareId: string,
    actorUserId: string,
    dataOwnerId: string,
    commentId: string,
  ): Promise<'ok' | 'forbidden' | 'not_found'> => {
    const board = await repo.findSharedBoard(shareId);
    if (!board || !isBoardShared(board)) {
      return 'not_found';
    }
    const comment = await repo.findById(board.userId, board.boardId, commentId);
    if (!comment) {
      return 'not_found';
    }
    if (comment.authorUserId !== actorUserId && board.userId !== dataOwnerId) {
      return 'forbidden';
    }
    const deleted = await repo.deleteComment(board.userId, board.boardId, commentId);
    return deleted ? 'ok' : 'not_found';
  };

  return {
    listOwnerComments,
    getOwnerComment,
    createOwnerComment,
    updateOwnerComment,
    deleteOwnerComment,
    listPublicBoardComments,
    createPublicBoardComment,
    deletePublicBoardComment,
  };
}

export const defaultBoardCommentService = createBoardCommentService();
