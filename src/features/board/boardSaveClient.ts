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
 * Saves for the same board run one at a time so they can advance the revision
 * in order. A slow request never holds up edits on another board.
 */
export function createBoardSaveClient(fetchImpl: typeof fetch = (...args) => fetch(...args)) {
  type RevisionState = { revision?: number; queue: Promise<void> };
  const revisions = new Map<string, RevisionState>();

  const validRevision = (value: unknown) =>
    typeof value === 'number' && Number.isInteger(value) && value > 0 ? value : undefined;

  /** Record the revision loaded from the server; `undefined` forgets it. */
  const setRevision = (boardId: string, revision: number | undefined) => {
    const queue = revisions.get(boardId)?.queue ?? Promise.resolve();
    revisions.set(boardId, { revision: validRevision(revision), queue });
  };

  const getRevision = (boardId: string) => revisions.get(boardId)?.revision;

  const send = async ({
    endpoint,
    snapshot,
    getToken,
    force,
    boardOwnerId,
    shareToken,
    workspaceId,
  }: SaveBoardRequest, state: RevisionState) => {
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
        ...(force ? {} : { baseRevision: state.revision ?? 0 }),
      }),
    });

    if (response.status === 409) throw new BoardConflictError();
    if (!response.ok) throw new Error('Save failed');

    const data = (await response.json().catch(() => ({}))) as { revision?: unknown };
    state.revision = validRevision(data.revision);
  };

  const save = (request: SaveBoardRequest): Promise<void> => {
    // Saves queued together advance one revision chain. A fresh load replaces
    // the chain so old requests cannot adopt or overwrite the new baseline.
    const { boardId } = request.snapshot;
    const state = revisions.get(boardId) ?? { queue: Promise.resolve() };
    revisions.set(boardId, state);
    const result = state.queue.then(() => send(request, state));
    state.queue = result.catch(() => undefined);
    return result;
  };

  return { save, setRevision, getRevision };
}

export const boardSaveClient = createBoardSaveClient();
