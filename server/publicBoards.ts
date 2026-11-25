import { randomUUID } from 'node:crypto';

export type BoardShareState = {
  publicShareId: string | null;
  sharedAt: Date | null;
  shareIncludesArticles: boolean;
  allowPublicComments?: boolean;
};

export type SerializedBoardShare = {
  publicShareId: string | null;
  sharedAt: string | null;
  shareIncludesArticles: boolean;
  allowPublicComments?: boolean;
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

export function canCommentOnSharedBoard(state: BoardShareState) {
  return isBoardShared(state) && Boolean(state.allowPublicComments ?? false);
}

export function applyShareToggle(
  current: BoardShareState,
  input: { enabled: boolean; includeArticles?: boolean; allowPublicComments?: boolean },
  now: Date,
  createId: () => string = createBoardShareId,
): BoardShareState {
  const shareIncludesArticles = input.includeArticles ?? current.shareIncludesArticles;
  const allowPublicComments = input.allowPublicComments ?? current.allowPublicComments;

  if (!input.enabled) {
    return {
      publicShareId: current.publicShareId,
      sharedAt: null,
      shareIncludesArticles,
      ...(allowPublicComments !== undefined ? { allowPublicComments } : {}),
    };
  }

  return {
    publicShareId: current.publicShareId ?? createId(),
    sharedAt: current.sharedAt ?? now,
    shareIncludesArticles,
    ...(allowPublicComments !== undefined ? { allowPublicComments } : {}),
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
    ...(state.allowPublicComments !== undefined ? { allowPublicComments: state.allowPublicComments } : {}),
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
