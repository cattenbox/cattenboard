import { useCallback, useEffect, useEffectEvent, useLayoutEffect, useRef, useState } from 'react';
import { useMatch, useNavigate } from '@tanstack/react-router';
import type { RouterContext } from '@/routeTree';
import type { BoardShape, BoardSnapshot } from '@/types';
import { createSeedShapes } from '@/boardData';
import { useAppAuth } from '@/lib/appAuth';
import { showToast as notify } from '@/lib/notifications';
import { createBoardId } from '@/features/home/homeUtils';
import { normalizeBoardSnapshot, normalizeSnapshotViewport } from '@/features/ai-jobs/aiJobClientHelpers';
import type { BunWebSocketProvider } from '@/features/collaboration';
import {
  resolveCallerWorkspaceId,
  shouldPreserveLocalShapesOn404,
  shouldSkipRemoteBoardLoad,
  type BoardSessionTarget,
} from '@/features/collaboration/boardLoadGuards';
import { initialBoardViewport, useBoardEditor } from './useBoardEditor';
import { useBoardPersistence } from './useBoardPersistence';
import { boardSaveClient } from './boardSaveClient';

type BoardScope = Omit<BoardSessionTarget, 'boardId'>;
type NewBoardOptions = {
  workspaceId?: string;
  projectId?: string;
  boardId?: string;
  name?: string;
  shapes?: BoardShape[];
  viewport?: BoardSnapshot['viewport'];
};

