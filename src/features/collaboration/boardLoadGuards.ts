import type { CollaborationConnectionStatus } from '@/components/collaboration/ConnectionStatusPill';

export type BoardSessionTarget = {
  boardId: string;
  boardOwnerId?: string;
  shareToken?: string;
};

/**
 * Returns true when `openBoardById` should NOT fetch `GET /boards/:id` or wipe
 * the in-memory canvas because the board was just initialized locally
 * (New Board, Template, AI Generate, or JSON Import) or is already active.
 */
export function shouldSkipRemoteBoardLoad(params: {
  targetBoardId: string;
  pendingLocalBoardId: string | null;
  currentBoardId: string;
  collabSessionTarget: BoardSessionTarget | null;
  nextOwnerId?: string;
  nextShareToken?: string;
}): boolean {
  const {
    targetBoardId,
    pendingLocalBoardId,
    currentBoardId,
    collabSessionTarget,
    nextOwnerId,
    nextShareToken,
  } = params;

  // Brand-new / template / AI-generated / imported local board navigating to its route
  if (
    pendingLocalBoardId === targetBoardId &&
    !nextOwnerId &&
    !nextShareToken
  ) {
    return true;
  }

  // Already loaded and connected to this exact remote board & scope
  if (
    targetBoardId === currentBoardId &&
    collabSessionTarget?.boardId === targetBoardId &&
    collabSessionTarget?.boardOwnerId === nextOwnerId &&
    collabSessionTarget?.shareToken === nextShareToken
  ) {
    return true;
  }

  return false;
}

/**
 * When `GET /boards/:id` returns 404, preserve locally created unsaved shapes
 * instead of overwriting them with `[]` and cancelling autosave.
 */
export function shouldPreserveLocalShapesOn404(params: {
  targetBoardId: string;
  currentBoardId: string;
  pendingLocalBoardId: string | null;
  hasUnsavedLocalChanges: boolean;
  localShapeCount: number;
}): boolean {
  if (params.pendingLocalBoardId === params.targetBoardId) {
    return true;
  }
  return (
    params.currentBoardId === params.targetBoardId &&
    (params.hasUnsavedLocalChanges || params.localShapeCount > 0)
  );
}

/**
 * In live collaboration mode for an already-persisted board, Share / Export actions
 * should flush the server Yjs room (`POST /api/boards/:boardId/flush`) instead of
 * sending a stale-revision REST `PUT /boards/:id` that triggers `409 board_conflict`.
 */
export function shouldFlushInsteadOfRestPut(params: {
  remoteSyncActive: boolean;
  wsStatus?: CollaborationConnectionStatus;
  isPersistedOnServer: boolean;
}): boolean {
  return (
    params.remoteSyncActive &&
    params.wsStatus === 'connected' &&
    params.isPersistedOnServer
  );
}

/**
 * Resolves the caller's own workspace ID from their Clerk session.
 * NEVER adopts a foreign `boardOwnerId`!
 */
export function resolveCallerWorkspaceId(
  isSignedIn: boolean | undefined,
  orgId: string | null | undefined,
  fallback = 'default',
): string {
  if (isSignedIn) {
    return orgId && orgId.trim() ? orgId.trim() : 'default';
  }
  return fallback || 'default';
}

/**
 * Resolves the writable workspace scope when saving a recovery personal copy:
 * - If the user has an active Clerk organization, save into their active org (`orgId`).
 * - If the user is in personal space (no orgId), pass `null` so no org `X-Workspace-Id` is forced.
 */
export function resolveRecoveryCopyWorkspaceScope(
  orgId: string | null | undefined,
): string | null {
  return orgId && orgId.trim() && orgId.trim() !== 'default' ? orgId.trim() : null;
}
