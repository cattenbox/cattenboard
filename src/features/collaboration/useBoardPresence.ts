import { useCallback, useEffect, useEffectEvent, useMemo, useRef, useState } from 'react';
import {
  buildLocalViewportPresence,
  computeFollowedViewportPosition,
  type CollaborationConnectionStatus,
  type FollowedCollaboratorInfo,
  type UnsyncedRecoveryReason,
} from '@/components/collaboration';
import { boardSaveClient } from '@/features/board/boardSaveClient';
import type { BoardSession } from '@/features/board/useBoardSession';
import { useAppAuth } from '@/lib/appAuth';
import { showToast as notify } from '@/lib/notifications';
import type { RouterContext } from '@/routeTree';
import type { Point } from '@/types';
import {
  canCommentBoard,
  type CollaboratorPresence,
  type CommentControlEvent,
  type DraftEventControlEvent,
  type SeatMode,
} from '@/types/collaboration';
import { BunWebSocketProvider, type CollabRoomRuntimeState } from './BunWebSocketProvider';

export function useBoardPresence(
  session: BoardSession,
  { authEnabled, apiEndpoint, t }: RouterContext,
  handleDraftEvent: (event: DraftEventControlEvent) => void,
) {
  const { isSignedIn, userId, displayName: authDisplayName, avatarUrl: authAvatarUrl } = useAppAuth();
  const {
    boardRouteActive, collabSessionTarget, canUseRealtimeApi, callerWorkspaceId,
    getActiveWorkspaceToken, collabProvider, collabProviderRef, setCollabProvider,
  } = session;
  const { signal } = session.persistence;
  const { setPosition, setScale, followingUserId, setFollowingUserId } = session.editor;
  const {
    collaborationStore, remoteSyncActive, selectedIds, position, scale,
    collabReadOnly, collabRole, collabRemotePresences,
  } = session.editor.context;
  const onDraftEvent = useEffectEvent(handleDraftEvent);
  const tRef = useRef(t);
  tRef.current = t;
  const [collabRuntimeState, setCollabRuntimeState] = useState<CollabRoomRuntimeState | null>(null);
  const [recoveryDialog, setRecoveryDialog] = useState<{
    open: boolean;
    reason: UnsyncedRecoveryReason;
    unsyncedCount: number;
  }>({ open: false, reason: 'revoked', unsyncedCount: 0 });
  const commentListenersRef = useRef<Set<(event: CommentControlEvent) => void>>(new Set());
  const collabDisplayName = authDisplayName?.trim() || (userId ? userId : 'Guest');

  // Attach BunWebSocketProvider whenever we are on a cloud-backed or share-link board route.
  useEffect(() => {
    if (!boardRouteActive || !collabSessionTarget || !canUseRealtimeApi || !apiEndpoint) {
      return undefined;
    }
    const hasAuthAccess = Boolean(authEnabled && isSignedIn);
    const hasShareAccess = Boolean(collabSessionTarget.shareToken);
    if (!hasAuthAccess && !hasShareAccess) {
      return undefined;
    }

    const provider = new BunWebSocketProvider({
      boardId: collabSessionTarget.boardId,
      store: collaborationStore,
      apiEndpoint,
      getToken: hasAuthAccess ? getActiveWorkspaceToken : undefined,
      boardOwnerId: collabSessionTarget.boardOwnerId,
      workspaceId: hasAuthAccess ? callerWorkspaceId : undefined,
      shareToken: collabSessionTarget.shareToken,
      displayName: collabDisplayName,
      avatarUrl: authAvatarUrl ?? undefined,
      onRoomStateChange: (nextState) => {
        if (!signal.aborted) setCollabRuntimeState(nextState);
      },
      onBoardRevision: (revision, revBoardId) => {
        if (!signal.aborted) boardSaveClient.setRevision(revBoardId, revision);
      },
      onCommentEvent: (event) => {
        if (signal.aborted) return;
        for (const listener of commentListenersRef.current) {
          listener(event);
        }
      },
      onDraftEvent: (event) => {
        if (!signal.aborted) onDraftEvent(event);
      },
      onAccessRevoked: (notice) => {
        if (signal.aborted) return;
        if (notice.hasUnsyncedChanges) {
          setRecoveryDialog({
            open: true,
            reason: 'revoked',
            unsyncedCount: notice.unsyncedCount,
          });
        } else {
          notify(tRef.current.collabRecoveryDescriptionRevoked, 'warning');
        }
      },
      onPermissionDowngraded: (notice) => {
        if (signal.aborted) return;
        if (notice.hasUnsyncedChanges) {
          setRecoveryDialog({
            open: true,
            reason: 'downgraded',
            unsyncedCount: notice.unsyncedCount,
          });
        } else {
          notify(tRef.current.collabRoleUpdated, 'info');
        }
      },
    });

    setCollabProvider(provider);
    setCollabRuntimeState(provider.getState());
    const detach = collaborationStore.attachProvider(provider);

    return () => {
      detach();
      provider.destroy();
      setCollabProvider((curr) => (curr === provider ? null : curr));
      setCollabRuntimeState(null);
      setFollowingUserId(null);
      collaborationStore.setPermissionState({
        role: 'owner',
        effectiveMode: 'edit',
        readOnly: false,
      });
    };
  }, [
    apiEndpoint,
    authAvatarUrl,
    authEnabled,
    boardRouteActive,
    callerWorkspaceId,
    canUseRealtimeApi,
    collabDisplayName,
    collabSessionTarget,
    collaborationStore,
    getActiveWorkspaceToken,
    isSignedIn,
    signal,
    setCollabProvider,
    setFollowingUserId,
  ]);

  // Broadcast local selection & viewport changes to Awareness when in a live room.
  useEffect(() => {
    collabProvider?.updateSelection(selectedIds);
  }, [collabProvider, selectedIds]);

  useEffect(() => {
    collabProvider?.updateViewport(
      buildLocalViewportPresence(position, scale, {
        width: window.innerWidth,
        height: window.innerHeight,
      }),
    );
  }, [collabProvider, position.x, position.y, scale]);

  const collabUserId = collabRuntimeState?.userId ?? userId ?? null;
  const collabColor = collabRuntimeState?.color ?? null;
  const collabStatus: CollaborationConnectionStatus = collabRuntimeState?.status ?? 'connected';
  const collabPendingWrites = (collabRuntimeState?.unsyncedLocalEditCount ?? 0) > 0 ||
    (collabRuntimeState?.unsyncedArticleCount ?? 0) > 0;
  const collabShowSyncedFlash = collabRuntimeState?.showSyncedFlash ?? false;
  const collabSeatMode: SeatMode = collabRuntimeState?.seatMode ?? (collabReadOnly ? 'readonly_role' : 'editing');
  const collabCanClaimSeat = collabRuntimeState?.canClaimSeat ?? false;
  const collabClaimingSeat = collabRuntimeState?.claimingSeat ?? false;
  const collabSeatLimit = collabRuntimeState?.maxConcurrentEditors ?? null;
  const collabCanComment = remoteSyncActive ? canCommentBoard(collabRole) : Boolean(isSignedIn);

  const collabOnlineCollaborators = useMemo<CollaboratorPresence[]>(() => {
    if (!remoteSyncActive) return [];
    const list: CollaboratorPresence[] = [];
    if (collabUserId) {
      list.push({
        userId: collabUserId,
        clientId: collaborationStore.doc.clientID,
        displayName: collabDisplayName,
        avatarUrl: authAvatarUrl ?? null,
        color: collabColor ?? '#2563EB',
        role: collabRole,
        seatMode: collabSeatMode,
        actorType: 'human',
        cursor: null,
        selectedShapeIds: selectedIds,
        viewport: { x: position.x, y: position.y, scale },
        lastActiveAt: Date.now(),
      });
    }
    for (const remote of collabRemotePresences) {
      list.push(remote);
    }
    return list;
  }, [
    authAvatarUrl,
    collabColor,
    collabDisplayName,
    collabRemotePresences,
    collabRole,
    collabSeatMode,
    collabUserId,
    collaborationStore.doc.clientID,
    position.x,
    position.y,
    remoteSyncActive,
    scale,
    selectedIds,
  ]);

  const followedCollaborator = useMemo<FollowedCollaboratorInfo | null>(() => {
    if (!followingUserId) return null;
    const match = collabRemotePresences.find((item) => item.userId === followingUserId);
    if (!match) return null;
    return {
      userId: match.userId,
      displayName: match.displayName,
      color: match.color,
      avatarUrl: match.avatarUrl,
      actorType: match.actorType,
    };
  }, [collabRemotePresences, followingUserId]);

  // Clear follow target if followed collaborator leaves the room.
  useEffect(() => {
    if (followingUserId && !followedCollaborator) {
      setFollowingUserId(null);
    }
  }, [followedCollaborator, followingUserId]);

  // Follow collaborator viewport smoothly using world-center conversion (AC-05).
  useEffect(() => {
    if (!followingUserId) return;
    const match = collabRemotePresences.find((item) => item.userId === followingUserId);
    const targetViewport = match?.viewport;
    if (!targetViewport) return;
    if (
      typeof targetViewport.scale === 'number' &&
      Number.isFinite(targetViewport.scale) &&
      typeof targetViewport.x === 'number' &&
      Number.isFinite(targetViewport.x) &&
      typeof targetViewport.y === 'number' &&
      Number.isFinite(targetViewport.y)
    ) {
      const next = computeFollowedViewportPosition(targetViewport, {
        width: window.innerWidth,
        height: window.innerHeight,
      });
      setScale(next.scale);
      setPosition({ x: next.x, y: next.y });
    }
  }, [collabRemotePresences, followingUserId]);

  const handleToggleFollowCollaborator = useCallback((targetUserId: string) => {
    setFollowingUserId((prev) => (prev === targetUserId ? null : targetUserId));
  }, []);

  const handleStopFollowingCollaborator = useCallback(() => {
    setFollowingUserId(null);
  }, []);

  const handleClaimEditSeat = useCallback(() => {
    collabProviderRef.current?.claimEditSeat();
  }, []);

  const handleCursorWorldMove = useCallback((point: Point | null) => {
    collabProviderRef.current?.updateCursor(point ? { x: point.x, y: point.y } : null);
  }, []);

  const subscribeCommentEvent = useCallback((listener: (event: CommentControlEvent) => void) => {
    commentListenersRef.current.add(listener);
    return () => {
      commentListenersRef.current.delete(listener);
    };
  }, []);

  return {
    recoveryDialog,
    closeRecovery: () => setRecoveryDialog((prev) => ({ ...prev, open: false })),
    activeDraftCount: collabRuntimeState?.activeDraftCount ?? 0,
    context: {
      collabProvider, collabCanComment, collabSeatMode, collabStatus, collabShowSyncedFlash, collabPendingWrites,
      collabCanClaimSeat, collabClaimingSeat, collabSeatLimit, collabUserId, collabColor,
      collabDisplayName, collabOnlineCollaborators, followingUserId, followedCollaborator,
      onToggleFollowCollaborator: handleToggleFollowCollaborator,
      onStopFollowingCollaborator: handleStopFollowingCollaborator,
      onClaimEditSeat: handleClaimEditSeat,
      onCursorWorldMove: handleCursorWorldMove,
      subscribeCommentEvent,
    },
  };
}

export type BoardPresence = ReturnType<typeof useBoardPresence>;