export function useBoardSession(config: RouterContext, resetBoardUi: () => void) {
  const { authEnabled, apiEndpoint, t, language } = config;
  const { getToken, isSignedIn, orgId, userId } = useAppAuth();
  const navigate = useNavigate();
  const match = useMatch({ from: '/boards/$boardId', shouldThrow: false });
  const routeBoardId = match?.params.boardId;
  const owner = match?.search.owner;
  const share = match?.search.share;
  const editor = useBoardEditor(config);
  const {
    boardId, setBoardId, workspaceId, setWorkspaceId, projectId, setProjectId,
    setBoardName, setPosition, setScale, setSelectedId, setPresenting,
    setActiveTool, setFollowingUserId, markBoardDirty,
  } = editor;
  const { store: collaborationStore, resetHistory, remoteSyncActive } = editor.history;
  const [loading, setLoading] = useState(false);
  const boardRouteActive = Boolean(routeBoardId && boardId === routeBoardId && !loading);
  const boardRouteActiveRef = useRef(boardRouteActive);
  boardRouteActiveRef.current = boardRouteActive;
  const [activeBoardOwnerId, setActiveBoardOwnerId] = useState<string | undefined>(undefined);
  const activeBoardOwnerIdRef = useRef(activeBoardOwnerId);
  activeBoardOwnerIdRef.current = activeBoardOwnerId;
  const [activeShareToken, setActiveShareToken] = useState<string | undefined>(undefined);
  const [collabSessionTarget, setCollabSessionTarget] = useState<BoardSessionTarget | null>(null);
  const [collabProvider, setCollabProvider] = useState<BunWebSocketProvider | null>(null);
  const collabProviderRef = useRef<BunWebSocketProvider | null>(null);
  collabProviderRef.current = collabProvider;
  const currentBoardIdRef = useRef(boardId);
  const pendingLocalBoardIdRef = useRef<string | null>(null);
  // In no-login mode the tab is the only copy of locally edited boards.
  const localBoards = useRef(new Map<string, BoardSnapshot>());
  const routeRequest = useRef<AbortController | null>(null);
  const canUseRealtimeApi = Boolean(apiEndpoint && !apiEndpoint.includes('.invalid'));
  const callerWorkspaceId = resolveCallerWorkspaceId(isSignedIn, orgId, workspaceId);
  const effectiveCurrentBoardOwnerId =
    activeBoardOwnerId ??
    (callerWorkspaceId !== 'default' ? callerWorkspaceId : userId ?? undefined);
  const effectiveCurrentBoardOwnerIdRef = useRef<string | undefined>(effectiveCurrentBoardOwnerId);
  effectiveCurrentBoardOwnerIdRef.current = effectiveCurrentBoardOwnerId;

  const getActiveWorkspaceToken = useCallback(() => {
    return orgId && orgId !== 'default'
      ? getToken({ organizationId: orgId, skipCache: true })
      : getToken();
  }, [getToken, orgId]);

  useEffect(() => {
    if (!isSignedIn) return;
    const ownWorkspace = orgId || 'default';
    if (workspaceId !== ownWorkspace) {
      setWorkspaceId(ownWorkspace);
      setProjectId('default');
    }
  }, [isSignedIn, orgId, workspaceId, setProjectId, setWorkspaceId]);

  const persistence = useBoardPersistence({
    editor, t, apiEndpoint, authEnabled, isSignedIn, getActiveWorkspaceToken, callerWorkspaceId,
    target: { boardId, boardOwnerId: activeBoardOwnerId, shareToken: activeShareToken },
    provider: collabProvider,
    isPersistedOnServer: collabSessionTarget?.boardId === boardId,
    onSaved() {
      pendingLocalBoardIdRef.current = null;
      if (boardRouteActive && canUseRealtimeApi && !collabSessionTarget) {
        setCollabSessionTarget({ boardId, boardOwnerId: activeBoardOwnerId, shareToken: activeShareToken });
      }
    },
    loadLatest: loadLatestBoard,
  });
  const { signal, setSaveStatus, markBoardSaved } = persistence;

  function endSession(flush = true) {
    routeRequest.current?.abort();
    routeRequest.current = null;
    if (!authEnabled && !activeShareToken && !activeBoardOwnerId && persistence.isDirty()) {
      localBoards.current.set(boardId, editor.snapshot);
    }
    persistence.endSession(flush);
    collaborationStore.detachProvider();
    currentBoardIdRef.current = '';
    boardRouteActiveRef.current = false;
    pendingLocalBoardIdRef.current = null;
    setLoading(false);
    setCollabSessionTarget(null);
    setActiveBoardOwnerId(undefined);
    setActiveShareToken(undefined);
    setFollowingUserId(null);
    resetBoardUi();
  }

  function hydrate(snapshot: BoardSnapshot, target?: BoardSessionTarget) {
    const nextWorkspaceId = isSignedIn ? callerWorkspaceId : snapshot.workspaceId || 'default';
    const nextProjectId = snapshot.projectId || 'default';
    const name = snapshot.name || t.appTitle;
    const viewport = normalizeSnapshotViewport(snapshot.viewport);
    currentBoardIdRef.current = snapshot.boardId;
    setBoardId(snapshot.boardId);
    if (!isSignedIn) setWorkspaceId(nextWorkspaceId);
    setProjectId(nextProjectId);
    setBoardName(name);
    if (target) {
      // A cloud document must start at clock zero. SyncStep2 supplies its shapes.
      collaborationStore.reinitializeForRemoteSync();
      setActiveBoardOwnerId(target.boardOwnerId);
      setActiveShareToken(target.shareToken);
      setCollabSessionTarget(target);
    } else {
      resetHistory(snapshot.shapes, {
        version: 1,
        boardId: snapshot.boardId,
        workspaceId: nextWorkspaceId,
        projectId: nextProjectId,
        name,
        language: snapshot.language,
      });
    }
    setScale(viewport.scale);
    setPosition(viewport.position);
    setSelectedId(undefined);
    setActiveTool('select');
    setPresenting(false);
    setSaveStatus('');
    markBoardSaved();
  }

  function openBoard(nextBoardId: string, snapshot: BoardSnapshot, revision?: number) {
    if (signal.aborted) return;
    endSession();
    boardSaveClient.setRevision(nextBoardId, revision);
    const remote = revision !== undefined && canUseRealtimeApi && authEnabled && isSignedIn;
    hydrate({ ...snapshot, boardId: nextBoardId }, remote ? { boardId: nextBoardId } : undefined);
    if (revision === undefined) {
      pendingLocalBoardIdRef.current = nextBoardId;
      markBoardDirty();
    }
  }

  function createNewBoard(options: NewBoardOptions = {}) {
    const nextBoardId = options.boardId || createBoardId();
    openBoard(nextBoardId, {
      version: 1,
      boardId: nextBoardId,
      workspaceId: options.workspaceId ?? callerWorkspaceId,
      projectId: options.projectId ?? 'default',
      name: options.name ?? t.appTitle,
      savedAt: new Date().toISOString(),
      language,
      shapes: options.shapes ?? [],
      viewport: options.viewport ?? initialBoardViewport(),
    });
    return nextBoardId;
  }

  const fetchSavedBoard = async (
    targetBoardId: string,
    scope: BoardScope,
    requestSignal: AbortSignal,
  ) => {
    if (!apiEndpoint) throw new Error('No API endpoint');
    const token = isSignedIn ? await getActiveWorkspaceToken() : null;
    const params = new URLSearchParams();
    if (scope.boardOwnerId) params.set('owner', scope.boardOwnerId);
    if (scope.shareToken) params.set('share', scope.shareToken);
    const query = params.toString() ? `?${params.toString()}` : '';
    const headers: Record<string, string> = {};
    if (token) headers.Authorization = `Bearer ${token}`;
    if (scope.shareToken) headers['X-Share-Token'] = scope.shareToken;
    const response = await fetch(
      `${apiEndpoint.replace(/\/$/, '')}/boards/${encodeURIComponent(targetBoardId)}${query}`,
      { headers, signal: requestSignal },
    );
    if (response.status === 404) return undefined;
    if (response.status === 401 || response.status === 403) {
      const err = new Error('Unauthorized') as Error & { status?: number };
      err.status = response.status;
      throw err;
    }
    if (!response.ok) throw new Error('Failed to load board');

    const data = (await response.json()) as {
      snapshot?: unknown;
      revision?: unknown;
      boardOwnerId?: unknown;
    };
    const normalizedSnapshot = normalizeBoardSnapshot(data.snapshot, { boardId: targetBoardId });
    if (!normalizedSnapshot) throw new Error('Invalid board snapshot');
    return {
      snapshot: normalizedSnapshot,
      revision: typeof data.revision === 'number' ? data.revision : undefined,
      boardOwnerId: typeof data.boardOwnerId === 'string' ? data.boardOwnerId : scope.boardOwnerId,
    };
  };

  async function loadLatestBoard() {
    const saved = await fetchSavedBoard(boardId, {
      boardOwnerId: activeBoardOwnerId, shareToken: activeShareToken,
    }, signal);
    if (signal.aborted) return;
    if (!saved) throw new Error('No saved board');
    boardSaveClient.setRevision(boardId, saved.revision);
    hydrate({ ...saved.snapshot, boardId });
    notify(t.loaded, 'success');
  }

  function restoreVersion(restoredSnapshot: BoardSnapshot, revision?: number) {
    if (signal.aborted) return;
    boardSaveClient.setRevision(boardId, revision);
    if (remoteSyncActive && collabProviderRef.current?.getState().status === 'connected') {
      // The room broadcasts the restored document. Hydrating it again would advance the clock.
      setBoardName(restoredSnapshot.name || t.appTitle);
      setSelectedId(undefined);
      setPresenting(false);
      setSaveStatus('');
      markBoardSaved();
    } else {
      hydrate({ ...restoredSnapshot, boardId });
    }
  }

  async function openBoardById(
    targetBoardId: string,
    scope: BoardScope = {},
    accountChanged = false,
  ) {
    const { boardOwnerId: nextOwnerId, shareToken: nextShareToken } = scope;
    if (!accountChanged && shouldSkipRemoteBoardLoad({
      targetBoardId,
      pendingLocalBoardId: pendingLocalBoardIdRef.current,
      currentBoardId: currentBoardIdRef.current,
      collabSessionTarget,
      nextOwnerId,
      nextShareToken,
    })) return;

    const canAccessCloud = canUseRealtimeApi && Boolean((authEnabled && isSignedIn) || nextShareToken);
    const sameBoard = !accountChanged && targetBoardId === boardId &&
      nextOwnerId === activeBoardOwnerId && nextShareToken === activeShareToken;
    const preserveLocal = sameBoard && shouldPreserveLocalShapesOn404({
      targetBoardId,
      currentBoardId: currentBoardIdRef.current,
      pendingLocalBoardId: pendingLocalBoardIdRef.current,
      hasUnsavedLocalChanges: persistence.isDirty(),
      localShapeCount: collaborationStore.getShapes().length,
    });
    // A change of account invalidates the outgoing credentials as well as the board.
    if (!sameBoard) endSession(!accountChanged);
    if (authEnabled && apiEndpoint && isSignedIn === undefined && !nextShareToken) {
      setLoading(true);
      return;
    }
    if (!canAccessCloud) {
      setLoading(false);
      if (!sameBoard) {
        const local = !authEnabled && !nextShareToken && !nextOwnerId
          ? localBoards.current.get(targetBoardId)
          : undefined;
        hydrate(local ?? {
          version: 1, boardId: targetBoardId, workspaceId: callerWorkspaceId,
          projectId: 'default', name: t.appTitle, savedAt: new Date().toISOString(),
          language, shapes: createSeedShapes(t), viewport: initialBoardViewport(),
        });
      }
      currentBoardIdRef.current = targetBoardId;
      setActiveBoardOwnerId(nextOwnerId);
      setActiveShareToken(nextShareToken);
      return;
    }

    routeRequest.current?.abort();
    const request = new AbortController();
    routeRequest.current = request;
    setLoading(true);
    setSaveStatus(t.loading);
    try {
      const saved = await fetchSavedBoard(targetBoardId, scope, request.signal);
      if (request.signal.aborted) return;
      boardSaveClient.setRevision(targetBoardId, saved?.revision);
      if (saved) {
        pendingLocalBoardIdRef.current = null;
        hydrate({ ...saved.snapshot, boardId: targetBoardId }, {
          boardId: targetBoardId,
          boardOwnerId: saved.boardOwnerId ?? nextOwnerId,
          shareToken: nextShareToken,
        });
      } else {
        setCollabSessionTarget(null);
        setActiveBoardOwnerId(nextOwnerId);
        setActiveShareToken(nextShareToken);
        if (preserveLocal) {
          setSaveStatus('');
          markBoardDirty();
        } else {
          hydrate({
            version: 1, boardId: targetBoardId, workspaceId: callerWorkspaceId,
            projectId, name: t.appTitle, savedAt: new Date().toISOString(),
            language, shapes: [], viewport: initialBoardViewport(),
          });
        }
      }
    } catch (error) {
      if (request.signal.aborted) return;
      const status = (error as { status?: number })?.status;
      if (status === 401 && nextShareToken) {
        void navigate({
          to: '/share/$token',
          params: { token: nextShareToken },
          replace: true,
        });
        return;
      }
      setSaveStatus(t.loadFailed);
      notify(t.loadFailed, 'error');
      void navigate({ to: '/app', search: { section: 'boards' } });
    } finally {
      if (routeRequest.current === request) {
        routeRequest.current = null;
        setLoading(false);
      }
    }
  }

  // Route changes own the room lifetime, independent of lazy page mounts and
  // changes to frame/draft search parameters within the same board.
  const previousRoute = useRef({ onBoard: false, userId, orgId });
  const syncRoute = useEffectEvent(() => {
    const previous = previousRoute.current;
    const accountChanged = previous.userId !== userId || previous.orgId !== orgId;
    previousRoute.current = { onBoard: Boolean(routeBoardId), userId, orgId };
    if (routeBoardId) {
      void openBoardById(routeBoardId, { boardOwnerId: owner, shareToken: share }, accountChanged);
    } else if (previous.onBoard) {
      endSession(!accountChanged);
    }
  });
  useLayoutEffect(() => {
    syncRoute();
  }, [routeBoardId, owner, share, isSignedIn, userId, orgId, apiEndpoint]);

  return {
    editor, persistence, callerWorkspaceId, getActiveWorkspaceToken, canUseRealtimeApi,
    activeBoardOwnerId, activeBoardOwnerIdRef, activeShareToken, effectiveCurrentBoardOwnerId,
    effectiveCurrentBoardOwnerIdRef, currentBoardIdRef, boardRouteActive, boardRouteActiveRef,
    collabSessionTarget, collabProvider, collabProviderRef, setCollabProvider,
    createNewBoard, openBoard, openBoardById, restoreVersion,
  };
}

export type BoardSession = ReturnType<typeof useBoardSession>;
