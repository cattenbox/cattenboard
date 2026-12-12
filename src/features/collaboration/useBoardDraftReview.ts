import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { toast } from 'sonner';
import type { RouterContext } from '@/routeTree';
import type { BoardShape, BoardSnapshot, BoardVersionSummary } from '@/types';
import {
  canReviewDraft as canRoleReviewDraft,
  type ArticleDraftDiffEntry,
  type BoardDraftDetail,
  type BoardDraftSummary,
  type DraftConflictResolution,
  type DraftEventControlEvent,
  type DraftThreeWayDiffResult,
  type ShapeDiffItem,
} from '@/types/collaboration';
import { useAppAuth } from '@/lib/appAuth';
import { showToast as notify } from '@/lib/notifications';
import { shouldRefreshActiveAiJobsOnDraftEvent } from '@/features/ai-jobs/aiJobClientHelpers';
import type { useActiveBoardAiJobs } from '@/features/ai-jobs/useActiveBoardAiJobs';
import { boardSaveClient } from '@/features/board/boardSaveClient';
import { enforceFrameStackingOrder } from '@/features/board/frames';
import type { BoardArticles } from '@/features/board/useBoardArticles';
import type { BoardSession } from '@/features/board/useBoardSession';
import type { BoardPresence } from './useBoardPresence';
import {
  applyDraftEventToList, applyDraftMergeLocally, computeThreeWayShapeDiff,
  computeTwoWayShapeDiff, countActiveHumanCollaborators, getBoardDraft,
  getShapeRecordWorldBounds, isUnresolvedConflictsError, listBoardDrafts, mergeBoardDraft,
  readAlwaysPreviewAiDraftPref, rejectBoardDraft, shouldApplyDraftMergeLocally,
  shouldPreferAiDraft, writeAlwaysPreviewAiDraftPref,
} from './index';

