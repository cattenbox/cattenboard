import type { JSONContent } from '@tiptap/core';
import { DEFAULT_BOARD_STYLE } from '@/features/board/defaultStyle';
import { createBoardDraft, isDraftLimitReachedError } from '@/features/collaboration';
import { useBoardPresence } from '@/features/collaboration/useBoardPresence';
import { useBoardDraftReview } from '@/features/collaboration/useBoardDraftReview';
import { useBoardSession } from '@/features/board/useBoardSession';
import { useBoardArticles } from '@/features/board/useBoardArticles';
import { useBoardFiles } from '@/features/board/useBoardFiles';
import { useBoardMedia } from '@/features/board/useBoardMedia';
import { createBoardId } from '@/features/home/homeUtils';
import { isTextBearingShape } from '@/features/board/shapeKinds';
import { useAppAuth } from '@/lib/appAuth';
import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { CSSProperties, ReactNode } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { useNavigate, useRouteContext } from '@tanstack/react-router';
import { Dialog } from 'radix-ui';
import { X } from 'lucide-react';
import { AgentSelect } from '@/features/agents/components/AgentSelect';
import { UnsyncedRecoveryDialog } from './components/collaboration';
import { BillingModal } from './components/BillingModal';
import { CommandPalette, type PaletteCommandItem } from './components/CommandPalette';
import type { BoardTemplate } from '@/features/templates/templateCatalog';
import { RichShapeMediaModal } from '@/features/board/components/RichShapeMediaModal';
import { createArticleId, makeExcerpt, textToArticleBlocks } from '@/features/articles/articleContent';
import { deck } from '@/features/board/studio/pages';
import { applyAiClustersToShapes, enforceFrameStackingOrder, type AiClusterGroupInput } from '@/features/board/frames';
import { looksLikeMermaid, parseMermaidToShapes } from '@/features/board/mermaidImport';
import { wouldCreateBoardCycle } from '@/features/board/boardCircularRefs';
import { createId as createShapeId, getFitViewport } from '@/features/board/canvasGeometry';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { toast } from 'sonner';
import { boardSaveClient } from '@/features/board/boardSaveClient';
import { Textarea } from '@/components/ui/textarea';
import { readAiErrorMessage } from '@/lib/apiErrors';
import {
  ARTICLE_REFERENCE_MIN_HEIGHT,
  ARTICLE_REFERENCE_WIDTH,
  getArticleReferenceLayout,
} from './articleLayout';
import { getAgentLayout, getGenerationAgents } from './agents';
import {
  buildGeneratedDiagramShapes,
  findFreeCanvasSpot,
  hasGeneratedDiagramContent,
  offsetGeneratedShapesToPoint,
  type GeneratedDiagram,
} from './diagramGeneration';
import { dismissLoadingToast, showToast, type ToastKind } from '@/lib/notifications';
import { AppContext, type AppContextValue } from './AppContext';
import { useAgentsQuery } from '@/hooks/useAgentsQuery';
import { useBillingStatus } from '@/hooks/useBillingStatus';
import {
  useGenerateBoardMutation,
  type GenerateBoardParams,
} from '@/hooks/useGenerateBoardMutation';
import {
  buildAsyncAiHeaders,
  buildSelectionToDiagramPayload,
  parseAiActionResponse,
} from '@/features/ai-jobs/aiJobApi';
import {
  AiJobStreamSubscriber,
  extractCommittedModeFromJob,
} from '@/features/ai-jobs/useAiJobStream';
import {
  applyDirectAiUndo,
  computeClusterUndoTarget,
  deleteAiJobRetryDescriptor,
  extractDirectAiUndoTarget,
  isActivelyViewingBoardCanvas,
  loadAiJobRetryDescriptor,
  resolveAsyncImageInsertAction,
  resolveNewBoardOpenPayload,
  shouldNavigateToBoardForAiJob,
  shouldSyncDirectAiResultToOpenBoard,
  type AiJobRetryDescriptor,
  type DirectAiUndoTarget,
  type PendingImageInsertTarget,
} from '@/features/ai-jobs/aiJobClientHelpers';
import {
  useActiveBoardAiJobs,
  type AiJobSettledListener,
} from '@/features/ai-jobs/useActiveBoardAiJobs';
import type { CapsuleJobItem } from '@/components/ai-jobs/AiJobProgressCapsule';
import type { AiJobPublicSummary } from '../shared/aiJobs';
import type { AgentLayout, ArticleSummary, BoardShape, Language, WorkspaceSearchResult } from './types';
import type { BoardDraftSummary } from './types/collaboration';

const TemplateGalleryModal = lazy(() =>
  import('@/features/templates/TemplateGalleryModal').then((mod) => ({ default: mod.TemplateGalleryModal })),
);
const ApiTokensModal = lazy(() =>
  import('./components/ApiTokensModal').then((mod) => ({ default: mod.ApiTokensModal })),
);
const VersionHistoryDrawer = lazy(() =>
  import('@/features/board/components/VersionHistoryDrawer').then((mod) => ({ default: mod.VersionHistoryDrawer })),
);
const ImageInsertModal = lazy(() =>
  import('@/features/assets/components/ImageInsertModal').then((mod) => ({ default: mod.ImageInsertModal })),
);
const ArticleInsertModal = lazy(() =>
  import('./components/ArticleInsertModal').then((mod) => ({ default: mod.ArticleInsertModal })),
);
const BoardShareModalHost = lazy(() =>
  import('./components/collaboration/BoardShareModalHost').then((mod) => ({ default: mod.BoardShareModalHost })),
);

type WorkspaceProps = {
  children: ReactNode;
  commandPaletteOpen: boolean;
  setCommandPaletteOpen: (open: boolean) => void;
};

