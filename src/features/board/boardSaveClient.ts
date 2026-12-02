import type { BoardSnapshot } from '@/types';

/** The server holds a newer version of the board than the one this tab edited. */
export class BoardConflictError extends Error {
  constructor() {
    super('Board was changed elsewhere');
    this.name = 'BoardConflictError';
  }
}

export type SaveBoardRequest = {
  endpoint: string;
  snapshot: BoardSnapshot;
  getToken: () => Promise<string | null>;
  /** Overwrite whatever the server has, skipping the revision check. */
  force?: boolean;
  /** Optional board owner tenant ID for shared/cross-org boards. */
  boardOwnerId?: string;
  /** Optional share link token for shared board saves. */
  shareToken?: string;
  /** Optional explicit caller workspaceId override (pass `null` to omit workspaceId, e.g. personal copy). */
  workspaceId?: string | null;
};

/**
 * Sends board saves with the revision this tab last saw, so the server can
 * refuse a save that would overwrite newer work from another tab or device.
 *
 * Saves run one at a time: each needs the revision returned by the previous
 * one, otherwise two quick saves from the same tab would conflict with each other.
 */
export function createBoardSaveClient(fetchImpl: typeof fetch = (...args) => fetch(...args)) {
  const revisions = new Map<string, number>();
  let queue: Promise<unknown> = Promise.resolve();

  /** Record the revision loaded from the server; `undefined` forgets it. */
  const setRevision = (boardId: string, revision: number | undefined) => {
    if (typeof revision === 'number' && Number.isInteger(revision) && revision > 0) {
      revisions.set(boardId, revision);
    } else {
      revisions.delete(boardId);
    }
  };

  const getRevision = (boardId: string) => revisions.get(boardId);

  const send = async ({
    endpoint,
    snapshot,
    getToken,
    force,
    boardOwnerId,
    shareToken,
    workspaceId,
  }: SaveBoardRequest) => {
    const boardId = snapshot.boardId;
    const token = await getToken();
    const params = new URLSearchParams();
    if (boardOwnerId) params.set('owner', boardOwnerId);
    const query = params.toString() ? `?${params.toString()}` : '';
    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`,
    };
    if (shareToken) {
      headers['X-Share-Token'] = shareToken;
    }
    const resolvedWorkspaceId =
      workspaceId === null ? undefined : workspaceId !== undefined ? workspaceId : snapshot.workspaceId;
    const response = await fetchImpl(`${endpoint}/boards/${encodeURIComponent(boardId)}${query}`, {
      method: 'PUT',
      headers,
      body: JSON.stringify({
        snapshot,
        ...(resolvedWorkspaceId !== undefined ? { workspaceId: resolvedWorkspaceId } : {}),
        projectId: snapshot.projectId,
        ...(boardOwnerId ? { boardOwnerId } : {}),
        ...(shareToken ? { shareToken } : {}),
        // 0 = "this tab believes the board is not stored yet".
        ...(force ? {} : { baseRevision: revisions.get(boardId) ?? 0 }),
      }),
    });

    if (response.status === 409) throw new BoardConflictError();
    if (!response.ok) throw new Error('Save failed');

    const data = (await response.json().catch(() => ({}))) as { revision?: unknown };
    setRevision(boardId, typeof data.revision === 'number' ? data.revision : undefined);
  };

  const save = (request: SaveBoardRequest): Promise<void> => {
    const result = queue.then(() => send(request));
    queue = result.catch(() => undefined);
    return result;
  };

  return { save, setRevision, getRevision };
}

export const boardSaveClient = createBoardSaveClient();