export function useBoardDraftReview(
  session: BoardSession,
  articles: BoardArticles,
  presence: BoardPresence,
  jobs: ReturnType<typeof useActiveBoardAiJobs>,
  { t, apiEndpoint, authEnabled }: RouterContext,
) {
  const { orgId, isSignedIn } = useAppAuth();
  const {
    editor, canUseRealtimeApi, boardRouteActive, activeBoardOwnerId, activeShareToken,
    getActiveWorkspaceToken, currentBoardIdRef, collabProviderRef, callerWorkspaceId,
  } = session;
  const { signal } = session.persistence;
  const { boardId, setSelectedIds, setFollowingUserId, setScale, setPosition } = editor;
  const { shapes, scale, collabRole, collabReadOnly, collabEffectiveMode, remoteSyncActive } = editor.context;
  const { getShapes, commitShapes } = editor.history;
  const { splitArticleId, splitPaneWidth } = articles.context;
  const { collabOnlineCollaborators } = presence.context;
  const { allJobs: allTrackedAiJobs, dismissTrackedJob, enqueueTrackedJob, refreshActiveJobs: refreshActiveAiJobs } = jobs;
  const tRef = useRef(t);
  tRef.current = t;
  const [alwaysPreviewAiDraft, setAlwaysPreviewAiDraft] = useState<boolean>(() =>
    readAlwaysPreviewAiDraftPref(),
  );
  const [activeDrafts, setActiveDrafts] = useState<BoardDraftSummary[]>([]);
  const [draftReviewOpen, setDraftReviewOpen] = useState(false);
  const [draftReviewMode, setDraftReviewMode] = useState<'draft' | 'version'>('draft');
  const [activeDraftDetail, setActiveDraftDetail] = useState<BoardDraftDetail | null>(null);
  const [serverConflictDiffPlan, setServerConflictDiffPlan] =
    useState<DraftThreeWayDiffResult | null>(null);
  const [versionDiffMeta, setVersionDiffMeta] = useState<{
    versionId: string;
    label: string;
    revision: number;
    createdAt?: string;
  } | null>(null);
  const [versionDiffSnapshot, setVersionDiffSnapshot] = useState<BoardSnapshot | null>(null);
  const [selectedDiffShapeIds, setSelectedDiffShapeIds] = useState<Set<string>>(new Set());
  const [selectedDiffArticleIds, setSelectedDiffArticleIds] = useState<Set<string>>(new Set());
  const [diffConflictResolutions, setDiffConflictResolutions] = useState<
    Record<string, DraftConflictResolution>
  >({});
  const [focusedDiffShapeId, setFocusedDiffShapeId] = useState<string | null>(null);
  const [draftActionBusy, setDraftActionBusy] = useState(false);
  const [activeArticleDiff, setActiveArticleDiff] = useState<ArticleDraftDiffEntry | null>(null);
  const openDraftReviewRef = useRef<(draftId?: string) => Promise<void>>(async () => {});
  const finalizeAiJobsForDraftRef = useRef<(draftId: string) => void>(() => {});
  finalizeAiJobsForDraftRef.current = (targetDraftId: string) => {
    for (const job of allTrackedAiJobs) {
      if (job.draftId === targetDraftId && job.status === 'waiting_review') {
        dismissTrackedJob(job.jobId);
      }
    }
    void refreshActiveAiJobs();
  };

  function handleDraftEvent(event: DraftEventControlEvent) {
    setActiveDrafts((prev) => applyDraftEventToList(prev, event));
    if (event.action === 'merged' || event.action === 'discarded') {
      finalizeAiJobsForDraftRef.current(event.draft.draftId);
    } else if (shouldRefreshActiveAiJobsOnDraftEvent(event.action)) {
      void refreshActiveAiJobs();
    }
    if (event.draft.draftId === activeDraftDetail?.draftId) {
      if (event.action === 'merged' || event.action === 'discarded') {
        setDraftReviewOpen(false);
        setActiveDraftDetail(null);
        setActiveArticleDiff(null);
        setServerConflictDiffPlan(null);
        notify(
          event.action === 'merged'
            ? tRef.current.draftMergedSuccess
            : tRef.current.draftDiscardedSuccess,
          'info',
        );
      } else {
        void openDraftReviewRef.current(event.draft.draftId);
      }
    }
  }

  const handleToggleAlwaysPreviewAiDraft = useCallback(() => {
    setAlwaysPreviewAiDraft((prev) => {
      const next = !prev;
      writeAlwaysPreviewAiDraftPref(next);
      return next;
    });
  }, []);

  const activeHumanCollaboratorCount = useMemo(
    () => countActiveHumanCollaborators(collabOnlineCollaborators),
    [collabOnlineCollaborators],
  );

  const preferAiDraft = useMemo(
    () =>
      shouldPreferAiDraft({
        alwaysPreviewAiDraft,
        activeHumanCollaboratorCount,
      }),
    [activeHumanCollaboratorCount, alwaysPreviewAiDraft],
  );

  const canReviewDraft = useMemo(() => {
    if (!remoteSyncActive) return !collabReadOnly;
    return canRoleReviewDraft(collabRole) && collabEffectiveMode === 'edit';
  }, [collabEffectiveMode, collabReadOnly, collabRole, remoteSyncActive]);

  const activeDraftCount = Math.max(
    activeDrafts.length,
    presence.activeDraftCount,
  );

  const buildDraftApiScope = useCallback(
    () => ({
      apiEndpoint,
      getToken: authEnabled && isSignedIn ? getActiveWorkspaceToken : undefined,
      boardOwnerId: activeBoardOwnerId,
      shareToken: activeShareToken,
      callerOrgId: orgId,
    }),
    [activeBoardOwnerId, activeShareToken, apiEndpoint, authEnabled, getActiveWorkspaceToken, isSignedIn, orgId],
  );

  const refreshActiveDrafts = useCallback(
    async (targetBoardId = currentBoardIdRef.current) => {
      if (!canUseRealtimeApi || !apiEndpoint || !targetBoardId) return [];
      if (!isSignedIn && !activeShareToken) return [];
      try {
        const res = await listBoardDrafts(targetBoardId, {
          ...buildDraftApiScope(),
          status: 'active',
        });
        const list = Array.isArray(res.drafts) ? res.drafts : [];
        if (!signal.aborted && currentBoardIdRef.current === targetBoardId) {
          setActiveDrafts(list);
        }
        return list;
      } catch {
        return [];
      }
    },
    [activeShareToken, apiEndpoint, buildDraftApiScope, canUseRealtimeApi, isSignedIn, signal],
  );

  // Automatically load pending drafts whenever a cloud-backed board is active
  useEffect(() => {
    if (!boardRouteActive || !canUseRealtimeApi || !apiEndpoint) {
      setActiveDrafts([]);
      return;
    }
    if (!isSignedIn && !activeShareToken) return;
    void refreshActiveDrafts(boardId);
  }, [activeShareToken, apiEndpoint, boardId, boardRouteActive, canUseRealtimeApi, isSignedIn, refreshActiveDrafts]);

  const activeDiffResult = useMemo<DraftThreeWayDiffResult | null>(() => {
    if (!draftReviewOpen) return null;
    if (draftReviewMode === 'version' && versionDiffSnapshot) {
      return computeTwoWayShapeDiff(
        versionDiffSnapshot.shapes,
        shapes,
        versionDiffMeta?.revision ?? 0,
      );
    }
    if (draftReviewMode === 'draft' && activeDraftDetail) {
      if (serverConflictDiffPlan) {
        return serverConflictDiffPlan;
      }
      const baseShapes = Array.isArray(activeDraftDetail.baseSnapshot?.shapes)
        ? activeDraftDetail.baseSnapshot.shapes
        : [];
      const draftShapes = Array.isArray(activeDraftDetail.draftSnapshot?.shapes)
        ? activeDraftDetail.draftSnapshot.shapes
        : [];
      const liveDiff = computeThreeWayShapeDiff(
        baseShapes,
        draftShapes,
        shapes,
        activeDraftDetail.diffPlan?.currentMainRevision ?? activeDraftDetail.baseRevision,
      );
      return liveDiff;
    }
    return null;
  }, [
    activeDraftDetail,
    draftReviewMode,
    draftReviewOpen,
    serverConflictDiffPlan,
    shapes,
    versionDiffMeta?.revision,
    versionDiffSnapshot,
  ]);

  const handleExitDraftReview = useCallback(() => {
    setDraftReviewOpen(false);
    setActiveDraftDetail(null);
    setServerConflictDiffPlan(null);
    setVersionDiffMeta(null);
    setVersionDiffSnapshot(null);
    setFocusedDiffShapeId(null);
    setActiveArticleDiff(null);
  }, []);

  const initializeDraftSelection = useCallback(
    (detail: BoardDraftDetail, currentLiveShapes: readonly BoardShape[]) => {
      const baseShapes = Array.isArray(detail.baseSnapshot?.shapes)
        ? detail.baseSnapshot.shapes
        : [];
      const draftShapes = Array.isArray(detail.draftSnapshot?.shapes)
        ? detail.draftSnapshot.shapes
        : [];
      const computed =
        detail.diffPlan && detail.diffPlan.items.length > 0
          ? detail.diffPlan
          : computeThreeWayShapeDiff(baseShapes, draftShapes, currentLiveShapes, detail.baseRevision);
      setSelectedDiffShapeIds(new Set(computed.items.map((item) => item.shapeId)));
      setSelectedDiffArticleIds(
        new Set((detail.articleDiffs ?? []).map((entry) => entry.articleId)),
      );
      setDiffConflictResolutions({});
      const isPhoneViewport = typeof window !== 'undefined' && window.innerWidth < 640;
      setFocusedDiffShapeId(isPhoneViewport ? null : (computed.items[0]?.shapeId ?? null));
    },
    [],
  );

  const handleOpenDraftReview = useCallback(
    async (targetDraftId?: string) => {
      if (!apiEndpoint || !boardId) return;
      setDraftActionBusy(true);
      try {
        let resolvedId = targetDraftId;
        if (!resolvedId) {
          const list = activeDrafts.length > 0 ? activeDrafts : await refreshActiveDrafts(boardId);
          resolvedId = list[0]?.draftId;
        }
        if (signal.aborted) return;
        if (!resolvedId) {
          notify(tRef.current.draftListEmpty, 'info');
          return;
        }
        const res = await getBoardDraft(boardId, resolvedId, buildDraftApiScope());
        if (signal.aborted) return;
        const detail = res.draft;
        setDraftReviewMode('draft');
        setVersionDiffMeta(null);
        setVersionDiffSnapshot(null);
        setServerConflictDiffPlan(null);
        setActiveDraftDetail(detail);
        initializeDraftSelection(detail, getShapes());
        setDraftReviewOpen(true);
        setSelectedIds([]);
        setActiveArticleDiff(null);
      } catch {
        if (!signal.aborted) notify(tRef.current.loadFailed, 'error');
      } finally {
        if (!signal.aborted) setDraftActionBusy(false);
      }
    },
    [
      activeDrafts,
      signal,
      apiEndpoint,
      boardId,
      buildDraftApiScope,
      getShapes,
      initializeDraftSelection,
      notify,
      refreshActiveDrafts,
    ],
  );
  openDraftReviewRef.current = handleOpenDraftReview;

  const handlePreviewVersionDiff = useCallback(
    (version: BoardVersionSummary, targetSnapshot: BoardSnapshot) => {
      if (signal.aborted) return;
      const diff = computeTwoWayShapeDiff(targetSnapshot.shapes, getShapes(), version.revision);
      setDraftReviewMode('version');
      setActiveDraftDetail(null);
      setServerConflictDiffPlan(null);
      setActiveArticleDiff(null);
      setVersionDiffMeta({
        versionId: version.versionId,
        label: version.label,
        revision: version.revision,
        createdAt: version.createdAt,
      });
      setVersionDiffSnapshot(targetSnapshot);
      setSelectedDiffShapeIds(new Set(diff.items.map((item) => item.shapeId)));
      setSelectedDiffArticleIds(new Set());
      setDiffConflictResolutions({});
      const isPhoneViewport = typeof window !== 'undefined' && window.innerWidth < 640;
      setFocusedDiffShapeId(isPhoneViewport ? null : (diff.items[0]?.shapeId ?? null));
      setDraftReviewOpen(true);
      setSelectedIds([]);
    },
    [getShapes, signal],
  );

  const handleToggleDiffShapeIncluded = useCallback((shapeId: string) => {
    setSelectedDiffShapeIds((prev) => {
      const next = new Set(prev);
      if (next.has(shapeId)) next.delete(shapeId);
      else next.add(shapeId);
      return next;
    });
  }, []);

  const handleToggleAllDiffShapes = useCallback(
    (selectAll: boolean) => {
      if (!activeDiffResult) return;
      setSelectedDiffShapeIds(
        selectAll ? new Set(activeDiffResult.items.map((item) => item.shapeId)) : new Set(),
      );
    },
    [activeDiffResult],
  );

  const handleToggleDiffArticleIncluded = useCallback((articleId: string) => {
    setSelectedDiffArticleIds((prev) => {
      const next = new Set(prev);
      if (next.has(articleId)) next.delete(articleId);
      else next.add(articleId);
      return next;
    });
  }, []);

  const handleResolveDiffConflict = useCallback(
    (shapeId: string, resolution: DraftConflictResolution) => {
      setDiffConflictResolutions((prev) => ({ ...prev, [shapeId]: resolution }));
    },
    [],
  );

  const handleFocusDiffShape = useCallback(
    (item: ShapeDiffItem) => {
      setFocusedDiffShapeId(item.shapeId);
      const bounds = getShapeRecordWorldBounds(
        item.draftShape ?? item.mainShape ?? item.baseShape,
      );
      if (!bounds) return;
      const centerX = bounds.x + bounds.width / 2;
      const centerY = bounds.y + bounds.height / 2;
      const nextScale = Math.min(1.5, Math.max(scale, 0.85));
      const leftInset = 368;
      const rightInset = splitArticleId || activeArticleDiff ? splitPaneWidth + 24 : 24;
      const usableW = Math.max(320, window.innerWidth - leftInset - rightInset);
      const viewportCenterX = leftInset + usableW / 2;
      const viewportCenterY = window.innerHeight / 2;
      setFollowingUserId((prev) => (prev !== null ? null : prev));
      setScale(nextScale);
      setPosition({
        x: viewportCenterX - centerX * nextScale,
        y: viewportCenterY - centerY * nextScale,
      });
    },
    [activeArticleDiff, scale, splitArticleId, splitPaneWidth],
  );

  const handleOpenArticleDiff = useCallback((entry: ArticleDraftDiffEntry) => {
    setActiveArticleDiff(entry);
  }, []);

  const handleCloseArticleDiff = useCallback(() => {
    setActiveArticleDiff(null);
  }, []);

  const handleRoutedToDraft = useCallback(
    (draftSummary: BoardDraftSummary) => {
      if (signal.aborted) return;
      setActiveDrafts((prev) =>
        applyDraftEventToList(prev, { action: 'ready_for_review', draft: draftSummary }),
      );
      toast.info(tRef.current.draftSavedToIsolatedToast, {
        action: {
          label: tRef.current.draftReviewDiffAction,
          onClick: () => {
            if (!signal.aborted) void openDraftReviewRef.current(draftSummary.draftId);
          },
        },
      });
    },
    [signal],
  );

  const handleMergeActiveDraft = useCallback(async () => {
    if (!activeDraftDetail || !activeDiffResult || !canReviewDraft || draftActionBusy) return;
    setDraftActionBusy(true);
    try {
      const acceptedShapeIds = activeDiffResult.items
        .filter((item) => selectedDiffShapeIds.has(item.shapeId))
        .map((item) => item.shapeId);
      const excludedShapeIds = activeDiffResult.items
        .filter((item) => !selectedDiffShapeIds.has(item.shapeId))
        .map((item) => item.shapeId);
      const acceptedArticleIds = (activeDraftDetail.articleDiffs ?? [])
        .filter((entry) => selectedDiffArticleIds.has(entry.articleId))
        .map((entry) => entry.articleId);

      const res = await mergeBoardDraft(
        boardId,
        activeDraftDetail.draftId,
        {
          acceptedShapeIds,
          excludedShapeIds,
          conflictResolutions: diffConflictResolutions,
          acceptedArticleIds,
        },
        buildDraftApiScope(),
      );

      if (signal.aborted) return;
      if (typeof res.revision === 'number') {
        boardSaveClient.setRevision(boardId, res.revision);
      }

      // CRITICAL YJS CLOCK RULE:
      // When WS is connected, NEVER call collabStore.resetShapes(..., HYDRATE_ORIGIN);
      // let the server's authoritative WS 0x00 transaction update collabStore!
      const applyLocally = shouldApplyDraftMergeLocally({
        remoteSyncActive,
        wsStatus: collabProviderRef.current?.getState().status,
      });

      if (applyLocally) {
        const nextShapes =
          res.snapshot && Array.isArray(res.snapshot.shapes)
            ? res.snapshot.shapes
            : applyDraftMergeLocally(getShapes(), activeDiffResult.items, {
                acceptedShapeIds: selectedDiffShapeIds,
                conflictResolutions: diffConflictResolutions,
              });
        commitShapes(enforceFrameStackingOrder(nextShapes));
      }

      if (signal.aborted) return;
      setActiveDrafts((prev) =>
        prev.filter((item) => item.draftId !== activeDraftDetail.draftId),
      );
      finalizeAiJobsForDraftRef.current(activeDraftDetail.draftId);
      handleExitDraftReview();
      notify(tRef.current.draftMergedSuccess, 'success');
      void refreshActiveDrafts(boardId);
    } catch (error) {
      if (signal.aborted) return;
      if (isUnresolvedConflictsError(error) && error.diffPlan) {
        setServerConflictDiffPlan(error.diffPlan);
        setSelectedDiffShapeIds((prev) => {
          const next = new Set(prev);
          for (const item of error.diffPlan!.items) {
            if (item.kind === 'conflict') next.add(item.shapeId);
          }
          return next;
        });
        notify(tRef.current.draftMergeConflictRefresh, 'warning');
      } else {
        notify(tRef.current.saveFailed, 'error');
      }
    } finally {
      if (!signal.aborted) setDraftActionBusy(false);
    }
  }, [
    activeDiffResult,
    activeDraftDetail,
    signal,
    boardId,
    buildDraftApiScope,
    canReviewDraft,
    commitShapes,
    diffConflictResolutions,
    draftActionBusy,
    getShapes,
    handleExitDraftReview,
    notify,
    refreshActiveDrafts,
    remoteSyncActive,
    selectedDiffArticleIds,
    selectedDiffShapeIds,
  ]);

  const handleRequestChangesActiveDraft = useCallback(
    async (reviewNote: string) => {
      if (!activeDraftDetail || !canReviewDraft || draftActionBusy) return;
      setDraftActionBusy(true);
      try {
        const res = await rejectBoardDraft(
          boardId,
          activeDraftDetail.draftId,
          { reviewNote, discard: false },
          buildDraftApiScope(),
        );
        if (signal.aborted) return;
        if (res.draft) {
          setActiveDrafts((prev) =>
            applyDraftEventToList(prev, { action: 'changes_requested', draft: res.draft }),
          );
          setActiveDraftDetail((prev) =>
            prev ? { ...prev, status: res.draft.status, reviewNote: res.draft.reviewNote } : prev,
          );
        }
        if (res.resumedJob) {
          enqueueTrackedJob(res.resumedJob);
        }
        notify(
          tRef.current.draftRequestChangesSuccess,
          res.autoRevisionExhausted ? 'warning' : 'info',
        );
      } catch {
        if (!signal.aborted) notify(tRef.current.saveFailed, 'error');
      } finally {
        if (!signal.aborted) setDraftActionBusy(false);
      }
    },
    [
      activeDraftDetail,
      signal,
      boardId,
      buildDraftApiScope,
      canReviewDraft,
      draftActionBusy,
      enqueueTrackedJob,
      notify,
    ],
  );

  const handleDiscardActiveDraft = useCallback(async () => {
    if (!activeDraftDetail || !canReviewDraft || draftActionBusy) return;
    setDraftActionBusy(true);
    try {
      await rejectBoardDraft(
        boardId,
        activeDraftDetail.draftId,
        { discard: true },
        buildDraftApiScope(),
      );
      if (signal.aborted) return;
      setActiveDrafts((prev) =>
        prev.filter((item) => item.draftId !== activeDraftDetail.draftId),
      );
      finalizeAiJobsForDraftRef.current(activeDraftDetail.draftId);
      handleExitDraftReview();
      notify(tRef.current.draftDiscardedSuccess, 'success');
    } catch {
      if (!signal.aborted) notify(tRef.current.saveFailed, 'error');
    } finally {
      if (!signal.aborted) setDraftActionBusy(false);
    }
  }, [
    activeDraftDetail,
    signal,
    boardId,
    buildDraftApiScope,
    canReviewDraft,
    draftActionBusy,
    handleExitDraftReview,
    notify,
  ]);

  const handleRestorePreviewedVersion = useCallback(async () => {
    if (!versionDiffMeta || !versionDiffSnapshot || !canReviewDraft || draftActionBusy) return;
    if (!apiEndpoint || !isSignedIn) {
      commitShapes(versionDiffSnapshot.shapes);
      handleExitDraftReview();
      notify(tRef.current.versionRestored, 'success');
      return;
    }
    setDraftActionBusy(true);
    try {
      const token = await getActiveWorkspaceToken();
      const headers: Record<string, string> = { 'Content-Type': 'application/json' };
      if (token) headers.Authorization = `Bearer ${token}`;
      if (activeShareToken) headers['X-Share-Token'] = activeShareToken;
      const response = await fetch(
        `${apiEndpoint.replace(/\/$/, '')}/boards/${encodeURIComponent(boardId)}/versions/${encodeURIComponent(versionDiffMeta.versionId)}/restore`,
        {
          method: 'POST',
          headers,
          body: JSON.stringify({
            workspaceId: callerWorkspaceId,
            ...(activeBoardOwnerId ? { boardOwnerId: activeBoardOwnerId } : {}),
            ...(activeShareToken ? { shareToken: activeShareToken } : {}),
          }),
        },
      );
      if (!response.ok) throw new Error('Restore failed');
      const data = (await response.json()) as {
        snapshot?: BoardSnapshot;
        revision?: number;
        board?: { snapshot?: BoardSnapshot; revision?: number };
      };
      if (signal.aborted) return;
      const restoredSnapshot = data.snapshot ?? data.board?.snapshot ?? versionDiffSnapshot;
      const restoredRevision = data.revision ?? data.board?.revision ?? versionDiffMeta.revision;
      boardSaveClient.setRevision(boardId, restoredRevision);
      if (
        shouldApplyDraftMergeLocally({
          remoteSyncActive,
          wsStatus: collabProviderRef.current?.getState().status,
        })
      ) {
        commitShapes(restoredSnapshot.shapes);
      }
      handleExitDraftReview();
      notify(tRef.current.versionRestored, 'success');
    } catch {
      if (!signal.aborted) notify(tRef.current.saveFailed, 'error');
    } finally {
      if (!signal.aborted) setDraftActionBusy(false);
    }
  }, [
    activeBoardOwnerId,
    activeShareToken,
    apiEndpoint,
    boardId,
    callerWorkspaceId,
    canReviewDraft,
    commitShapes,
    draftActionBusy,
    getActiveWorkspaceToken,
    handleExitDraftReview,
    isSignedIn,
    notify,
    remoteSyncActive,
    signal,
    versionDiffMeta,
    versionDiffSnapshot,
  ]);

  function resetReview() {
    setActiveDrafts([]);
    setDraftActionBusy(false);
    handleExitDraftReview();
  }

  return {
    resetReview, handleDraftEvent, refreshActiveDrafts, handleOpenDraftReview, openDraftReviewRef,
    handlePreviewVersionDiff, preferAiDraft, buildDraftApiScope, handleRoutedToDraft,
    context: {
      activeDrafts,
      activeDraftCount,
      draftReviewOpen,
      draftReviewMode,
      activeDraftDetail,
      versionDiffMeta,
      activeDiffResult,
      selectedDiffShapeIds,
      selectedDiffArticleIds,
      diffConflictResolutions,
      focusedDiffShapeId,
      draftActionBusy,
      canReviewDraft,
      activeArticleDiff,
      alwaysPreviewAiDraft,
      onToggleAlwaysPreviewAiDraft: handleToggleAlwaysPreviewAiDraft,
      onOpenDraftReview: (draftId?: string) => void handleOpenDraftReview(draftId),
      onExitDraftReview: handleExitDraftReview,
      onToggleDiffShapeIncluded: handleToggleDiffShapeIncluded,
      onToggleAllDiffShapes: handleToggleAllDiffShapes,
      onToggleDiffArticleIncluded: handleToggleDiffArticleIncluded,
      onResolveDiffConflict: handleResolveDiffConflict,
      onFocusDiffShape: handleFocusDiffShape,
      onOpenArticleDiff: handleOpenArticleDiff,
      onCloseArticleDiff: handleCloseArticleDiff,
      onMergeActiveDraft: handleMergeActiveDraft,
      onRequestChangesActiveDraft: handleRequestChangesActiveDraft,
      onDiscardActiveDraft: handleDiscardActiveDraft,
      onRestorePreviewedVersion: handleRestorePreviewedVersion,
    },
  };
}