export function App({ children, commandPaletteOpen, setCommandPaletteOpen }: WorkspaceProps) {
  const ctx = useRouteContext({ from: '__root__' });
  const { authEnabled, apiEndpoint, language, t } = ctx;
  const navigate = useNavigate();
  const { getToken, isSignedIn, orgId } = useAppAuth();
  const [imageInsertOpen, setImageInsertOpen] = useState(false);
  const [articleInsertOpen, setArticleInsertOpen] = useState(false);
  const [shareOpen, setShareOpen] = useState(false);
  const [billingModalOpen, setBillingModalOpen] = useState(false);
  const [billingUrgentMode, setBillingUrgentMode] = useState(false);
  const [aiBoardOpen, setAiBoardOpen] = useState(false);
  const [aiBoardPrompt, setAiBoardPrompt] = useState('');
  const [aiBoardAgentId, setAiBoardAgentId] = useState('');
  const [aiBoardInsertCurrent, setAiBoardInsertCurrent] = useState(true);
  const [templateGalleryOpen, setTemplateGalleryOpen] = useState(false);
  const [apiTokensOpen, setApiTokensOpen] = useState(false);
  const [versionHistoryOpen, setVersionHistoryOpen] = useState(false);
  const [commentsVisible, setCommentsVisible] = useState(false);
  const [placingComment, setPlacingComment] = useState(false);
  const [parentBoardStack, setParentBoardStack] = useState<Array<{ boardId: string; name: string }>>([]);

  const tRef = useRef(t);
  tRef.current = t;
  const notify = useCallback((message: string, kind: ToastKind = 'info') => {
    showToast(message, kind);
  }, []);
  const handleUsageLimitExceeded = useCallback(() => {
    setBillingUrgentMode(true);
    setBillingModalOpen(true);
  }, []);

  const billing = useBillingStatus(apiEndpoint);
  const queryClient = useQueryClient();

  const session = useBoardSession(ctx, resetBoardUi);
  const {
    editor, persistence, boardRouteActive, boardRouteActiveRef, currentBoardIdRef,
    callerWorkspaceId, getActiveWorkspaceToken, activeBoardOwnerId, activeBoardOwnerIdRef,
    effectiveCurrentBoardOwnerId, effectiveCurrentBoardOwnerIdRef, activeShareToken,
    openBoard, openBoardById,
  } = session;
  const { boardId, projectId, workspaceId, setSelectedIds, setSelectedId, setPresenting } = editor;
  const { boardName, shapes, selectedShapes, collabReadOnly, collabRole, remoteSyncActive } = editor.context;
  const handleLanguageChange = boardRouteActive ? editor.context.onLanguageChange : ctx.onLanguageChange;
  const { getShapes, commitShapes } = editor.history;
  const { signal, ensureBoardSaved } = persistence;
  const articles = useBoardArticles(session, t);
  const { insertArticleReference, getVisibleBoardCenter, openArticle } = articles;
  const { splitPaneWidth, onToggleSplitArticle: handleToggleSplitArticle } = articles.context;
  const files = useBoardFiles(session, ctx);
  const { importInputRef, handleImportInputChange, handleRecoveryExportJson, handleRecoverySavePersonalCopy } = files;
  const { onExportPng: exportBoardPng, onExportMermaid: exportBoardMermaid } = files.context;
  const media = useBoardMedia(session, articles, ctx);
  const { pdfInputRef, handlePdfInputChange, activeRichMedia, setActiveRichMedia, handleExtractPdfSticky, insertImageFromSource, insertImageFiles } = media;
  const presence = useBoardPresence(session, ctx, (event) => drafts.handleDraftEvent(event));
  const { recoveryDialog } = presence;

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const checkout = params.get('checkout');
    const plan = params.get('plan');
    const checkoutId = params.get('checkout_id');
    if (checkout === 'success' && plan && checkoutId && apiEndpoint) {
      const url = new URL(window.location.href);
      url.searchParams.delete('checkout');
      url.searchParams.delete('plan');
      url.searchParams.delete('checkout_id');
      url.searchParams.delete('order_id');
      url.searchParams.delete('customer_id');
      url.searchParams.delete('subscription_id');
      url.searchParams.delete('product_id');
      window.history.replaceState({}, '', url.pathname + url.search);

      const endpoint = apiEndpoint.replace(/\/$/, '');
      void (async () => {
        try {
          const token = await getToken();
          const res = await fetch(`${endpoint}/billing/verify-checkout`, {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              Authorization: `Bearer ${token}`,
            },
            body: JSON.stringify({ checkoutId }),
          });
          if (res.ok) {
            showToast(t.checkoutSuccess, 'success');
          } else {
            showToast(t.checkoutFailed, 'error');
          }
        } catch {
          showToast(t.checkoutFailed, 'error');
        }
        void billing.refresh();
      })();
    }
  }, []);

  const agentsQuery = useAgentsQuery({
    apiEndpoint,
    workspaceId,
    projectId,
    getToken: getActiveWorkspaceToken,
    enabled: aiBoardOpen && !!isSignedIn,
  });
  const aiBoardAgents = agentsQuery.data ?? [];

  const generateBoardMutation = useGenerateBoardMutation({
    apiEndpoint,
    getToken: getActiveWorkspaceToken,
    callerOrgId: orgId,
    t,
    onUsageLimitExceeded: handleUsageLimitExceeded,
  });
  const aiBoardGenerating = generateBoardMutation.isPending;

  const availableAiBoardAgents = useMemo(
    () => getGenerationAgents(aiBoardAgents),
    [aiBoardAgents],
  );
  useEffect(() => {
    if (!availableAiBoardAgents.length) {
      setAiBoardAgentId('');
    } else if (
      aiBoardAgentId !== '' &&
      !availableAiBoardAgents.some((agent) => agent.agentId === aiBoardAgentId)
    ) {
      setAiBoardAgentId('');
    }
  }, [aiBoardAgentId, availableAiBoardAgents]);

  // Durable AI Jobs manager (Trigger.dev Realtime Streams + Reload Recovery AC-DW-04)
  const aiJobSettledHandlerRef = useRef<AiJobSettledListener>(() => {});
  const pendingAutoOpenNewBoardJobIdsRef = useRef<Set<string>>(new Set());
  const pendingImageInsertTargetsRef = useRef<Map<string, PendingImageInsertTarget>>(new Map());
  const articleImageInsertersRef = useRef<Map<string, (src: string, name: string) => void>>(
    new Map(),
  );

  const registerPendingImageInsertTarget = useCallback(
    (jobId: string, target: PendingImageInsertTarget) => {
      if (!jobId) return;
      pendingImageInsertTargetsRef.current.set(jobId, target);
    },
    [],
  );

  const registerArticleImageInserter = useCallback(
    (targetArticleId: string, inserter: (src: string, name: string) => void) => {
      if (!targetArticleId) return () => {};
      articleImageInsertersRef.current.set(targetArticleId, inserter);
      return () => {
        if (articleImageInsertersRef.current.get(targetArticleId) === inserter) {
          articleImageInsertersRef.current.delete(targetArticleId);
        }
      };
    },
    [],
  );

  const jobs = useActiveBoardAiJobs({
    apiEndpoint,
    getToken: authEnabled && isSignedIn ? getActiveWorkspaceToken : undefined,
    boardId: boardRouteActive ? boardId : null,
    boardOwnerId: activeBoardOwnerId,
    shareToken: activeShareToken,
    callerOrgId: orgId,
    isSignedIn: Boolean(isSignedIn),
    canCancel: !collabReadOnly,
    onJobSettled: (job, meta) => aiJobSettledHandlerRef.current(job, meta),
  });
  const {
    activeStreamingJobs,
    capsuleJobs: aiJobCapsuleItems,
    cancelingJobIds: aiJobCancelingIds,
    enqueueTrackedJob,
    updateTrackedJob,
    updateLiveOverlay,
    cancelTrackedJob,
    dismissTrackedJob,
    getTrackedJob,
    invokeRetryForJob,
    subscribeJobSettled: subscribeAiJobSettled,
  } = jobs;
  const drafts = useBoardDraftReview(session, articles, presence, jobs, ctx);
  const {
    handleOpenDraftReview, handlePreviewVersionDiff, handleRoutedToDraft,
    refreshActiveDrafts, buildDraftApiScope, preferAiDraft, openDraftReviewRef,
  } = drafts;
  const {
    draftReviewOpen, activeDraftDetail, alwaysPreviewAiDraft,
    onToggleAlwaysPreviewAiDraft: handleToggleAlwaysPreviewAiDraft,
  } = drafts.context;

  function resetBoardUi() {
    dismissLoadingToast();
    setAiBoardOpen(false);
    drafts.resetReview();
    openArticle(null);
    setVersionHistoryOpen(false);
    setShareOpen(false);
    setPlacingComment(false);
    setActiveRichMedia(null);
    setImageInsertOpen(false);
    setArticleInsertOpen(false);
    presence.closeRecovery();
  }

  function createNewBoard(scope?: { workspaceId: string; projectId: string }) {
    setParentBoardStack([]);
    return session.createNewBoard(scope);
  }

  const handleDraftLimitReached = useCallback(() => {
    toast.warning(tRef.current.draftLimitReachedTitle, {
      description: tRef.current.draftLimitReachedBody,
      action: {
        label: tRef.current.collabUpgradeCta,
        onClick: () => setBillingModalOpen(true),
      },
    });
  }, []);

  const undoDirectAiWrite = useCallback(
    (target: DirectAiUndoTarget): boolean => {
      const result = applyDirectAiUndo(getShapes(), target, {
        boardRouteActive: boardRouteActiveRef.current,
        currentBoardId: currentBoardIdRef.current,
        currentBoardOwnerId: effectiveCurrentBoardOwnerIdRef.current,
      });
      if (!result.applied) {
        return false;
      }
      commitShapes(enforceFrameStackingOrder(result.shapes));
      setSelectedId(undefined);
      return true;
    },
    [commitShapes, getShapes, setSelectedId],
  );

  const showAiDirectWriteUndoToast = useCallback(
    (message: string, target?: DirectAiUndoTarget) => {
      const hasUndoTarget = Boolean(
        target &&
          ((target.addedShapeIds && target.addedShapeIds.length > 0) ||
            (target.previousShapesById && Object.keys(target.previousShapesById).length > 0)),
      );
      if (!hasUndoTarget || !target) {
        toast.success(message);
        return;
      }
      toast.success(message, {
        action: {
          label: tRef.current.draftUndoAction,
          onClick: () => {
            undoDirectAiWrite(target);
          },
        },
      });
    },
    [undoDirectAiWrite],
  );

  // --- Capability 2: Selection-Aware Context AI ---
  const submitClusterRequest = async (
    items: Array<{ id: string; type: string; text: string }>,
    overrides?: {
      boardId?: string;
      boardOwnerId?: string | null;
      shareToken?: string | null;
      workspaceId?: string;
      projectId?: string;
      language?: Language;
      preferDraft?: boolean;
    },
  ) => {
    if (collabReadOnly) return;
    if (items.length < 2) {
      notify(t.aiClusterNeedMore, 'warning');
      return;
    }
    if (!apiEndpoint) {
      notify(t.noDatabase, 'error');
      return;
    }

    const targetBoardId = overrides?.boardId ?? boardId;
    const targetOwnerId =
      overrides && 'boardOwnerId' in overrides ? (overrides.boardOwnerId ?? undefined) : activeBoardOwnerId;
    const targetShareToken =
      overrides && 'shareToken' in overrides ? (overrides.shareToken ?? undefined) : activeShareToken;
    const targetWorkspaceId = overrides?.workspaceId ?? workspaceId;
    const targetProjectId = overrides?.projectId ?? projectId;
    const targetLanguage = overrides?.language ?? language;
    const targetPreferDraft = overrides?.preferDraft ?? preferAiDraft;

    notify(t.aiClustering, 'loading');
    try {
      const token = await getActiveWorkspaceToken();
      const headers = buildAsyncAiHeaders({
        bearerToken: token,
        shareToken: targetShareToken,
        boardOwnerId: targetOwnerId,
        callerOrgId: orgId,
      });
      const response = await fetch(`${apiEndpoint.replace(/\/$/, '')}/boards/ai-cluster`, {
        method: 'POST',
        headers,
        body: JSON.stringify({
          items,
          language: targetLanguage,
          workspaceId: targetWorkspaceId,
          projectId: targetProjectId,
          boardId: targetBoardId,
          ...(targetOwnerId ? { boardOwnerId: targetOwnerId } : {}),
          preferDraft: targetPreferDraft,
        }),
      });
      if (!response.ok) {
        if (response.status === 402) {
          let errPayload: { code?: string; error?: string } | undefined;
          try {
            errPayload = (await response.clone().json()) as { code?: string; error?: string };
          } catch {
            errPayload = undefined;
          }
          if (errPayload?.code === 'draft_limit_reached' || errPayload?.error === 'draft_limit_reached') {
            handleDraftLimitReached();
            return;
          }
        }
        const msg = await readAiErrorMessage(response, t.boardGenerateFailed, t, handleUsageLimitExceeded);
        throw new Error(msg);
      }
      const parsed = await parseAiActionResponse<{
        routedToDraft?: boolean;
        draft?: BoardDraftSummary;
        clusters?: AiClusterGroupInput[];
        summary?: string;
        actionItems?: string[];
      }>(response);
      if (parsed.kind === 'async') {
        const retryDescriptor: AiJobRetryDescriptor = {
          taskType: 'board-ai-cluster',
          items,
          boardId: targetBoardId,
          boardOwnerId: targetOwnerId ?? null,
          shareToken: targetShareToken ?? null,
          workspaceId: targetWorkspaceId,
          projectId: targetProjectId,
          language: targetLanguage,
          preferDraft: targetPreferDraft,
        };
        enqueueTrackedJob(parsed.job, {
          retryDescriptor,
        });
        notify(t.aiJobStepQueued, 'info');
        return;
      }
      if (signal.aborted) return;
      const data = parsed.data;
      if (data.routedToDraft && data.draft) {
        handleRoutedToDraft(data.draft);
        return;
      }

      const currentShapes = getShapes();
      const result = applyAiClustersToShapes(
        currentShapes,
        data.clusters ?? [],
        data.summary,
        data.actionItems,
        createShapeId,
      );

      if (targetPreferDraft && authEnabled && isSignedIn && apiEndpoint) {
        try {
          const created = await createBoardDraft(
            targetBoardId,
            {
              title: t.aiClustered,
              summary: data.summary || '',
              status: 'ready_for_review',
              actorType: 'ai_builtin',
              actorName: 'Cattenbox AI',
              baseSnapshot: { shapes: currentShapes, title: boardName },
              draftSnapshot: { shapes: result.shapes, title: boardName },
            },
            buildDraftApiScope(),
          );
          handleRoutedToDraft(created.draft);
          return;
        } catch (draftErr) {
          if (isDraftLimitReachedError(draftErr)) {
            handleDraftLimitReached();
            return;
          }
          throw draftErr;
        }
      }

      const undoTarget = computeClusterUndoTarget(currentShapes, result.shapes, {
        boardId: targetBoardId,
        boardOwnerId: effectiveCurrentBoardOwnerIdRef.current ?? null,
      });
      commitShapes(result.shapes);
      if (result.createdFrameIds.length > 0) setSelectedIds(result.createdFrameIds);
      showAiDirectWriteUndoToast(t.aiClustered, undoTarget);
    } catch (err) {
      notify(err instanceof Error ? err.message : t.boardGenerateFailed, 'error');
    }
  };

  const handleAiClusterSelection = async () => {
    if (collabReadOnly) return;
    const items = selectedShapes
      .map((shape) => {
        if (isTextBearingShape(shape) && shape.text?.trim()) {
          return { id: shape.id, type: shape.type, text: shape.text.trim() };
        }
        if (shape.type === 'bookmark') {
          return { id: shape.id, type: shape.type, text: `${shape.title} - ${shape.description}`.trim() };
        }
        if (shape.type === 'pdfPage' && shape.excerptText.trim()) {
          return { id: shape.id, type: shape.type, text: shape.excerptText.trim().slice(0, 400) };
        }
        return null;
      })
      .filter((item): item is NonNullable<typeof item> => item !== null);

    await submitClusterRequest(items);
  };

  const submitSynthesizeArticleRequest = async (input: {
    boardName: string;
    nodes: Array<{ id: string; type: string; title: string }>;
    edges: Array<{ from: string; to: string; label?: string }>;
    boardId?: string;
    boardOwnerId?: string | null;
    shareToken?: string | null;
    workspaceId?: string;
    projectId?: string;
    language?: Language;
    preferDraft?: boolean;
  }) => {
    if (collabReadOnly) return;
    if (input.nodes.length === 0) return;
    if (!apiEndpoint) {
      notify(t.noDatabase, 'error');
      return;
    }

    const targetBoardId = input.boardId ?? boardId;
    const targetOwnerId =
      'boardOwnerId' in input ? (input.boardOwnerId ?? undefined) : activeBoardOwnerId;
    const targetShareToken =
      'shareToken' in input ? (input.shareToken ?? undefined) : activeShareToken;
    const targetWorkspaceId = input.workspaceId ?? workspaceId;
    const targetProjectId = input.projectId ?? projectId;
    const targetLanguage = input.language ?? language;
    const targetPreferDraft = input.preferDraft ?? preferAiDraft;

    notify(t.aiSynthesizingArticle, 'loading');
    try {
      const token = await getActiveWorkspaceToken();
      const headers = buildAsyncAiHeaders({
        bearerToken: token,
        shareToken: targetShareToken,
        boardOwnerId: targetOwnerId,
        callerOrgId: orgId,
      });
      const response = await fetch(`${apiEndpoint.replace(/\/$/, '')}/boards/ai-synthesize-article`, {
        method: 'POST',
        headers,
        body: JSON.stringify({
          boardName: input.boardName,
          nodes: input.nodes,
          edges: input.edges,
          language: targetLanguage,
          workspaceId: targetWorkspaceId,
          projectId: targetProjectId,
          boardId: targetBoardId,
          ...(targetOwnerId ? { boardOwnerId: targetOwnerId } : {}),
          preferDraft: targetPreferDraft,
        }),
      });
      if (!response.ok) {
        if (response.status === 402) {
          let errPayload: { code?: string; error?: string } | undefined;
          try {
            errPayload = (await response.clone().json()) as { code?: string; error?: string };
          } catch {
            errPayload = undefined;
          }
          if (errPayload?.code === 'draft_limit_reached' || errPayload?.error === 'draft_limit_reached') {
            handleDraftLimitReached();
            return;
          }
        }
        const msg = await readAiErrorMessage(response, t.contentGenerateFailed, t, handleUsageLimitExceeded);
        throw new Error(msg);
      }
      const parsed = await parseAiActionResponse<{
        routedToDraft?: boolean;
        draft?: BoardDraftSummary;
        title?: string;
        excerpt?: string;
        markdown?: string;
        content?: JSONContent;
      }>(response);
      if (parsed.kind === 'async') {
        const retryDescriptor: AiJobRetryDescriptor = {
          taskType: 'board-ai-synthesize-article',
          boardName: input.boardName,
          nodes: input.nodes,
          edges: input.edges,
          boardId: targetBoardId,
          boardOwnerId: targetOwnerId ?? null,
          shareToken: targetShareToken ?? null,
          workspaceId: targetWorkspaceId,
          projectId: targetProjectId,
          language: targetLanguage,
          preferDraft: targetPreferDraft,
        };
        enqueueTrackedJob(parsed.job, {
          retryDescriptor,
        });
        notify(t.aiJobStepQueued, 'info');
        return;
      }
      if (signal.aborted) return;
      const data = parsed.data;
      if (data.routedToDraft && data.draft) {
        handleRoutedToDraft(data.draft);
        return;
      }

      const newArticleId = createArticleId();
      const draftTitle = data.title?.trim() || `${input.boardName} - Notes`;
      const draftContent: JSONContent =
        data.content ?? { type: 'doc', content: textToArticleBlocks(data.markdown || '') };
      const draftExcerpt = data.excerpt || makeExcerpt(data.markdown || '');
      const currentShapes = getShapes();
      const spot = findFreeCanvasSpot(currentShapes, getVisibleBoardCenter(), { width: 320, height: 180 });

      if (targetPreferDraft && authEnabled && isSignedIn && apiEndpoint) {
        const cardWidth = ARTICLE_REFERENCE_WIDTH;
        const cardHeight = getArticleReferenceLayout({ title: draftTitle, width: cardWidth }).height;
        const proposedArticleShape: BoardShape = {
          id: `article-${newArticleId}`,
          type: 'article',
          x: spot.x - cardWidth / 2,
          y: spot.y - cardHeight / 2,
          width: cardWidth,
          height: cardHeight,
          articleId: newArticleId,
          title: draftTitle,
          excerpt: draftExcerpt,
        };
        try {
          const created = await createBoardDraft(
            targetBoardId,
            {
              title: draftTitle,
              summary: draftExcerpt,
              status: 'ready_for_review',
              actorType: 'ai_builtin',
              actorName: 'Cattenbox AI',
              baseSnapshot: { shapes: currentShapes, title: input.boardName },
              draftSnapshot: { shapes: [...currentShapes, proposedArticleShape], title: input.boardName },
              articleDiffs: [
                {
                  articleId: newArticleId,
                  title: draftTitle,
                  baseMarkdown: '',
                  draftMarkdown: data.markdown || '',
                  draftContentJson: draftContent,
                },
              ],
            },
            buildDraftApiScope(),
          );
          handleRoutedToDraft(created.draft);
          return;
        } catch (draftErr) {
          if (isDraftLimitReachedError(draftErr)) {
            handleDraftLimitReached();
            return;
          }
          throw draftErr;
        }
      }

      openArticle(newArticleId, { title: draftTitle, content: draftContent });
      insertArticleReference(
        {
          articleId: newArticleId,
          title: draftTitle,
          excerpt: draftExcerpt,
          createdAt: new Date().toISOString(),
          updatedAt: new Date().toISOString(),
        },
        spot,
      );
      showAiDirectWriteUndoToast(t.aiSynthesizedArticle, {
        boardId: targetBoardId,
        boardOwnerId: effectiveCurrentBoardOwnerIdRef.current ?? null,
        addedShapeIds: [`article-${newArticleId}`],
      });
    } catch (err) {
      notify(err instanceof Error ? err.message : t.contentGenerateFailed, 'error');
    }
  };

  const handleAiSynthesizeArticleFromSelection = async () => {
    if (collabReadOnly) return;
    if (selectedShapes.length === 0) return;

    const selectedSet = new Set(selectedShapes.map((s) => s.id));
    const nodes = selectedShapes
      .filter((s) => s.type !== 'connector')
      .map((s) => ({
        id: s.id,
        type: s.type,
        title:
          'text' in s && s.text
            ? s.text
            : 'title' in s && s.title
              ? s.title
              : 'excerptText' in s
                ? s.excerptText.slice(0, 300)
                : s.type,
      }));
    const edges = shapes
      .filter(
        (s): s is Extract<BoardShape, { type: 'connector' }> =>
          s.type === 'connector' && Boolean(s.startBindingId && s.endBindingId && selectedSet.has(s.startBindingId) && selectedSet.has(s.endBindingId)),
      )
      .map((c) => ({ from: c.startBindingId!, to: c.endBindingId!, label: c.label }));

    await submitSynthesizeArticleRequest({ boardName, nodes, edges });
  };

  const handleConvertArticleSelectionToDiagram = async (
    plainText: string,
    overrides?: {
      boardId?: string | null;
      boardOwnerId?: string | null;
      shareToken?: string | null;
      workspaceId?: string;
      projectId?: string;
      language?: Language;
      preferDraft?: boolean;
    },
  ) => {
    if (collabReadOnly) return;
    if (!plainText.trim()) return;
    if (looksLikeMermaid(plainText)) {
      const parsed = parseMermaidToShapes(plainText, getVisibleBoardCenter());
      if (parsed && parsed.shapes.length > 0) {
        commitShapes(enforceFrameStackingOrder([...getShapes(), ...parsed.shapes]));
        setSelectedIds(parsed.shapes.filter((s) => s.type !== 'connector').map((s) => s.id));
        notify(t.mermaidPasted, 'success');
        return;
      }
    }
    if (!apiEndpoint) {
      notify(t.noDatabase, 'error');
      return;
    }

    const targetBoardId =
      overrides && 'boardId' in overrides ? (overrides.boardId ?? undefined) : boardId;
    const targetOwnerId =
      overrides && 'boardOwnerId' in overrides ? (overrides.boardOwnerId ?? undefined) : activeBoardOwnerId;
    const targetShareToken =
      overrides && 'shareToken' in overrides ? (overrides.shareToken ?? undefined) : activeShareToken;
    const targetWorkspaceId = overrides?.workspaceId ?? workspaceId;
    const targetProjectId = overrides?.projectId ?? projectId;
    const targetLanguage = overrides?.language ?? language;
    const targetPreferDraft = overrides?.preferDraft ?? preferAiDraft;

    notify(t.generatingBoard, 'loading');
    try {
      const token = await getActiveWorkspaceToken();
      const headers = buildAsyncAiHeaders({
        bearerToken: token,
        shareToken: targetShareToken,
        boardOwnerId: targetOwnerId,
        callerOrgId: orgId,
      });
      const payload = buildSelectionToDiagramPayload({
        text: plainText,
        language: targetLanguage,
        workspaceId: targetWorkspaceId,
        projectId: targetProjectId,
        boardId: targetBoardId,
        boardOwnerId: targetOwnerId,
        shareToken: targetShareToken,
        preferDraft: targetPreferDraft,
      });
      const response = await fetch(`${apiEndpoint.replace(/\/$/, '')}/articles/ai-selection-to-diagram`, {
        method: 'POST',
        headers,
        body: JSON.stringify(payload),
      });
      if (!response.ok) {
        if (response.status === 402) {
          let errPayload: { code?: string; error?: string } | undefined;
          try {
            errPayload = (await response.clone().json()) as { code?: string; error?: string };
          } catch {
            errPayload = undefined;
          }
          if (errPayload?.code === 'draft_limit_reached' || errPayload?.error === 'draft_limit_reached') {
            handleDraftLimitReached();
            return;
          }
        }
        const msg = await readAiErrorMessage(response, t.boardGenerateFailed, t, handleUsageLimitExceeded);
        throw new Error(msg);
      }
      const parsed = await parseAiActionResponse<{
        routedToDraft?: boolean;
        draft?: BoardDraftSummary;
        board?: { name?: string; diagram?: GeneratedDiagram };
      }>(response);
      if (parsed.kind === 'async') {
        enqueueTrackedJob(parsed.job, {
          retryDescriptor: {
            taskType: 'article-selection-to-diagram',
            text: plainText,
            boardId: targetBoardId ?? null,
            boardOwnerId: targetOwnerId ?? null,
            shareToken: targetShareToken ?? null,
            workspaceId: targetWorkspaceId,
            projectId: targetProjectId,
            language: targetLanguage,
            preferDraft: targetPreferDraft,
          },
        });
        notify(t.aiJobStepQueued, 'info');
        return;
      }
      if (signal.aborted) return;
      const data = parsed.data;
      if (data.routedToDraft && data.draft) {
        handleRoutedToDraft(data.draft);
        return;
      }
      if (!hasGeneratedDiagramContent(data.board?.diagram)) throw new Error(t.boardGenerateFailed);
      const rawShapes = buildGeneratedDiagramShapes(data.board!.diagram, data.board?.name || boardName, 'generic');
      const spot = findFreeCanvasSpot(getShapes(), getVisibleBoardCenter(), { width: 840, height: 520 });
      const shifted = offsetGeneratedShapesToPoint(rawShapes, spot);
      commitShapes(enforceFrameStackingOrder([...getShapes(), ...shifted]));
      setSelectedIds(shifted.filter((s) => s.type !== 'connector').map((s) => s.id));
      showAiDirectWriteUndoToast(t.boardGenerated, {
        boardId: targetBoardId ?? boardId,
        boardOwnerId: effectiveCurrentBoardOwnerIdRef.current ?? null,
        addedShapeIds: shifted.map((s) => s.id),
      });
    } catch (err) {
      notify(err instanceof Error ? err.message : t.boardGenerateFailed, 'error');
    }
  };

  // --- Capability 3: Presentation Mode ---
  const handleStartPresentation = () => {
    const ordered = deck(shapes);
    if (ordered.length === 0) {
      notify(t.noFramesToPresent, 'info');
      return;
    }

    setPresenting(true);
  };

  const handleOpenSubBoard = (boardRefShape: Extract<BoardShape, { type: 'boardRef' }>) => {
    const graph = new Map<string, readonly string[]>([
      [boardId, getShapes().filter((s): s is Extract<BoardShape, { type: 'boardRef' }> => s.type === 'boardRef').map((s) => s.targetBoardId)],
    ]);
    if (wouldCreateBoardCycle(boardRefShape.targetBoardId, boardId, graph) && boardRefShape.targetBoardId === boardId) {
      notify(t.circularBoardRefBlocked, 'warning');
      return;
    }
    setParentBoardStack((prev) => [...prev, { boardId, name: boardName || t.appTitle }]);
    void navigate({ to: '/boards/$boardId', params: { boardId: boardRefShape.targetBoardId } });
  };

  const handleNavigateParentBoard = () => {
    const parent = parentBoardStack[parentBoardStack.length - 1];
    if (!parent) return;
    setParentBoardStack((prev) => prev.slice(0, -1));
    void navigate({ to: '/boards/$boardId', params: { boardId: parent.boardId } });
  };

  const handleSelectTemplate = (template: BoardTemplate) => {
    const pairedArtId = createArticleId();
    const articleCard: BoardShape = {
      id: `article-${pairedArtId}`,
      type: 'article',
      x: 560,
      y: -260,
      width: ARTICLE_REFERENCE_WIDTH,
      height: ARTICLE_REFERENCE_MIN_HEIGHT,
      articleId: pairedArtId,
      title: template.pairedArticle.title,
      excerpt: makeExcerpt(template.pairedArticle.markdown),
    };
    const allShapes = enforceFrameStackingOrder([...template.shapes, articleCard]);

    const nextBoardId = session.createNewBoard({
      projectId,
      name: template.boardName,
      shapes: allShapes,
      viewport: { scale: 0.85, position: { x: window.innerWidth / 2 - 120, y: window.innerHeight / 2 + 20 } },
    });
    openArticle(pairedArtId, {
      title: template.pairedArticle.title,
      content: { type: 'doc', content: textToArticleBlocks(template.pairedArticle.markdown) },
    });
    setTemplateGalleryOpen(false);
    void navigate({ to: '/boards/$boardId', params: { boardId: nextBoardId } });
  };

  function createGeneratedBoard(name: string, shapes: BoardShape[], id?: string) {
    return session.createNewBoard({
      boardId: id,
      name,
      shapes,
      projectId,
      viewport: { scale: 1, position: { x: window.innerWidth / 2, y: window.innerHeight / 2 + 20 } },
    });
  }

  const buildGeneratedBoardShapes = (
    articles: Array<Pick<ArticleSummary, 'articleId' | 'title' | 'excerpt'>>,
    name: string,
    layout: AgentLayout,
  ): BoardShape[] => {
    const cardWidth = ARTICLE_REFERENCE_WIDTH;
    const cardHeights = articles.map(
      (article) =>
        getArticleReferenceLayout({ title: article.title, width: cardWidth })
          .height,
    );
    const cardHeight = Math.max(ARTICLE_REFERENCE_MIN_HEIGHT, ...cardHeights);
    const gapX = layout === 'travel' ? 92 : 72;
    const gapY = layout === 'travel' ? 78 : 68;
    const columns =
      layout === 'travel'
        ? Math.min(4, Math.max(1, articles.length))
        : Math.min(3, Math.max(1, articles.length));
    const rows = Math.ceil(articles.length / columns);
    const totalWidth = columns * cardWidth + (columns - 1) * gapX;
    const startX = -totalWidth / 2;
    const startY =
      rows > 1 ? (-rows * (cardHeight + gapY)) / 2 : -cardHeight / 2;
    const articleShapes = articles.map(
      (article, index): Extract<BoardShape, { type: 'article' }> => {
        const column = index % columns;
        const row = Math.floor(index / columns);
        const yOffset = layout === 'travel' && row % 2 === 1 ? 26 : 0;
        return {
          id: `article-${article.articleId}`,
          type: 'article',
          x: startX + column * (cardWidth + gapX),
          y: startY + row * (cardHeight + gapY) + yOffset,
          width: cardWidth,
          height: cardHeights[index] ?? cardHeight,
          articleId: article.articleId,
          title: article.title,
          excerpt: article.excerpt,
        };
      },
    );
    const connectors = articleShapes
      .slice(0, -1)
      .map((shape, index): BoardShape => {
        const next = articleShapes[index + 1];
        return {
          id: `connector-generated-${index}`,
          type: 'connector',
          points: [
            shape.x + shape.width,
            shape.y + shape.height / 2,
            next.x,
            next.y + next.height / 2,
          ],
          stroke:
            layout === 'travel'
              ? '#0891b2'
              : layout === 'architecture'
                ? '#7c3aed'
                : '#0f766e',
          strokeWidth: 3,
          routing: layout === 'travel' ? 'curve' : 'straight',
          lineStyle: 'solid',
        };
      });

    return [
      {
        id: `generated-title-${Date.now()}`,
        type: 'text',
        x: startX,
        y: startY - 90,
        text: name,
        fill: '#0f172a',
        textColor: '#0f172a',
        fontFamily: DEFAULT_BOARD_STYLE.fontFamily,
        fontSize: 34,
      },
      ...connectors,
      ...articleShapes,
    ];
  };

  const submitGenerateBoardRequest = (
    params: GenerateBoardParams,
    insertIntoCurrent: boolean,
  ) => {
    notify(t.generatingBoard, 'loading');
    generateBoardMutation.mutate(params, {
      onSuccess: async (data) => {
        if (data.accepted && data.job) {
          if (!insertIntoCurrent) {
            pendingAutoOpenNewBoardJobIdsRef.current.add(data.job.jobId);
          }
          setAiBoardPrompt('');
          setAiBoardOpen(false);
          enqueueTrackedJob(data.job, {
            retryDescriptor: {
              taskType: 'board-ai-generate',
              prompt: params.prompt,
              agentId: params.agentId,
              insertIntoCurrent,
              boardId: params.boardId ?? null,
              boardOwnerId: params.boardOwnerId ?? null,
              shareToken: params.shareToken ?? null,
              workspaceId: params.workspaceId,
              projectId: params.projectId,
              language: params.language,
              preferDraft: params.preferDraft,
            },
          });
          notify(t.aiJobStepQueued, 'info');
          return;
        }

        if (signal.aborted) return;
        if (data.routedToDraft && data.draft) {
          setAiBoardPrompt('');
          setAiBoardOpen(false);
          handleRoutedToDraft(data.draft);
          return;
        }

        const generatedDiagram = data.board?.diagram;
        const generatedArticles = data.board?.articles ?? [];
        if (
          !hasGeneratedDiagramContent(generatedDiagram) &&
          !generatedArticles.length
        ) {
          notify(t.boardGenerateFailed, 'error');
          return;
        }

        const generatedName = data.board?.name?.trim() || t.appTitle;
        const generatedLayout =
          data.board?.agentLayout ||
          getAgentLayout(
            data.board?.agentId || data.board?.agent || params.agentId,
          );
        const rawShapes = hasGeneratedDiagramContent(generatedDiagram)
          ? buildGeneratedDiagramShapes(
              generatedDiagram,
              generatedName,
              generatedLayout,
            )
          : buildGeneratedBoardShapes(
              generatedArticles,
              generatedName,
              generatedLayout,
            );

        if (insertIntoCurrent) {
          const currentShapes = getShapes();
          const spot = findFreeCanvasSpot(currentShapes, getVisibleBoardCenter(), { width: 900, height: 560 });
          const shifted = offsetGeneratedShapesToPoint(rawShapes, spot);
          const proposedShapes = enforceFrameStackingOrder([...currentShapes, ...shifted]);

          if (preferAiDraft && authEnabled && isSignedIn && apiEndpoint) {
            try {
              const created = await createBoardDraft(
                boardId,
                {
                  title: generatedName,
                  summary: params.prompt.slice(0, 160),
                  status: 'ready_for_review',
                  actorType: 'ai_builtin',
                  actorName: 'Cattenbox AI',
                  baseSnapshot: { shapes: currentShapes, title: boardName },
                  draftSnapshot: { shapes: proposedShapes, title: boardName },
                },
                buildDraftApiScope(),
              );
              if (signal.aborted) return;
              setAiBoardPrompt('');
              setAiBoardOpen(false);
              handleRoutedToDraft(created.draft);
              return;
            } catch (draftErr) {
              if (isDraftLimitReachedError(draftErr)) {
                setAiBoardOpen(false);
                handleDraftLimitReached();
                return;
              }
              notify(
                draftErr instanceof Error ? draftErr.message : t.boardGenerateFailed,
                'error',
              );
              return;
            }
          }

          commitShapes(proposedShapes);
          setSelectedIds(shifted.filter((s) => s.type !== 'connector').map((s) => s.id));
          setAiBoardPrompt('');
          setAiBoardOpen(false);
          showAiDirectWriteUndoToast(t.aiChangesAppliedToast, {
            boardId: params.boardId ?? boardId,
            boardOwnerId: effectiveCurrentBoardOwnerIdRef.current ?? null,
            addedShapeIds: shifted.map((s) => s.id),
          });
          return;
        }

        const nextBoardId = createGeneratedBoard(generatedName, rawShapes);
        setAiBoardPrompt('');
        setAiBoardOpen(false);
        notify(t.boardGenerated, 'success');
        void navigate({ to: '/boards/$boardId', params: { boardId: nextBoardId } });
      },
      onError: (err) => {
        if (isDraftLimitReachedError(err)) {
          setAiBoardOpen(false);
          handleDraftLimitReached();
          return;
        }
        notify(err instanceof Error ? err.message : t.boardGenerateFailed, 'error');
      },
    });
  };

  const generateBoardWithAI = () => {
    if (collabReadOnly && window.location.pathname.startsWith('/boards/') && aiBoardInsertCurrent) {
      return;
    }
    const prompt = aiBoardPrompt.trim();

    if (!apiEndpoint) {
      notify(t.noDatabase, 'error');
      return;
    }
    if (!prompt) {
      notify(t.promptRequired, 'warning');
      return;
    }

    const onBoardEditor = window.location.pathname.startsWith('/boards/');
    const insertIntoCurrent = onBoardEditor && aiBoardInsertCurrent;
    const params: GenerateBoardParams = {
      prompt,
      language,
      agentId: aiBoardAgentId,
      workspaceId,
      projectId,
      ...(insertIntoCurrent
        ? {
            boardId,
            ...(activeBoardOwnerId ? { boardOwnerId: activeBoardOwnerId } : {}),
            ...(activeShareToken ? { shareToken: activeShareToken } : {}),
            preferDraft: preferAiDraft,
          }
        : {}),
    };
    submitGenerateBoardRequest(params, insertIntoCurrent);
  };

  const submitAssetImageRequest = async (
    prompt: string,
    size = '1024x1024',
    insertTarget?: PendingImageInsertTarget,
  ) => {
    const trimmedPrompt = prompt.trim();
    if (!trimmedPrompt || !apiEndpoint) return;
    notify(t.generating, 'loading');
    try {
      const token = await getActiveWorkspaceToken();
      const headers = buildAsyncAiHeaders({
        bearerToken: token,
        callerOrgId: orgId,
      });
      const response = await fetch(`${apiEndpoint.replace(/\/$/, '')}/assets/generate-image`, {
        method: 'POST',
        headers,
        body: JSON.stringify({ prompt: trimmedPrompt, size }),
      });
      if (!response.ok) {
        const msg = await readAiErrorMessage(response, t.generateFailed, t, handleUsageLimitExceeded);
        throw new Error(msg);
      }
      const parsed = await parseAiActionResponse<{
        asset?: { url?: string; dataUrl?: string; name?: string };
      }>(response);
      if (parsed.kind === 'async') {
        if (insertTarget) {
          registerPendingImageInsertTarget(parsed.job.jobId, insertTarget);
        }
        enqueueTrackedJob(parsed.job, {
          retryDescriptor: {
            taskType: 'asset-generate-image',
            prompt: trimmedPrompt,
            size,
            ...(insertTarget ? { insertTarget } : {}),
          },
        });
        notify(t.aiJobStepQueued, 'info');
        return;
      }
      void queryClient.invalidateQueries({ queryKey: ['assets'] });
      const src = parsed.data.asset?.url || parsed.data.asset?.dataUrl;
      const name = parsed.data.asset?.name || 'AI Image';
      if (src) {
        const decision = resolveAsyncImageInsertAction({
          target: insertTarget,
          boardRouteActive: boardRouteActiveRef.current,
          currentBoardId: currentBoardIdRef.current,
          currentBoardOwnerId: effectiveCurrentBoardOwnerIdRef.current,
          collabReadOnly,
          mountedArticleIds: new Set(articleImageInsertersRef.current.keys()),
        });
        if (decision.action === 'insert_canvas') {
          insertImageFromSource(src, name);
          notify(t.generated, 'success');
        } else if (decision.action === 'insert_article') {
          articleImageInsertersRef.current.get(decision.articleId)?.(src, name);
          notify(t.generated, 'success');
        } else {
          notify(t.aiJobAssetSavedToLibrary, 'info');
        }
      }
    } catch (err) {
      notify(err instanceof Error ? err.message : t.generateFailed, 'error');
    }
  };

  const submitArticleDocumentRequest = async (
    prompt: string,
    options?: {
      agentId?: string;
      workspaceId?: string;
      projectId?: string;
      language?: Language;
    },
  ) => {
    const trimmedPrompt = prompt.trim();
    if (!trimmedPrompt || !apiEndpoint) return;
    const targetWorkspaceId = options?.workspaceId ?? workspaceId;
    const targetProjectId = options?.projectId ?? projectId;
    const targetLanguage = options?.language ?? language;
    notify(t.generatingContent, 'loading');
    try {
      const token = await getActiveWorkspaceToken();
      const headers = buildAsyncAiHeaders({
        bearerToken: token,
        callerOrgId: targetWorkspaceId !== 'default' ? targetWorkspaceId : orgId,
      });
      const response = await fetch(`${apiEndpoint.replace(/\/$/, '')}/articles/generate-document`, {
        method: 'POST',
        headers,
        body: JSON.stringify({
          prompt: trimmedPrompt,
          language: targetLanguage,
          agentId: options?.agentId ?? '',
          workspaceId: targetWorkspaceId,
          projectId: targetProjectId,
        }),
      });
      if (!response.ok) {
        const msg = await readAiErrorMessage(response, t.contentGenerateFailed, t, handleUsageLimitExceeded);
        throw new Error(msg);
      }
      const parsed = await parseAiActionResponse<{ article?: { articleId?: string } }>(response);
      if (parsed.kind === 'async') {
        enqueueTrackedJob(parsed.job, {
          retryDescriptor: {
            taskType: 'article-generate-document',
            prompt: trimmedPrompt,
            agentId: options?.agentId,
            workspaceId: targetWorkspaceId,
            projectId: targetProjectId,
            language: targetLanguage,
          },
        });
        notify(t.aiJobStepQueued, 'info');
        return;
      }
      void queryClient.invalidateQueries({ queryKey: ['articles'] });
      notify(t.contentGenerated, 'success');
    } catch (err) {
      notify(err instanceof Error ? err.message : t.contentGenerateFailed, 'error');
    }
  };

  function openGeneratedBoardFromResultRef(job: AiJobPublicSummary): boolean {
    const ref = job.resultRef;
    if (!ref || typeof ref !== 'object') return false;

    const resolved = resolveNewBoardOpenPayload(ref, {
      workspaceId: callerWorkspaceId,
      projectId,
      name: tRef.current.appTitle,
      language,
    });
    const existingBoardId = resolved.boardId;

    if (existingBoardId && resolved.isPersistedOnServer) {
      boardSaveClient.setRevision(existingBoardId, resolved.revision);
      void navigate({ to: '/boards/$boardId', params: { boardId: existingBoardId } });
      return true;
    }

    if (resolved.snapshot) {
      const snap = resolved.snapshot;
      const targetId = snap.boardId || existingBoardId || createBoardId();
      openBoard(targetId, snap, resolved.revision);
      void navigate({ to: '/boards/$boardId', params: { boardId: targetId } });
      return true;
    }

    const boardData = ref.board as
      | {
          name?: string;
          agent?: string;
          agentId?: string;
          agentLayout?: AgentLayout;
          diagram?: GeneratedDiagram;
          articles?: Array<Pick<ArticleSummary, 'articleId' | 'title' | 'excerpt'>>;
        }
      | undefined;
    if (!boardData) return false;

    const generatedDiagram = boardData.diagram;
    const generatedArticles = boardData.articles ?? [];
    if (!hasGeneratedDiagramContent(generatedDiagram) && generatedArticles.length === 0) {
      return false;
    }

    const generatedName = boardData.name?.trim() || tRef.current.appTitle;
    const generatedLayout =
      boardData.agentLayout ||
      getAgentLayout(boardData.agentId || boardData.agent || '');
    const rawShapes = hasGeneratedDiagramContent(generatedDiagram)
      ? buildGeneratedDiagramShapes(generatedDiagram, generatedName, generatedLayout)
      : buildGeneratedBoardShapes(generatedArticles, generatedName, generatedLayout);
    const nextBoardId = createGeneratedBoard(generatedName, rawShapes, existingBoardId ?? undefined);
    void navigate({ to: '/boards/$boardId', params: { boardId: nextBoardId } });
    return true;
  }

  aiJobSettledHandlerRef.current = (job, meta) => {
    if (job.status === 'refunded' || job.status === 'canceled') {
      void billing.refresh();
      return;
    }

    if (job.status === 'failed') {
      return;
    }

    if (job.status === 'waiting_review') {
      const viewingTargetBoard = isActivelyViewingBoardCanvas({
        boardRouteActive: boardRouteActiveRef.current,
        currentBoardId: currentBoardIdRef.current,
        currentBoardOwnerId: effectiveCurrentBoardOwnerIdRef.current,
        targetBoardId: job.boardId,
        targetBoardOwnerId: job.boardOwnerId,
      });
      if (viewingTargetBoard && job.boardId) {
        void refreshActiveDrafts(job.boardId);
        if (draftReviewOpen && activeDraftDetail?.draftId && job.draftId === activeDraftDetail.draftId) {
          void handleOpenDraftReview(job.draftId);
        }
      }
      if (!meta.isInitialDiscovery) {
        toast.info(tRef.current.draftSavedToIsolatedToast, {
          action: {
            label: tRef.current.draftReviewDiffAction,
            onClick: () => {
              const needsNav = shouldNavigateToBoardForAiJob({
                boardRouteActive: boardRouteActiveRef.current,
                currentBoardId: currentBoardIdRef.current,
                currentBoardOwnerId: effectiveCurrentBoardOwnerIdRef.current,
                targetBoardId: job.boardId,
                targetBoardOwnerId: job.boardOwnerId,
              });
              if (needsNav && job.boardId) {
                void navigate({
                  to: '/boards/$boardId',
                  params: { boardId: job.boardId },
                  search: {
                    ...(job.boardOwnerId ? { owner: job.boardOwnerId } : {}),
                    ...(job.draftId ? { draft: job.draftId } : {}),
                  },
                });
              } else {
                void openDraftReviewRef.current(job.draftId ?? undefined);
              }
            },
          },
        });
      }
      return;
    }

    if (job.status !== 'completed') return;

    const committedMode = extractCommittedModeFromJob(job);
    const ref = job.resultRef ?? {};

    if (committedMode === 'draft') {
      const viewingTargetBoard = isActivelyViewingBoardCanvas({
        boardRouteActive: boardRouteActiveRef.current,
        currentBoardId: currentBoardIdRef.current,
        currentBoardOwnerId: effectiveCurrentBoardOwnerIdRef.current,
        targetBoardId: job.boardId,
        targetBoardOwnerId: job.boardOwnerId,
      });
      if (viewingTargetBoard && job.boardId) {
        void refreshActiveDrafts(job.boardId);
      }
      return;
    }

    if (committedMode === 'new_board') {
      void queryClient.invalidateQueries({ queryKey: ['boards'] });
      void queryClient.invalidateQueries({ queryKey: ['articles'] });
      if (!meta.isInitialDiscovery && pendingAutoOpenNewBoardJobIdsRef.current.has(job.jobId)) {
        pendingAutoOpenNewBoardJobIdsRef.current.delete(job.jobId);
        if (openGeneratedBoardFromResultRef(job)) {
          notify(tRef.current.boardGenerated, 'success');
        }
      }
      return;
    }

    if (committedMode === 'article') {
      void queryClient.invalidateQueries({ queryKey: ['articles'] });
      const articleObj = ref.article as { articleId?: string } | undefined;
      const resolvedArticleId =
        (typeof ref.articleId === 'string' && ref.articleId) || articleObj?.articleId || null;
      const viewingTargetBoard = shouldSyncDirectAiResultToOpenBoard({
        boardRouteActive: boardRouteActiveRef.current,
        currentBoardId: currentBoardIdRef.current,
        currentBoardOwnerId: effectiveCurrentBoardOwnerIdRef.current,
        targetBoardId: job.boardId,
        targetBoardOwnerId: job.boardOwnerId,
      });
      if (
        !meta.isInitialDiscovery &&
        job.taskType === 'board-ai-synthesize-article' &&
        viewingTargetBoard
      ) {
        if (!remoteSyncActive && job.boardId) {
          void openBoardById(job.boardId, {
            boardOwnerId: job.boardOwnerId ?? activeBoardOwnerIdRef.current,
            shareToken: activeShareToken,
          });
        }
        if (resolvedArticleId) {
          openArticle(resolvedArticleId);
        }
        showAiDirectWriteUndoToast(
          tRef.current.aiSynthesizedArticle,
          extractDirectAiUndoTarget(job),
        );
      }
      return;
    }

    if (committedMode === 'asset') {
      void queryClient.invalidateQueries({ queryKey: ['assets'] });
      const target = pendingImageInsertTargetsRef.current.get(job.jobId);
      if (!meta.isInitialDiscovery && target) {
        pendingImageInsertTargetsRef.current.delete(job.jobId);
        const asset = ref.asset as { url?: string; dataUrl?: string; name?: string } | undefined;
        const src = asset?.url || asset?.dataUrl;
        if (src) {
          const decision = resolveAsyncImageInsertAction({
            target,
            boardRouteActive: boardRouteActiveRef.current,
            currentBoardId: currentBoardIdRef.current,
            currentBoardOwnerId: effectiveCurrentBoardOwnerIdRef.current,
            collabReadOnly,
            mountedArticleIds: new Set(articleImageInsertersRef.current.keys()),
          });
          const imageName = asset?.name || 'AI Image';
          if (decision.action === 'insert_canvas') {
            insertImageFromSource(src, imageName);
            notify(tRef.current.generated, 'success');
          } else if (decision.action === 'insert_article') {
            const inserter = articleImageInsertersRef.current.get(decision.articleId);
            if (inserter) {
              inserter(src, imageName);
              notify(tRef.current.generated, 'success');
            } else {
              notify(tRef.current.aiJobAssetSavedToLibrary, 'info');
            }
          } else if (decision.action === 'toast_saved_to_library') {
            notify(tRef.current.aiJobAssetSavedToLibrary, 'info');
          }
        }
      }
      return;
    }

    if (committedMode === 'direct') {
      void queryClient.invalidateQueries({ queryKey: ['boards'] });
      if (job.taskType === 'board-ai-synthesize-article') {
        void queryClient.invalidateQueries({ queryKey: ['articles'] });
      }
      const viewingTargetBoard = shouldSyncDirectAiResultToOpenBoard({
        boardRouteActive: boardRouteActiveRef.current,
        currentBoardId: currentBoardIdRef.current,
        currentBoardOwnerId: effectiveCurrentBoardOwnerIdRef.current,
        targetBoardId: job.boardId,
        targetBoardOwnerId: job.boardOwnerId,
      });
      if (viewingTargetBoard && job.boardId) {
        if (typeof ref.revision === 'number') {
          boardSaveClient.setRevision(job.boardId, ref.revision);
        }
        if (!remoteSyncActive) {
          void openBoardById(job.boardId, {
            boardOwnerId: job.boardOwnerId ?? activeBoardOwnerIdRef.current,
            shareToken: activeShareToken,
          });
        }
        if (!meta.isInitialDiscovery) {
          if (job.taskType === 'board-ai-synthesize-article') {
            const articleObj = ref.article as { articleId?: string } | undefined;
            const resolvedArticleId =
              (typeof ref.articleId === 'string' && ref.articleId) || articleObj?.articleId || null;
            if (resolvedArticleId) {
              openArticle(resolvedArticleId);
            }
          }
          const message =
            job.taskType === 'board-ai-cluster'
              ? tRef.current.aiClustered
              : job.taskType === 'board-ai-synthesize-article'
                ? tRef.current.aiSynthesizedArticle
                : tRef.current.aiChangesAppliedToast;
          showAiDirectWriteUndoToast(message, extractDirectAiUndoTarget(job));
        }
      }
    }
  };

  const handleReviewAiJobDraft = useCallback(
    (job: CapsuleJobItem) => {
      const needsNav = shouldNavigateToBoardForAiJob({
        boardRouteActive: boardRouteActiveRef.current,
        currentBoardId: currentBoardIdRef.current,
        currentBoardOwnerId: effectiveCurrentBoardOwnerIdRef.current,
        targetBoardId: job.boardId,
        targetBoardOwnerId: job.boardOwnerId,
      });
      if (needsNav && job.boardId) {
        void navigate({
          to: '/boards/$boardId',
          params: { boardId: job.boardId },
          search: {
            ...(job.boardOwnerId ? { owner: job.boardOwnerId } : {}),
            ...(job.draftId ? { draft: job.draftId } : {}),
          },
        });
        return;
      }
      void handleOpenDraftReview(job.draftId ?? undefined);
    },
    [handleOpenDraftReview, navigate],
  );

  const handleOpenAiJobResult = useCallback(
    (job: CapsuleJobItem) => {
      const fullJob = getTrackedJob(job.jobId);
      const committedMode =
        job.committedMode ?? (fullJob ? extractCommittedModeFromJob(fullJob) : null);

      if (committedMode === 'draft' && job.draftId) {
        handleReviewAiJobDraft(job);
        return;
      }

      if (committedMode === 'new_board' || (job.taskType === 'board-ai-generate' && !job.boardId)) {
        if (fullJob && openGeneratedBoardFromResultRef(fullJob)) {
          dismissTrackedJob(job.jobId);
          return;
        }
        void navigate({ to: '/app', search: { section: 'boards' } });
        return;
      }

      if (
        committedMode === 'article' ||
        job.taskType === 'article-generate-document' ||
        job.taskType === 'board-ai-synthesize-article'
      ) {
        const ref = fullJob?.resultRef ?? {};
        const articleObj = ref.article as { articleId?: string } | undefined;
        const articleId =
          (typeof ref.articleId === 'string' && ref.articleId) || articleObj?.articleId || null;
        if (articleId) {
          const viewingTargetBoard = isActivelyViewingBoardCanvas({
            boardRouteActive: boardRouteActiveRef.current,
            currentBoardId: currentBoardIdRef.current,
            currentBoardOwnerId: effectiveCurrentBoardOwnerIdRef.current,
            targetBoardId: job.boardId,
            targetBoardOwnerId: job.boardOwnerId,
          });
          if (viewingTargetBoard) {
            openArticle(articleId);
          } else {
            void navigate({ to: '/articles/$articleId', params: { articleId } });
          }
          dismissTrackedJob(job.jobId);
          return;
        }
        void navigate({ to: '/app', search: { section: 'articles' } });
        return;
      }

      if (committedMode === 'asset' || job.taskType === 'asset-generate-image') {
        dismissTrackedJob(job.jobId);
        void navigate({ to: '/assets' });
        return;
      }

      const needsNav = shouldNavigateToBoardForAiJob({
        boardRouteActive: boardRouteActiveRef.current,
        currentBoardId: currentBoardIdRef.current,
        currentBoardOwnerId: effectiveCurrentBoardOwnerIdRef.current,
        targetBoardId: job.boardId,
        targetBoardOwnerId: job.boardOwnerId,
      });
      if (needsNav && job.boardId) {
        dismissTrackedJob(job.jobId);
        void navigate({
          to: '/boards/$boardId',
          params: { boardId: job.boardId },
          search: job.boardOwnerId ? { owner: job.boardOwnerId } : {},
        });
        return;
      }

      dismissTrackedJob(job.jobId);
    },
    [
      dismissTrackedJob,
      getTrackedJob,
      handleReviewAiJobDraft,
      navigate,
      openGeneratedBoardFromResultRef,
    ],
  );

  const handleCancelAiJob = useCallback(
    async (jobId: string) => {
      try {
        const canceled = await cancelTrackedJob(jobId);
        if (canceled) {
          void billing.refresh();
          notify(tRef.current.aiJobCanceledNotice, 'info');
        }
      } catch (err) {
        notify(err instanceof Error ? err.message : tRef.current.aiJobStepFailed, 'error');
      }
    },
    [billing, cancelTrackedJob, notify],
  );

  const handleUndoAiDirectResult = useCallback(
    (job: CapsuleJobItem) => {
      const fullJob = getTrackedJob(job.jobId);
      const target: DirectAiUndoTarget = fullJob
        ? extractDirectAiUndoTarget(fullJob)
        : {
            boardId: job.boardId,
            boardOwnerId: job.boardOwnerId,
          };
      const undone = undoDirectAiWrite(target);
      if (undone) {
        dismissTrackedJob(job.jobId);
      }
    },
    [dismissTrackedJob, getTrackedJob, undoDirectAiWrite],
  );

  const latestRetryDepsRef = useRef({
    submitGenerateBoardRequest,
    submitClusterRequest,
    submitSynthesizeArticleRequest,
    handleAiClusterSelection,
    handleAiSynthesizeArticleFromSelection,
    handleConvertArticleSelectionToDiagram,
    submitAssetImageRequest,
    submitArticleDocumentRequest,
  });
  latestRetryDepsRef.current = {
    submitGenerateBoardRequest,
    submitClusterRequest,
    submitSynthesizeArticleRequest,
    handleAiClusterSelection,
    handleAiSynthesizeArticleFromSelection,
    handleConvertArticleSelectionToDiagram,
    submitAssetImageRequest,
    submitArticleDocumentRequest,
  };

  const handleRetryAiJob = useCallback(
    (job: CapsuleJobItem) => {
      const descriptor = loadAiJobRetryDescriptor(job.jobId);
      if (descriptor) {
        dismissTrackedJob(job.jobId);
        deleteAiJobRetryDescriptor(job.jobId);
        const deps = latestRetryDepsRef.current;
        switch (descriptor.taskType) {
          case 'board-ai-generate':
            deps.submitGenerateBoardRequest(
              {
                prompt: descriptor.prompt,
                language: descriptor.language ?? language,
                agentId: descriptor.agentId ?? '',
                workspaceId: descriptor.workspaceId ?? workspaceId,
                projectId: descriptor.projectId ?? projectId,
                ...(descriptor.insertIntoCurrent && descriptor.boardId
                  ? {
                      boardId: descriptor.boardId,
                      ...(descriptor.boardOwnerId ? { boardOwnerId: descriptor.boardOwnerId } : {}),
                      ...(descriptor.shareToken ? { shareToken: descriptor.shareToken } : {}),
                      ...(typeof descriptor.preferDraft === 'boolean'
                        ? { preferDraft: descriptor.preferDraft }
                        : {}),
                    }
                  : {}),
              },
              descriptor.insertIntoCurrent,
            );
            return;
          case 'board-ai-cluster':
            void deps.submitClusterRequest(descriptor.items, {
              boardId: descriptor.boardId,
              boardOwnerId: descriptor.boardOwnerId,
              shareToken: descriptor.shareToken,
              workspaceId: descriptor.workspaceId,
              projectId: descriptor.projectId,
              language: descriptor.language,
              preferDraft: descriptor.preferDraft,
            });
            return;
          case 'board-ai-synthesize-article':
            void deps.submitSynthesizeArticleRequest({
              boardName: descriptor.boardName,
              nodes: descriptor.nodes,
              edges: descriptor.edges,
              boardId: descriptor.boardId,
              boardOwnerId: descriptor.boardOwnerId,
              shareToken: descriptor.shareToken,
              workspaceId: descriptor.workspaceId,
              projectId: descriptor.projectId,
              language: descriptor.language,
              preferDraft: descriptor.preferDraft,
            });
            return;
          case 'article-selection-to-diagram':
            void deps.handleConvertArticleSelectionToDiagram(descriptor.text, {
              boardId: descriptor.boardId,
              boardOwnerId: descriptor.boardOwnerId,
              shareToken: descriptor.shareToken,
              workspaceId: descriptor.workspaceId,
              projectId: descriptor.projectId,
              language: descriptor.language,
              preferDraft: descriptor.preferDraft,
            });
            return;
          case 'asset-generate-image':
            void deps.submitAssetImageRequest(
              descriptor.prompt,
              descriptor.size,
              descriptor.insertTarget,
            );
            return;
          case 'article-generate-document':
            void deps.submitArticleDocumentRequest(descriptor.prompt, {
              agentId: descriptor.agentId,
              workspaceId: descriptor.workspaceId,
              projectId: descriptor.projectId,
              language: descriptor.language,
            });
            return;
        }
      }

      if (invokeRetryForJob(job.jobId)) {
        return;
      }

      const fullJob = getTrackedJob(job.jobId);
      const deps = latestRetryDepsRef.current;
      dismissTrackedJob(job.jobId);
      switch (job.taskType) {
        case 'board-ai-generate':
          if (fullJob?.inputSummary) setAiBoardPrompt(fullJob.inputSummary);
          if (!collabReadOnly) setAiBoardOpen(true);
          break;
        case 'board-ai-cluster':
          void deps.handleAiClusterSelection();
          break;
        case 'board-ai-synthesize-article':
          void deps.handleAiSynthesizeArticleFromSelection();
          break;
        case 'article-selection-to-diagram':
          if (fullJob?.inputSummary) {
            void deps.handleConvertArticleSelectionToDiagram(fullJob.inputSummary);
          }
          break;
        case 'asset-generate-image':
          if (fullJob?.inputSummary) {
            void deps.submitAssetImageRequest(fullJob.inputSummary, '1024x1024');
          } else if (boardRouteActiveRef.current && !collabReadOnly) {
            setImageInsertOpen(true);
          } else {
            void navigate({ to: '/assets' });
          }
          break;
        case 'article-generate-document':
          if (fullJob?.inputSummary) {
            void deps.submitArticleDocumentRequest(fullJob.inputSummary);
          } else {
            void navigate({ to: '/app' });
          }
          break;
      }
    },
    [
      collabReadOnly,
      dismissTrackedJob,
      getTrackedJob,
      invokeRetryForJob,
      language,
      navigate,
      projectId,
      workspaceId,
    ],
  );

  const paletteCommands: PaletteCommandItem[] = [
    {
      id: 'new-board',
      label: t.newBoard,
      keywords: ['create', 'board', 'canvas'],
      onSelect: () => {
        const id = createNewBoard();
        void navigate({ to: '/boards/$boardId', params: { boardId: id } });
      },
    },
    {
      id: 'templates',
      label: t.templates,
      keywords: ['starter', 'prd', 'cornell', 'architecture'],
      onSelect: () => setTemplateGalleryOpen(true),
    },
    ...(!collabReadOnly
      ? [
          {
            id: 'ai-generate',
            label: t.aiGenerateBoard,
            keywords: ['ai', 'diagram', 'mindmap', 'flowchart'],
            onSelect: () => setAiBoardOpen(true),
          },
        ]
      : []),
    {
      id: 'split-article',
      label: t.splitArticlePane,
      keywords: ['doc', 'article', 'write', 'drawer'],
      onSelect: handleToggleSplitArticle,
    },
    {
      id: 'present',
      label: t.presentFrames,
      keywords: ['slides', 'frames', 'presentation'],
      onSelect: handleStartPresentation,
    },
    {
      id: 'version-history',
      label: t.versionHistory,
      keywords: ['time machine', 'restore', 'checkpoint'],
      onSelect: () => setVersionHistoryOpen(true),
    },
    {
      id: 'toggle-comments',
      label: t.toggleComments,
      keywords: ['pin', 'feedback', 'review'],
      onSelect: () => setCommentsVisible((v) => !v),
    },
    {
      id: 'api-tokens',
      label: t.apiTokens,
      keywords: ['mcp', 'claude', 'cursor', 'codex', 'token'],
      onSelect: () => setApiTokensOpen(true),
    },
    {
      id: 'export-png',
      label: t.exportPng,
      keywords: ['download', 'image', 'png'],
      onSelect: exportBoardPng,
    },
    {
      id: 'export-mermaid',
      label: t.exportMermaid,
      keywords: ['mermaid', 'code', 'flowchart'],
      onSelect: exportBoardMermaid,
    },
    {
      id: 'toggle-language',
      label: `${t.language}: ${language === 'zh' ? 'English' : '中文'}`,
      keywords: ['english', 'chinese', 'zh', 'en'],
      onSelect: () => handleLanguageChange(language === 'zh' ? 'en' : 'zh'),
    },
  ];

  const focusBoardShape = (shapeId: string) => {
    if (!boardRouteActive || draftReviewOpen) return;
    const shape = getShapes().find(item => item.id === shapeId);
    if (!shape) return;
    const inset = articles.context.splitArticleId ? splitPaneWidth + 24 : 0;
    const fit = getFitViewport([shape], {
      width: Math.max(320, window.innerWidth - inset),
      height: window.innerHeight,
    }, { maxScale: Math.max(1, editor.context.scale) });
    if (!fit) return;
    editor.setFollowingUserId(null);
    editor.setActiveTool('select');
    setSelectedId(shapeId);
    editor.setPosition(fit.position);
    editor.setScale(fit.scale);
  };

  const handleOpenSearchResult = (result: WorkspaceSearchResult) => {
    if (result.kind === 'mindmap' || result.kind === 'slides') {
      void navigate({ to: '/app', search: { section: result.kind === 'mindmap' ? 'mindmaps' : 'slides', resource: result.id } });
    } else if (result.kind === 'board') {
      const targetId = result.meta?.boardId || result.id;
      void navigate({ to: '/boards/$boardId', params: { boardId: targetId } });
    } else if (result.kind === 'article') {
      const targetArtId = result.meta?.articleId || result.id;
      if (window.location.pathname.startsWith('/boards/')) {
        openArticle(targetArtId);
      } else {
        void navigate({ to: '/articles/$articleId', params: { articleId: targetArtId } });
      }
    } else if (result.kind === 'agent') {
      void navigate({
        to: '/agents/$agentId',
        params: { agentId: result.meta?.agentId || result.id },
        search: { workspaceId, projectId },
      });
    } else {
      void navigate({ to: '/assets' });
    }
  };

  const parentBoardCrumb = parentBoardStack.length > 0 ? parentBoardStack[parentBoardStack.length - 1] : null;

  const appContextValue: AppContextValue = {
    authEnabled, apiEndpoint, language, t, workspaceId, projectId,
    activeBoardOwnerId, activeShareToken, boardRouteActive,
    ...editor.context,
    onLanguageChange: handleLanguageChange,
    ...presence.context,
    ...drafts.context,
    ...articles.context,
    ...files.context,
    ...media.context,
    boardSaving: persistence.boardSaving,
    saveStatus: persistence.saveStatus,
    onBoardSave: persistence.onBoardSave,
    onOpenBoard: openBoard,
    onNewBoard: createNewBoard,
    onOpenSubBoard: handleOpenSubBoard,
    onConvertArticleSelectionToDiagram: (plainText: string) =>
      void handleConvertArticleSelectionToDiagram(plainText),
    onStartPresentation: handleStartPresentation,
    onExitPresentation: () => setPresenting(false),
    commentsVisible,
    placingComment,
    parentBoardCrumb,
    onNavigateParentBoard: handleNavigateParentBoard,
    onToggleComments: () => {
      setCommentsVisible((prev) => {
        const next = !prev;
        if (!next) setPlacingComment(false);
        return next;
      });
    },
    onPlacingCommentChange: setPlacingComment,
    onOpenCommandPalette: () => setCommandPaletteOpen(true),
    onOpenTemplates: () => setTemplateGalleryOpen(true),
    onOpenApiTokens: () => setApiTokensOpen(true),
    onOpenVersionHistory: () => setVersionHistoryOpen(true),
    onAiClusterSelection: () => void handleAiClusterSelection(),
    onAiSynthesizeArticleFromSelection: () => void handleAiSynthesizeArticleFromSelection(),
    onArticleInsert: () => setArticleInsertOpen(true),
    onArticleOpen: (targetArticleId: string) => {
      if (window.location.pathname.startsWith('/boards/')) {
        openArticle(targetArticleId);
      } else {
        void navigate({ to: '/articles/$articleId', params: { articleId: targetArticleId } });
      }
    },
    onImageInsert: () => setImageInsertOpen(true),
    onAIGenerateBoard: () => {
      if (!collabReadOnly) setAiBoardOpen(true);
    },
    onOpenAssets: () => void navigate({ to: '/assets' }),
    onOpenBilling: () => setBillingModalOpen(true),
    onOpenShare: () => setShareOpen(true),
    onOpenArticles: () => void navigate({ to: '/app', search: { section: 'articles' } }),
    aiJobCapsuleItems,
    aiJobCancelingIds,
    onEnqueueAiJob: enqueueTrackedJob,
    onCancelAiJob: handleCancelAiJob,
    onDismissAiJob: dismissTrackedJob,
    onReviewAiJobDraft: handleReviewAiJobDraft,
    onOpenAiJobResult: handleOpenAiJobResult,
    onUndoAiDirectResult: handleUndoAiDirectResult,
    onRetryAiJob: handleRetryAiJob,
    subscribeAiJobSettled,
    onRegisterPendingImageInsertTarget: registerPendingImageInsertTarget,
    registerArticleImageInserter,
    onUsageLimitExceeded: handleUsageLimitExceeded,
    notify,
  };

  return (
    <AppContext.Provider value={appContextValue}>
      <div
        className={children ? 'relative h-full w-full overflow-hidden bg-transparent' : 'contents'}
        style={{ '--split-pane-w': `${splitPaneWidth}px` } as CSSProperties}
      >
        {activeStreamingJobs.map((job) => (
          <AiJobStreamSubscriber
            key={job.jobId}
            job={job}
            apiEndpoint={apiEndpoint}
            getToken={authEnabled && isSignedIn ? getActiveWorkspaceToken : undefined}
            boardOwnerId={job.boardOwnerId ?? activeBoardOwnerId}
            shareToken={activeShareToken}
            callerOrgId={orgId}
            canCancel={!collabReadOnly}
            onJobUpdated={updateTrackedJob}
            onOverlayChange={updateLiveOverlay}
          />
        ))}
        <Input
          ref={importInputRef}
          className="hidden"
          type="file"
          accept=".json,.whiteboard.json,application/json"
          onChange={handleImportInputChange}
        />
        <Input
          ref={pdfInputRef}
          className="hidden"
          type="file"
          accept=".pdf,application/pdf"
          onChange={handlePdfInputChange}
        />
        {children}

        <CommandPalette
          open={commandPaletteOpen}
          onOpenChange={setCommandPaletteOpen}
          apiEndpoint={apiEndpoint}
          workspaceId={workspaceId}
          projectId={projectId}
          commands={paletteCommands}
          boardShapes={boardRouteActive && !draftReviewOpen && !editor.context.presenting ? shapes : undefined}
          onFocusShape={focusBoardShape}
          t={t}
          onOpenSearchResult={handleOpenSearchResult}
        />

        <Suspense fallback={null}>
          {templateGalleryOpen && (
            <TemplateGalleryModal
              open={templateGalleryOpen}
              language={language}
              t={t}
              onOpenChange={setTemplateGalleryOpen}
              onClose={() => setTemplateGalleryOpen(false)}
              onSelectTemplate={handleSelectTemplate}
            />
          )}

          {apiTokensOpen && (
            <ApiTokensModal
              open={apiTokensOpen}
              apiEndpoint={apiEndpoint}
              workspaceId={workspaceId}
              t={t}
              onOpenChange={setApiTokensOpen}
              onClose={() => setApiTokensOpen(false)}
            />
          )}

          {versionHistoryOpen && (
            <VersionHistoryDrawer
              open={versionHistoryOpen}
              apiEndpoint={apiEndpoint}
              boardId={boardId}
              boardOwnerId={activeBoardOwnerId}
              shareToken={activeShareToken}
              workspaceId={callerWorkspaceId}
              readOnly={collabReadOnly}
              getToken={getActiveWorkspaceToken}
              t={t}
              onOpenChange={setVersionHistoryOpen}
              onPreviewVersionDiff={handlePreviewVersionDiff}
              onUpgradePremium={() => {
                setVersionHistoryOpen(false);
                setBillingModalOpen(true);
              }}
              onRestoreSnapshot={session.restoreVersion}
            />
          )}

          <RichShapeMediaModal
            item={activeRichMedia}
            t={t}
            onClose={() => setActiveRichMedia(null)}
            onExtractPdfSticky={collabReadOnly ? undefined : handleExtractPdfSticky}
          />

          {imageInsertOpen ? (
            <ImageInsertModal
              authEnabled={authEnabled}
              apiEndpoint={apiEndpoint}
              t={t}
              insertTarget={{
                surface: 'canvas',
                boardId,
                boardOwnerId: effectiveCurrentBoardOwnerId ?? null,
              }}
              onClose={() => setImageInsertOpen(false)}
              onInsert={insertImageFromSource}
              onInsertFiles={insertImageFiles}
              onUsageLimitExceeded={handleUsageLimitExceeded}
            />
          ) : null}
          {articleInsertOpen ? (
            <ArticleInsertModal
              authEnabled={authEnabled}
              apiEndpoint={apiEndpoint}
              currentBoardId={boardId}
              t={t}
              onClose={() => setArticleInsertOpen(false)}
              onInsert={(art) => insertArticleReference(art)}
            />
          ) : null}
          {shareOpen ? (
            <BoardShareModalHost
              open={shareOpen}
              apiEndpoint={apiEndpoint}
              boardId={boardId}
              boardOwnerId={activeBoardOwnerId}
              shareToken={activeShareToken}
              workspaceId={callerWorkspaceId}
              articleCount={new Set(shapes.filter((shape) => shape.type === 'article').map((shape) => shape.articleId)).size}
              currentRole={collabRole}
              t={t}
              getToken={getActiveWorkspaceToken}
              ensureSaved={ensureBoardSaved}
              onUpgradePremium={() => {
                setShareOpen(false);
                setBillingModalOpen(true);
              }}
              onClose={() => setShareOpen(false)}
            />
          ) : null}
        </Suspense>
        <UnsyncedRecoveryDialog
          open={recoveryDialog.open}
          reason={recoveryDialog.reason}
          boardName={boardName}
          unsyncedChangeCount={recoveryDialog.unsyncedCount}
          onExportJson={handleRecoveryExportJson}
          onSavePersonalCopy={handleRecoverySavePersonalCopy}
          onClose={presence.closeRecovery}
          t={t}
        />
        <BillingModal
          open={billingModalOpen}
          urgentMode={billingUrgentMode}
          apiEndpoint={apiEndpoint}
          billingStatus={billing.status}
          t={t}
          onClose={() => {
            setBillingModalOpen(false);
            setBillingUrgentMode(false);
          }}
          onRefresh={billing.refresh}
        />
        <Dialog.Root open={aiBoardOpen} onOpenChange={(open) => { if (!aiBoardGenerating) setAiBoardOpen(open); }}>
          <Dialog.Portal>
            <Dialog.Overlay className="fixed inset-0 z-[110] bg-slate-950/35 backdrop-blur-sm data-[state=open]:animate-in data-[state=open]:fade-in-0 data-[state=closed]:animate-out data-[state=closed]:fade-out-0" />
            <Dialog.Content className="fixed left-1/2 top-1/2 z-[110] grid max-h-[min(840px,calc(100vh-40px))] w-[min(720px,calc(100vw-40px))] -translate-x-1/2 -translate-y-1/2 gap-4 overflow-auto rounded-lg glass-strong p-5 data-[state=open]:animate-in data-[state=open]:fade-in-0 data-[state=open]:zoom-in-95 data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=closed]:zoom-out-95">
              <div className="flex items-start justify-between gap-4 max-[680px]:flex-col">
                <div>
                  <Dialog.Title className="m-0 text-xl font-black text-slate-950">
                    {t.aiGenerateBoardTitle}
                  </Dialog.Title>
                  <Dialog.Description className="m-0 text-sm text-slate-500">
                    {t.aiGenerateBoardSubtitle}
                  </Dialog.Description>
                </div>
                <Dialog.Close asChild>
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon"
                    title={t.close}
                    aria-label={t.close}
                    disabled={aiBoardGenerating}
                  >
                    <X size={16} />
                  </Button>
                </Dialog.Close>
              </div>
              <Textarea
                value={aiBoardPrompt}
                autoFocus
                placeholder={t.aiBoardPromptPlaceholder}
                disabled={aiBoardGenerating}
                onChange={(event) => setAiBoardPrompt(event.target.value)}
                onKeyDown={(event) => {
                  if ((event.metaKey || event.ctrlKey) && event.key === 'Enter') {
                    event.preventDefault();
                    void generateBoardWithAI();
                  }
                }}
              />
              {typeof window !== 'undefined' && window.location.pathname.startsWith('/boards/') ? (
                <div className="grid gap-2 text-xs">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-bold text-slate-500">{t.aiInsertModeLabel}:</span>
                    <Button
                      type="button"
                      size="sm"
                      variant={aiBoardInsertCurrent ? 'secondary' : 'outline'}
                      className="h-7 text-xs"
                      onClick={() => setAiBoardInsertCurrent(true)}
                    >
                      {t.aiInsertIntoCurrentBoard}
                    </Button>
                    <Button
                      type="button"
                      size="sm"
                      variant={!aiBoardInsertCurrent ? 'secondary' : 'outline'}
                      className="h-7 text-xs"
                      onClick={() => setAiBoardInsertCurrent(false)}
                    >
                      {t.aiCreateSeparateBoard}
                    </Button>
                  </div>
                  {aiBoardInsertCurrent ? (
                    <label className="flex cursor-pointer items-center gap-2 rounded-lg border border-[color:var(--line)] bg-white/75 px-2.5 py-1.5 dark:bg-slate-900/60">
                      <input
                        type="checkbox"
                        data-slot="ai-always-preview-draft-checkbox"
                        checked={alwaysPreviewAiDraft}
                        disabled={aiBoardGenerating}
                        onChange={handleToggleAlwaysPreviewAiDraft}
                        className="size-3.5 cursor-pointer accent-[color:var(--theme)]"
                      />
                      <span className="font-semibold text-slate-700 dark:text-slate-200">
                        {t.aiAlwaysPreviewDraftToggle}
                      </span>
                    </label>
                  ) : null}
                </div>
              ) : null}
              <AgentSelect
                agents={availableAiBoardAgents}
                value={aiBoardAgentId}
                label={t.aiAgent}
                emptyLabel={t.noGenerationAgents}
                placeholder={t.selectAgentPlaceholder}
                disabled={aiBoardGenerating}
                onChange={setAiBoardAgentId}
              />
              <div className="flex items-center gap-2">
                <Dialog.Close asChild>
                  <Button
                    type="button"
                    variant="outline"
                    disabled={aiBoardGenerating}
                  >
                    {t.close}
                  </Button>
                </Dialog.Close>
                <Button
                  type="button"
                  disabled={aiBoardGenerating || !aiBoardPrompt.trim()}
                  onClick={() => void generateBoardWithAI()}
                >
                  {aiBoardGenerating ? t.generatingBoard : t.generate}
                </Button>
              </div>
            </Dialog.Content>
          </Dialog.Portal>
        </Dialog.Root>
      </div>
    </AppContext.Provider>
  );
}
