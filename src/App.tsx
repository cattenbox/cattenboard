import type { JSONContent } from '@tiptap/core';
import { DEFAULT_BOARD_STYLE } from '@/features/board/defaultStyle';
import {
  applyDraftEventToList,
  applyDraftMergeLocally,
  BunWebSocketProvider,
  computeThreeWayShapeDiff,
  computeTwoWayShapeDiff,
  countActiveHumanCollaborators,
  createBoardDraft,
  flushBoard,
  getBoardDraft,
  getShapeRecordWorldBounds,
  isDraftLimitReachedError,
  isUnresolvedConflictsError,
  listBoardDrafts,
  mergeBoardDraft,
  readAlwaysPreviewAiDraftPref,
  rejectBoardDraft,
  shouldApplyDraftMergeLocally,
  shouldPreferAiDraft,
  useBoardCollaborationStore,
  writeAlwaysPreviewAiDraftPref,
  type CollabRoomRuntimeState,
} from '@/features/collaboration';
import {
  resolveCallerWorkspaceId,
  resolveRecoveryCopyWorkspaceScope,
  shouldFlushInsteadOfRestPut,
  shouldPreserveLocalShapesOn404,
  shouldSkipRemoteBoardLoad,
} from '@/features/collaboration/boardLoadGuards';
import { applyStylePatch } from '@/features/board/shapeStyle';
import { isTextBearingShape } from '@/features/board/shapeKinds';
import { useAppAuth } from '@/lib/appAuth';
import { useBoardImages } from '@/features/board/useBoardImages';
import {
  dataUrlToBlob,
  downloadBlobSafely,
  type PngExportResult,
} from '@/features/board/pngExport';
import { boardFileClient } from '@/features/board/boardFileClient';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { ChangeEvent, CSSProperties } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { Outlet, useNavigate, useRouteContext } from '@tanstack/react-router';
import { Dialog } from 'radix-ui';
import { X } from 'lucide-react';
import { AgentSelect } from '@/features/agents/components/AgentSelect';
import { ArticleInsertModal } from './components/ArticleInsertModal';
import { BoardShareModalHost } from './components/collaboration/BoardShareModalHost';
import {
  buildLocalViewportPresence,
  computeFollowedViewportPosition,
  UnsyncedRecoveryDialog,
  type CollaborationConnectionStatus,
  type FollowedCollaboratorInfo,
  type UnsyncedRecoveryReason,
} from './components/collaboration';
import { BillingModal } from './components/BillingModal';
import { CommandPalette, type PaletteCommandItem } from './components/CommandPalette';
import { ApiTokensModal } from './components/ApiTokensModal';
import { TemplateGalleryModal } from '@/features/templates/TemplateGalleryModal';
import type { BoardTemplate } from '@/features/templates/templateCatalog';
import { VersionHistoryDrawer } from '@/features/board/components/VersionHistoryDrawer';
import { RichShapeMediaModal, type ActiveRichMediaShape } from '@/features/board/components/RichShapeMediaModal';
import { createArticleId, makeExcerpt, textToArticleBlocks } from '@/features/articles/articleContent';
import { articleBlocksToBoardShapes, shapesToArticleBlocks } from '@/features/board/articleCanvasBridge';
import { applyAiClustersToShapes, enforceFrameStackingOrder, getOrderedFrames, type AiClusterGroupInput } from '@/features/board/frames';
import { looksLikeMermaid, parseMermaidToShapes } from '@/features/board/mermaidImport';
import { shapesToMermaid } from '@/features/board/mermaidExport';
import { buildPdfPageShapes, createStickyFromPdfExcerpt, extractPdfPagesFromBytes } from '@/features/board/pdfExtractor';
import { wouldCreateBoardCycle } from '@/features/board/boardCircularRefs';
import { createId as createShapeId } from '@/features/board/canvasGeometry';
import { updateShapeTextAndAutoHeight } from '@/features/board/textSizing';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Toaster } from '@/components/ui/sonner';
import { toast } from 'sonner';
import { BoardConflictError, boardSaveClient } from '@/features/board/boardSaveClient';
import { Textarea } from '@/components/ui/textarea';
import { ImageInsertModal } from '@/features/assets/components/ImageInsertModal';
import { readAiErrorMessage } from '@/lib/apiErrors';
import {
  ARTICLE_REFERENCE_MIN_HEIGHT,
  ARTICLE_REFERENCE_WIDTH,
  getArticleReferenceLayout,
} from './articleLayout';
import { getAgentLayout, getGenerationAgents } from './agents';
import { createSeedShapes } from './boardData';
import {
  buildGeneratedDiagramShapes,
  findFreeCanvasSpot,
  hasGeneratedDiagramContent,
  offsetGeneratedShapesToPoint,
  type GeneratedDiagram,
} from './diagramGeneration';
import { messages } from './i18n';
import type { Messages } from './i18n';
import { showToast, type ToastKind } from '@/lib/notifications';
import { AppContext } from './AppContext';
import { useAgentsQuery } from '@/hooks/useAgentsQuery';
import { useBillingStatus } from '@/hooks/useBillingStatus';
import { useSaveBoardMutation } from '@/hooks/useSaveBoardMutation';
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
  ensureSnapshotViewport,
  extractDirectAiUndoTarget,
  isActivelyViewingBoardCanvas,
  loadAiJobRetryDescriptor,
  normalizeBoardSnapshot,
  normalizeSnapshotViewport,
  resolveAsyncImageInsertAction,
  resolveNewBoardOpenPayload,
  shouldNavigateToBoardForAiJob,
  shouldRefreshActiveAiJobsOnDraftEvent,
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
import type {
  AgentLayout,
  ArticleSummary,
  BoardShape,
  BoardSnapshot,
  BoardStyle,
  BoardVersionSummary,
  Language,
  Point,
  Tool,
  WorkspaceSearchResult,
} from './types';
import {
  canCommentBoard,
  canReviewDraft as canRoleReviewDraft,
  type ArticleDraftDiffEntry,
  type BoardDraftDetail,
  type BoardDraftSummary,
  type CollaboratorPresence,
  type CommentControlEvent,
  type DraftConflictResolution,
  type DraftEventControlEvent,
  type DraftThreeWayDiffResult,
  type SeatMode,
  type ShapeDiffItem,
} from './types/collaboration';

const AUTOSAVE_DELAY_MS = 1400;
const BOARD_CONFLICT_TOAST_ID = 'board-save-conflict';
const STANDALONE_URL_RE = /^https?:\/\/[^\s<>"]+$/i;

function isVideoEmbedUrl(url: string): boolean {
  try {
    const parsed = new URL(url);
    return (
      parsed.hostname.includes('youtube.com') ||
      parsed.hostname === 'youtu.be' ||
      parsed.hostname.includes('loom.com') ||
      /\.(mp4|webm|mov)(\?|$)/i.test(parsed.pathname)
    );
  } catch {
    return false;
  }
}

export function App() {
  const ctx = useRouteContext({ strict: false }) as {
    authEnabled: boolean;
    apiEndpoint: string;
    language: Language;
    t: Messages;
    onLanguageChange: (language: Language) => void;
  };
  const { authEnabled, apiEndpoint, language, t, onLanguageChange } = ctx;
  const navigate = useNavigate();
  const { getToken, isSignedIn, orgId, userId, displayName: authDisplayName, avatarUrl: authAvatarUrl } = useAppAuth();
  const importInputRef = useRef<HTMLInputElement>(null);
  const pdfInputRef = useRef<HTMLInputElement>(null);
  const initialShapes = useMemo(() => createSeedShapes(t), []);
  const [boardId, setBoardId] = useState(() => createBoardId());
  const [workspaceId, setWorkspaceId] = useState('default');
  const [projectId, setProjectId] = useState('default');
  const [boardName, setBoardName] = useState<string>(() => t.appTitle);
  const [activeTool, setActiveTool] = useState<Tool>('select');
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const setSelectedId = useCallback((id?: string) => setSelectedIds(id ? [id] : []), []);
  const [style, setStyle] = useState<BoardStyle>(DEFAULT_BOARD_STYLE);
  const [saveStatus, setSaveStatus] = useState('');
  const [boardChangeVersion, setBoardChangeVersion] = useState(0);
  const [imageInsertOpen, setImageInsertOpen] = useState(false);
  const [articleInsertOpen, setArticleInsertOpen] = useState(false);
  const [shareOpen, setShareOpen] = useState(false);
  const [billingModalOpen, setBillingModalOpen] = useState(false);
  const [billingUrgentMode, setBillingUrgentMode] = useState(false);
  const [aiBoardOpen, setAiBoardOpen] = useState(false);
  const [aiBoardPrompt, setAiBoardPrompt] = useState('');
  const [aiBoardAgentId, setAiBoardAgentId] = useState('');
  const [aiBoardInsertCurrent, setAiBoardInsertCurrent] = useState(true);

  // New capability states
  const [splitArticleId, setSplitArticleId] = useState<string | null>(null);
  const [splitPaneWidth, setSplitPaneWidth] = useState(480);
  const [splitInitialDraft, setSplitInitialDraft] = useState<{ title: string; content: JSONContent } | null>(null);
  const [splitPendingAppend, setSplitPendingAppend] = useState<{ id: string; blocks: JSONContent[] } | null>(null);
  const [presenting, setPresenting] = useState(false);
  const [presentationIndex, setPresentationIndex] = useState(0);
  const [commandPaletteOpen, setCommandPaletteOpen] = useState(false);
  const [templateGalleryOpen, setTemplateGalleryOpen] = useState(false);
  const [apiTokensOpen, setApiTokensOpen] = useState(false);
  const [versionHistoryOpen, setVersionHistoryOpen] = useState(false);
  const [commentsVisible, setCommentsVisible] = useState(false);
  const [placingComment, setPlacingComment] = useState(false);
  const [activeRichMedia, setActiveRichMedia] = useState<ActiveRichMediaShape>(null);
  const [parentBoardStack, setParentBoardStack] = useState<Array<{ boardId: string; name: string }>>([]);

  // Real-time collaboration room & presence state (Phase 1 Wave 4)
  const [boardRouteActive, setBoardRouteActive] = useState(false);
  const boardRouteActiveRef = useRef(boardRouteActive);
  boardRouteActiveRef.current = boardRouteActive;
  const [activeBoardOwnerId, setActiveBoardOwnerId] = useState<string | undefined>(undefined);
  const activeBoardOwnerIdRef = useRef(activeBoardOwnerId);
  activeBoardOwnerIdRef.current = activeBoardOwnerId;
  const [activeShareToken, setActiveShareToken] = useState<string | undefined>(undefined);
  const [collabSessionTarget, setCollabSessionTarget] = useState<{
    boardId: string;
    boardOwnerId?: string;
    shareToken?: string;
  } | null>(null);
  const [collabProvider, setCollabProvider] = useState<BunWebSocketProvider | null>(null);
  const [collabRuntimeState, setCollabRuntimeState] = useState<CollabRoomRuntimeState | null>(null);
  const [followingUserId, setFollowingUserId] = useState<string | null>(null);
  const [recoveryDialog, setRecoveryDialog] = useState<{
    open: boolean;
    reason: UnsyncedRecoveryReason;
    unsyncedCount: number;
  }>({ open: false, reason: 'revoked', unsyncedCount: 0 });
  const commentListenersRef = useRef<Set<(event: CommentControlEvent) => void>>(new Set());
  const collabProviderRef = useRef<BunWebSocketProvider | null>(null);
  collabProviderRef.current = collabProvider;

  // Phase 2: Draft Review, Visual Diff & AI Preference state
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
  const activeDraftIdRef = useRef<string | null>(null);
  activeDraftIdRef.current = activeDraftDetail?.draftId ?? null;
  const openDraftReviewRef = useRef<(draftId?: string) => Promise<void>>(async () => {});

  const [scale, setScale] = useState(1);
  const [position, setPosition] = useState<Point>({
    x: window.innerWidth / 2 - 60,
    y: window.innerHeight / 2 + 24,
  });
  const boardChangeVersionRef = useRef(0);
  const lastSavedBoardVersionRef = useRef(0);
  const boardConflictRef = useRef(false);
  const pngExporterRef = useRef<(() => PngExportResult) | null>(null);
  const registerPngExporter = useCallback((exporter: (() => PngExportResult) | null) => {
    pngExporterRef.current = exporter;
  }, []);
  const currentBoardIdRef = useRef(boardId);
  const pendingLocalBoardIdRef = useRef<string | null>(null);
  const serverPersistedBoardIdsRef = useRef<Set<string>>(new Set());
  const routeBoardLoadRef = useRef<string | undefined>(undefined);
  const tRef = useRef(t);
  tRef.current = t;
  const openBoardByIdRef = useRef<(boardId: string, scope?: { boardOwnerId?: string; shareToken?: string }) => void>(() => {});
  const resolveBoardConflictRef = useRef<{ overwrite: () => void; loadLatest: () => void }>({
    overwrite: () => {},
    loadLatest: () => {},
  });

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
  }, [isSignedIn, orgId, workspaceId]);

  // Global Cmd/Ctrl + K Command Palette shortcut
  useEffect(() => {
    const onGlobalKeyDown = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && !event.shiftKey && !event.altKey && event.key.toLowerCase() === 'k') {
        event.preventDefault();
        setCommandPaletteOpen((prev) => !prev);
      }
    };
    window.addEventListener('keydown', onGlobalKeyDown);
    return () => window.removeEventListener('keydown', onGlobalKeyDown);
  }, []);

  const notify = useCallback((message: string, kind: ToastKind = 'info') => {
    showToast(message, kind);
  }, []);
  const handleUsageLimitExceeded = useCallback(() => {
    setBillingUrgentMode(true);
    setBillingModalOpen(true);
  }, []);

  const billing = useBillingStatus(apiEndpoint);
  const queryClient = useQueryClient();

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

  const saveBoardMutation = useSaveBoardMutation({
    apiEndpoint,
    getToken: getActiveWorkspaceToken,
  });
  const boardSaving = saveBoardMutation.isPending;

  const generateBoardMutation = useGenerateBoardMutation({
    apiEndpoint,
    getToken: getActiveWorkspaceToken,
    callerOrgId: orgId,
    t,
    onUsageLimitExceeded: handleUsageLimitExceeded,
  });
  const aiBoardGenerating = generateBoardMutation.isPending;

  const markBoardDirty = useCallback(() => {
    boardChangeVersionRef.current += 1;
    setBoardChangeVersion(boardChangeVersionRef.current);
  }, []);

  const {
    store: collaborationStore,
    shapes,
    renderedShapes,
    meta: collabMeta,
    canUndo,
    canRedo,
    readOnly: collabReadOnly,
    role: collabRole,
    effectiveMode: collabEffectiveMode,
    remoteSyncActive,
    remotePresences: collabRemotePresences,
    previewShapes,
    previewShapePatches,
    commitShapes,
    commitShapePatches,
    undoHistory,
    redoHistory,
    resetHistory,
    replaceCurrentShapes,
    getShapes,
    rewriteHistory,
  } = useBoardCollaborationStore({
    initialShapes,
    initialMeta: {
      version: 1,
      boardId,
      workspaceId,
      projectId,
      name: boardName,
      language,
    },
    markBoardDirty,
  });

  const canUseRealtimeApi = Boolean(apiEndpoint && !apiEndpoint.includes('.invalid'));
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
        setCollabRuntimeState(nextState);
      },
      onBoardRevision: (revision, revBoardId) => {
        boardSaveClient.setRevision(revBoardId, revision);
        serverPersistedBoardIdsRef.current.add(revBoardId);
      },
      onCommentEvent: (event) => {
        for (const listener of commentListenersRef.current) {
          listener(event);
        }
      },
      onDraftEvent: (event: DraftEventControlEvent) => {
        setActiveDrafts((prev) => applyDraftEventToList(prev, event));
        if (event.action === 'merged' || event.action === 'discarded') {
          finalizeAiJobsForDraftRef.current(event.draft.draftId);
        } else if (shouldRefreshActiveAiJobsOnDraftEvent(event.action)) {
          void refreshActiveAiJobsRef.current();
        }
        if (activeDraftIdRef.current && event.draft.draftId === activeDraftIdRef.current) {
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
      },
      onAccessRevoked: (notice) => {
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
    notify,
  ]);

  // Keep boardName synced with remote Y.Doc meta updates.
  useEffect(() => {
    if (!remoteSyncActive) return;
    if (collabMeta.name && collabMeta.name !== boardName) {
      setBoardName(collabMeta.name);
    }
  }, [boardName, collabMeta.name, remoteSyncActive]);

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

  // ── Phase 2: Human-AI Draft Review, Visual Diff & AI Preference ──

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
    collabRuntimeState?.activeDraftCount ?? 0,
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
        if (currentBoardIdRef.current === targetBoardId) {
          setActiveDrafts(list);
        }
        return list;
      } catch {
        return [];
      }
    },
    [activeShareToken, apiEndpoint, buildDraftApiScope, canUseRealtimeApi, isSignedIn],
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
        if (!resolvedId) {
          notify(tRef.current.draftListEmpty, 'info');
          return;
        }
        const res = await getBoardDraft(boardId, resolvedId, buildDraftApiScope());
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
        notify(tRef.current.loadFailed, 'error');
      } finally {
        setDraftActionBusy(false);
      }
    },
    [
      activeDrafts,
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

  // Durable AI Jobs manager (Trigger.dev Realtime Streams + Reload Recovery AC-DW-04)
  const aiJobSettledHandlerRef = useRef<AiJobSettledListener>(() => {});
  const pendingAutoOpenNewBoardJobIdsRef = useRef<Set<string>>(new Set());
  const pendingImageInsertTargetsRef = useRef<Map<string, PendingImageInsertTarget>>(new Map());
  const articleImageInsertersRef = useRef<Map<string, (src: string, name: string) => void>>(
    new Map(),
  );
  const finalizeAiJobsForDraftRef = useRef<(draftId: string) => void>(() => {});
  const refreshActiveAiJobsRef = useRef<() => Promise<void>>(async () => {});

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

  const {
    allJobs: allTrackedAiJobs,
    activeStreamingJobs,
    capsuleJobs: aiJobCapsuleItems,
    cancelingJobIds: aiJobCancelingIds,
    enqueueTrackedJob,
    updateTrackedJob,
    updateLiveOverlay,
    cancelTrackedJob,
    dismissTrackedJob,
    refreshActiveJobs: refreshActiveAiJobs,
    getTrackedJob,
    invokeRetryForJob,
    subscribeJobSettled: subscribeAiJobSettled,
  } = useActiveBoardAiJobs({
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

  refreshActiveAiJobsRef.current = refreshActiveAiJobs;

  finalizeAiJobsForDraftRef.current = (targetDraftId: string) => {
    for (const job of allTrackedAiJobs) {
      if (job.draftId === targetDraftId && job.status === 'waiting_review') {
        dismissTrackedJob(job.jobId);
      }
    }
    void refreshActiveAiJobs();
  };

  const handlePreviewVersionDiff = useCallback(
    (version: BoardVersionSummary, targetSnapshot: BoardSnapshot) => {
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
    [getShapes],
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

  const handleDraftLimitReached = useCallback(() => {
    toast.warning(tRef.current.draftLimitReachedTitle, {
      description: tRef.current.draftLimitReachedBody,
      action: {
        label: tRef.current.collabUpgradeCta,
        onClick: () => setBillingModalOpen(true),
      },
    });
  }, []);

  const handleRoutedToDraft = useCallback(
    (draftSummary: BoardDraftSummary) => {
      setActiveDrafts((prev) =>
        applyDraftEventToList(prev, { action: 'ready_for_review', draft: draftSummary }),
      );
      toast.info(tRef.current.draftSavedToIsolatedToast, {
        action: {
          label: tRef.current.draftReviewDiffAction,
          onClick: () => {
            void openDraftReviewRef.current(draftSummary.draftId);
          },
        },
      });
    },
    [],
  );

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

      setActiveDrafts((prev) =>
        prev.filter((item) => item.draftId !== activeDraftDetail.draftId),
      );
      finalizeAiJobsForDraftRef.current(activeDraftDetail.draftId);
      handleExitDraftReview();
      notify(tRef.current.draftMergedSuccess, 'success');
      void refreshActiveDrafts(boardId);
    } catch (error) {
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
      setDraftActionBusy(false);
    }
  }, [
    activeDiffResult,
    activeDraftDetail,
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
        notify(tRef.current.saveFailed, 'error');
      } finally {
        setDraftActionBusy(false);
      }
    },
    [
      activeDraftDetail,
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
      setActiveDrafts((prev) =>
        prev.filter((item) => item.draftId !== activeDraftDetail.draftId),
      );
      finalizeAiJobsForDraftRef.current(activeDraftDetail.draftId);
      handleExitDraftReview();
      notify(tRef.current.draftDiscardedSuccess, 'success');
    } catch {
      notify(tRef.current.saveFailed, 'error');
    } finally {
      setDraftActionBusy(false);
    }
  }, [
    activeDraftDetail,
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
      notify(tRef.current.saveFailed, 'error');
    } finally {
      setDraftActionBusy(false);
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
    versionDiffMeta,
    versionDiffSnapshot,
  ]);

  const getVisibleBoardCenter = useCallback((): Point => {
    const rightInset = splitArticleId ? splitPaneWidth + 24 : 0;
    const usableW = Math.max(320, window.innerWidth - rightInset);
    return {
      x: (usableW / 2 - position.x) / scale,
      y: (window.innerHeight / 2 - position.y) / scale,
    };
  }, [position.x, position.y, scale, splitArticleId, splitPaneWidth]);

  const imageOwnerId =
    activeBoardOwnerId ??
    (callerWorkspaceId !== 'default' ? callerWorkspaceId : userId ?? 'anonymous');
  const { insertImageFiles, insertImageFromSource } = useBoardImages({
    ownerId: imageOwnerId,
    enabled: authEnabled && Boolean(apiEndpoint) && Boolean(isSignedIn) && Boolean(userId),
    boardId,
    getBoardId: () => currentBoardIdRef.current,
    getShapes,
    getViewCenter: getVisibleBoardCenter,
    t,
    canUpload: authEnabled && Boolean(apiEndpoint) && Boolean(isSignedIn) && Boolean(userId),
    notify,
    select: setSelectedIds,
    finishTool: () => setActiveTool('select'),
    commit: commitShapes,
    rewrite: rewriteHistory,
    markDirty: markBoardDirty,
    upload: async (dataUrl) =>
      boardFileClient.upload({
        endpoint: apiEndpoint.replace(/\/$/, ''),
        dataUrl,
        workspaceId: callerWorkspaceId,
        ownerId: imageOwnerId,
        boardId: currentBoardIdRef.current,
        boardOwnerId: activeBoardOwnerId,
        shareToken: activeShareToken,
        getToken: getActiveWorkspaceToken,
      }),
  });

  const markBoardSaved = useCallback(
    (version = boardChangeVersionRef.current) => {
      lastSavedBoardVersionRef.current = version;
    },
    [],
  );

  const applyBoardId = useCallback((nextBoardId: string) => {
    currentBoardIdRef.current = nextBoardId;
    setBoardId(nextBoardId);
  }, []);

  const openBoardByIdStable = useCallback(
    (targetBoardId: string, scope?: { boardOwnerId?: string; shareToken?: string }) =>
      openBoardByIdRef.current(targetBoardId, scope),
    [isSignedIn],
  );

  const handleLeaveBoardRoute = useCallback(() => {
    boardRouteActiveRef.current = false;
    currentBoardIdRef.current = '';
    routeBoardLoadRef.current = undefined;
    setBoardRouteActive(false);
    setCollabSessionTarget(null);
    setActiveBoardOwnerId(undefined);
    setActiveShareToken(undefined);
    setFollowingUserId(null);
    setActiveDrafts([]);
    handleExitDraftReview();
    pendingLocalBoardIdRef.current = null;
  }, [handleExitDraftReview]);

  const clearBoardConflict = useCallback(() => {
    boardConflictRef.current = false;
    toast.dismiss(BOARD_CONFLICT_TOAST_ID);
  }, []);

  const showBoardConflict = useCallback(() => {
    boardConflictRef.current = true;
    setSaveStatus(t.saveConflict);
    toast.warning(t.saveConflict, {
      id: BOARD_CONFLICT_TOAST_ID,
      description: t.saveConflictDescription,
      duration: Infinity,
      action: {
        label: t.saveConflictOverwrite,
        onClick: () => resolveBoardConflictRef.current.overwrite(),
      },
      cancel: {
        label: t.saveConflictLoadLatest,
        onClick: () => resolveBoardConflictRef.current.loadLatest(),
      },
    });
  }, [t.saveConflict, t.saveConflictDescription, t.saveConflictLoadLatest, t.saveConflictOverwrite]);

  const selectedShapes = useMemo(() => {
    if (selectedIds.length === 0) return [];
    const selected = new Set(selectedIds);
    return shapes.filter((shape) => selected.has(shape.id));
  }, [selectedIds, shapes]);
  const selectedShape = useMemo(
    () => selectedShapes.find((shape) => shape.id === selectedIds[0]) ?? selectedShapes[0],
    [selectedIds, selectedShapes],
  );
  const availableAiBoardAgents = useMemo(
    () => getGenerationAgents(aiBoardAgents),
    [aiBoardAgents],
  );
  const snapshot = useMemo<BoardSnapshot>(
    () => ({
      version: 1,
      boardId,
      workspaceId,
      projectId,
      name: boardName.trim() || t.appTitle,
      savedAt: new Date().toISOString(),
      language,
      shapes,
      viewport: {
        scale,
        position,
      },
    }),
    [
      boardId,
      boardName,
      language,
      position,
      projectId,
      scale,
      shapes,
      t.appTitle,
      workspaceId,
    ],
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

  const saveBoard = useCallback(
    (mode: 'manual' | 'auto' = 'manual', force = false) => {
      if (!authEnabled || !apiEndpoint || !isSignedIn) {
        setSaveStatus(authEnabled ? t.authSetupRequired : t.noDatabase);
        if (mode === 'manual')
          notify(authEnabled ? t.authSetupRequired : t.noDatabase, 'error');
        return;
      }

      const saveVersion = boardChangeVersionRef.current;
      setSaveStatus(mode === 'auto' ? t.autosaving : t.saving);

      saveBoardMutation.mutate(
        {
          snapshot,
          mode,
          force,
          boardOwnerId: activeBoardOwnerId,
          shareToken: activeShareToken,
          workspaceId: callerWorkspaceId,
        },
        {
          onSuccess: () => {
            clearBoardConflict();
            lastSavedBoardVersionRef.current = saveVersion;
            serverPersistedBoardIdsRef.current.add(snapshot.boardId);
            if (pendingLocalBoardIdRef.current === snapshot.boardId) {
              pendingLocalBoardIdRef.current = null;
            }
            if (boardChangeVersionRef.current === saveVersion) {
              setSaveStatus(mode === 'auto' ? t.autosaved : t.saved);
            }
            if (mode === 'manual') notify(t.saved, 'success');
            if (boardRouteActive && canUseRealtimeApi && !collabSessionTarget) {
              setCollabSessionTarget({
                boardId: snapshot.boardId,
                boardOwnerId: activeBoardOwnerId,
                shareToken: activeShareToken,
              });
            }
          },
          onError: (error) => {
            if (error instanceof BoardConflictError) {
              showBoardConflict();
              return;
            }
            setSaveStatus(t.saveFailed);
            notify(t.saveFailed, 'error');
          },
        },
      );
    },
    [
      activeBoardOwnerId,
      activeShareToken,
      apiEndpoint,
      authEnabled,
      boardRouteActive,
      callerWorkspaceId,
      canUseRealtimeApi,
      clearBoardConflict,
      collabSessionTarget,
      showBoardConflict,
      isSignedIn,
      notify,
      saveBoardMutation,
      snapshot,
      t.authSetupRequired,
      t.autosaved,
      t.autosaving,
      t.noDatabase,
      t.saveFailed,
      t.saved,
      t.saving,
    ],
  );

  const ensureBoardSaved = useCallback(async () => {
    if (!authEnabled || !apiEndpoint || !isSignedIn) {
      notify(authEnabled ? t.authSetupRequired : t.noDatabase, 'error');
      return false;
    }

    // In live WS collaboration on a persisted board, flush server Yjs room instead of
    // sending a stale-revision REST PUT /boards/:id that would trigger 409 board_conflict.
    if (
      shouldFlushInsteadOfRestPut({
        remoteSyncActive,
        wsStatus: collabProviderRef.current?.getState().status,
        isPersistedOnServer: serverPersistedBoardIdsRef.current.has(boardId),
      })
    ) {
      try {
        const res = await flushBoard(
          { apiEndpoint, getToken: getActiveWorkspaceToken },
          boardId,
          {
            workspaceId: callerWorkspaceId,
            boardOwnerId: activeBoardOwnerId,
            shareToken: activeShareToken,
          },
        );
        if (typeof res.revision === 'number') {
          boardSaveClient.setRevision(boardId, res.revision);
        }
        return true;
      } catch (error) {
        const status =
          error && typeof error === 'object' && 'status' in error
            ? (error as { status?: number }).status
            : undefined;
        // Gracefully ignore 404 if the room has no pending projection flush needed.
        if (status === 404) {
          return true;
        }
        notify(t.saveFailed, 'error');
        return false;
      }
    }

    const saveVersion = boardChangeVersionRef.current;
    try {
      await saveBoardMutation.mutateAsync({
        snapshot,
        mode: 'manual',
        boardOwnerId: activeBoardOwnerId,
        shareToken: activeShareToken,
        workspaceId: callerWorkspaceId,
      });
      clearBoardConflict();
      lastSavedBoardVersionRef.current = saveVersion;
      serverPersistedBoardIdsRef.current.add(snapshot.boardId);
      if (pendingLocalBoardIdRef.current === snapshot.boardId) {
        pendingLocalBoardIdRef.current = null;
      }
      if (boardChangeVersionRef.current === saveVersion) setSaveStatus(t.saved);
      return true;
    } catch (error) {
      if (error instanceof BoardConflictError) {
        showBoardConflict();
        return false;
      }
      notify(t.saveFailed, 'error');
      return false;
    }
  }, [
    activeBoardOwnerId,
    activeShareToken,
    apiEndpoint,
    authEnabled,
    boardId,
    callerWorkspaceId,
    clearBoardConflict,
    getActiveWorkspaceToken,
    isSignedIn,
    notify,
    remoteSyncActive,
    saveBoardMutation,
    showBoardConflict,
    snapshot,
    t.authSetupRequired,
    t.noDatabase,
    t.saveFailed,
    t.saved,
  ]);

  useEffect(() => {
    if (!authEnabled || !apiEndpoint || !isSignedIn) return undefined;
    if (remoteSyncActive) return undefined;
    if (boardChangeVersion <= lastSavedBoardVersionRef.current)
      return undefined;
    if (boardConflictRef.current) return undefined;

    const timer = window.setTimeout(() => {
      void saveBoard('auto');
    }, AUTOSAVE_DELAY_MS);

    return () => window.clearTimeout(timer);
  }, [apiEndpoint, authEnabled, boardChangeVersion, isSignedIn, remoteSyncActive, saveBoard]);

  const restoreSnapshot = (
    nextSnapshot: BoardSnapshot,
    nextBoardId = nextSnapshot.boardId || boardId,
  ) => {
    // Never overwrite the caller's own workspaceId with a foreign board's workspaceId!
    const nextWorkspaceId = isSignedIn
      ? callerWorkspaceId
      : nextSnapshot.workspaceId || 'default';
    const nextProjectId = nextSnapshot.projectId || 'default';
    const nextBoardName = nextSnapshot.name || t.appTitle;
    applyBoardId(nextBoardId);
    if (!isSignedIn) {
      setWorkspaceId(nextWorkspaceId);
    }
    setProjectId(nextProjectId);
    setBoardName(nextBoardName);
    resetHistory(nextSnapshot.shapes, {
      version: 1,
      boardId: nextBoardId,
      workspaceId: nextWorkspaceId,
      projectId: nextProjectId,
      name: nextBoardName,
      language: nextSnapshot.language,
    });
    const safeViewport = normalizeSnapshotViewport(nextSnapshot.viewport);
    setScale(safeViewport.scale);
    setPosition(safeViewport.position);
    setSelectedId(undefined);
    setPresenting(false);
    setSaveStatus('');
    clearBoardConflict();
    markBoardSaved();
  };

  const fetchSavedBoard = async (
    targetBoardId: string,
    scope?: { boardOwnerId?: string; shareToken?: string },
  ) => {
    if (!apiEndpoint) throw new Error('No API endpoint');
    const token = isSignedIn ? await getActiveWorkspaceToken() : null;
    const params = new URLSearchParams();
    if (scope?.boardOwnerId) params.set('owner', scope.boardOwnerId);
    if (scope?.shareToken) params.set('share', scope.shareToken);
    const query = params.toString() ? `?${params.toString()}` : '';
    const headers: Record<string, string> = {};
    if (token) headers.Authorization = `Bearer ${token}`;
    if (scope?.shareToken) headers['X-Share-Token'] = scope.shareToken;
    const response = await fetch(
      `${apiEndpoint.replace(/\/$/, '')}/boards/${encodeURIComponent(targetBoardId)}${query}`,
      { headers: Object.keys(headers).length > 0 ? headers : undefined },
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
      boardOwnerId: typeof data.boardOwnerId === 'string' ? data.boardOwnerId : scope?.boardOwnerId,
    };
  };

  const loadLatestBoard = async () => {
    const targetBoardId = boardId;
    try {
      const saved = await fetchSavedBoard(targetBoardId, {
        boardOwnerId: activeBoardOwnerId,
        shareToken: activeShareToken,
      });
      if (!saved) throw new Error('No saved board');

      boardSaveClient.setRevision(targetBoardId, saved.revision);
      serverPersistedBoardIdsRef.current.add(targetBoardId);
      restoreSnapshot(saved.snapshot, targetBoardId);
      notify(t.loaded, 'success');
    } catch {
      notify(t.loadFailed, 'error');
      showBoardConflict();
    }
  };

  const openBoardById = async (
    targetBoardId: string,
    scope?: { boardOwnerId?: string; shareToken?: string },
  ) => {
    boardRouteActiveRef.current = true;
    setBoardRouteActive(true);
    const nextOwnerId = scope?.boardOwnerId;
    const nextShareToken = scope?.shareToken;
    const loadKey = `${targetBoardId}|${nextOwnerId ?? ''}|${nextShareToken ?? ''}`;

    if (
      shouldSkipRemoteBoardLoad({
        targetBoardId,
        pendingLocalBoardId: pendingLocalBoardIdRef.current,
        currentBoardId: currentBoardIdRef.current,
        collabSessionTarget,
        nextOwnerId,
        nextShareToken,
      })
    ) {
      return;
    }

    setActiveBoardOwnerId(nextOwnerId);
    setActiveShareToken(nextShareToken);

    if (authEnabled && apiEndpoint && isSignedIn === undefined && !nextShareToken) return;

    const canAccessCloud =
      canUseRealtimeApi &&
      Boolean(apiEndpoint) &&
      (Boolean(authEnabled && isSignedIn) || Boolean(nextShareToken));

    if (!canAccessCloud) {
      setCollabSessionTarget(null);
      if (targetBoardId !== currentBoardIdRef.current) {
        applyBoardId(targetBoardId);
      }
      return;
    }

    if (routeBoardLoadRef.current === loadKey) return;

    routeBoardLoadRef.current = loadKey;
    setSaveStatus(t.loading);
    try {
      const saved = await fetchSavedBoard(targetBoardId, scope);
      if (!boardRouteActiveRef.current || routeBoardLoadRef.current !== loadKey) return;

      if (saved) {
        pendingLocalBoardIdRef.current = null;
        boardSaveClient.setRevision(targetBoardId, saved.revision);
        serverPersistedBoardIdsRef.current.add(targetBoardId);
        // Hydrate board metadata & viewport locally, but leave Y.Doc shapes empty so
        // BunWebSocketProvider's SyncStep2 from the authoritative RoomManager populates
        // the CRDT without creating duplicate client-side Y.Map items (AC-01 / AC-07).
        // CRITICAL: Never overwrite caller's global workspaceId with a foreign board's workspaceId!
        const nextProjectId = saved.snapshot.projectId || 'default';
        const nextBoardName = saved.snapshot.name || t.appTitle;
        const safeViewport = normalizeSnapshotViewport(saved.snapshot.viewport);
        applyBoardId(targetBoardId);
        setProjectId(nextProjectId);
        setBoardName(nextBoardName);
        collaborationStore.reinitializeForRemoteSync();
        setScale(safeViewport.scale);
        setPosition(safeViewport.position);
        setSelectedId(undefined);
        setPresenting(false);
        setSaveStatus('');
        clearBoardConflict();
        markBoardSaved();
        setActiveBoardOwnerId(saved.boardOwnerId ?? nextOwnerId);
        setCollabSessionTarget({
          boardId: targetBoardId,
          boardOwnerId: saved.boardOwnerId ?? nextOwnerId,
          shareToken: nextShareToken,
        });
      } else {
        boardSaveClient.setRevision(targetBoardId, undefined);
        setCollabSessionTarget(null);
        // If this board was created/imported locally and hasn't autosaved yet, preserve its shapes!
        const preserveLocal = shouldPreserveLocalShapesOn404({
          targetBoardId,
          currentBoardId: currentBoardIdRef.current,
          pendingLocalBoardId: pendingLocalBoardIdRef.current,
          hasUnsavedLocalChanges: boardChangeVersionRef.current > lastSavedBoardVersionRef.current,
          localShapeCount: collaborationStore.getShapes().length,
        });
        if (preserveLocal) {
          setSaveStatus('');
          markBoardDirty();
        } else {
          restoreSnapshot(
            {
              version: 1,
              boardId: targetBoardId,
              workspaceId: callerWorkspaceId,
              projectId,
              name: t.appTitle,
              savedAt: new Date().toISOString(),
              language,
              shapes: [],
              viewport: {
                scale: 1,
                position: { x: window.innerWidth / 2 - 60, y: window.innerHeight / 2 + 24 },
              },
            },
            targetBoardId,
          );
        }
      }
      routeBoardLoadRef.current = undefined;
    } catch (error) {
      if (routeBoardLoadRef.current !== loadKey) return;
      routeBoardLoadRef.current = undefined;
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
    }
  };
  openBoardByIdRef.current = (targetBoardId, scope) => void openBoardById(targetBoardId, scope);

  resolveBoardConflictRef.current = {
    overwrite: () => saveBoard('manual', true),
    loadLatest: () => void loadLatestBoard(),
  };

  useEffect(() => {
    document.documentElement.lang = language === 'zh' ? 'zh-CN' : 'en';
    localStorage.setItem('whiteboard-language', language);
  }, [language]);

  const handleLanguageChange = (nextLanguage: Language) => {
    const currentMessages = messages[language];
    const nextMessages = messages[nextLanguage];
    const translateSeedContent = (items: BoardShape[]) =>
      items.map((shape) => {
        if (
          shape.id === 'sticky-1' &&
          shape.type === 'sticky' &&
          shape.text === currentMessages.seedSticky
        ) {
          return { ...shape, text: nextMessages.seedSticky };
        }

        if (
          shape.id === 'text-1' &&
          shape.type === 'text' &&
          shape.text === currentMessages.seedText
        ) {
          return { ...shape, text: nextMessages.seedText };
        }

        return shape;
      });

    const nextShapes = translateSeedContent(shapes);
    replaceCurrentShapes(nextShapes);
    collaborationStore.setMeta({ language: nextLanguage });
    markBoardDirty();
    onLanguageChange(nextLanguage);
  };

  const handleUndo = () => {
    if (undoHistory()) setSelectedId(undefined);
  };

  const handleRedo = () => {
    if (redoHistory()) setSelectedId(undefined);
  };

  const updateViewport = ({
    scale: nextScale,
    position: nextPosition,
  }: {
    scale?: number;
    position?: Point;
  }) => {
    setFollowingUserId((prev) => (prev !== null ? null : prev));
    if (nextScale !== undefined) setScale(nextScale);
    if (nextPosition) setPosition(nextPosition);
    markBoardDirty();
  };

  const resetView = () => {
    setFollowingUserId((prev) => (prev !== null ? null : prev));
    setScale(1);
    setPosition({
      x: window.innerWidth / 2 - 60,
      y: window.innerHeight / 2 + 24,
    });
    markBoardDirty();
  };

  const handleBoardNameChange = (name: string) => {
    if (collabReadOnly) return;
    setBoardName(name);
    collaborationStore.setMeta({ name });
    markBoardDirty();
  };

  const clearBoard = () => {
    if (collabReadOnly) return;
    commitShapes([]);
    setSelectedId(undefined);
  };

  const createNewBoard = (scope?: {
    workspaceId: string;
    projectId: string;
  }) => {
    const emptyShapes: BoardShape[] = [];
    const emptyBoardId = createBoardId();
    const nextWorkspaceId = isSignedIn
      ? callerWorkspaceId
      : scope?.workspaceId || 'default';
    const nextProjectId = scope?.projectId || 'default';
    pendingLocalBoardIdRef.current = emptyBoardId;
    setCollabSessionTarget(null);
    setActiveBoardOwnerId(undefined);
    setActiveShareToken(undefined);
    applyBoardId(emptyBoardId);
    if (!isSignedIn) {
      setWorkspaceId(nextWorkspaceId);
    }
    setProjectId(nextProjectId);
    resetHistory(emptyShapes, {
      version: 1,
      boardId: emptyBoardId,
      workspaceId: nextWorkspaceId,
      projectId: nextProjectId,
      name: t.appTitle,
      language,
    });
    setSelectedId(undefined);
    setActiveTool('select');
    setBoardName(t.appTitle);
    setPresenting(false);
    setSplitArticleId(null);
    setParentBoardStack([]);
    setSaveStatus('');
    clearBoardConflict();
    resetView();
    markBoardDirty();
    return emptyBoardId;
  };

  const sanitizeFileName = (name: string) =>
    (name.trim() || t.appTitle)
      .replace(/[\\/:*?"<>|]+/g, '-')
      .replace(/\s+/g, '-')
      .slice(0, 80);

  const downloadFile = (href: string, fileName: string) => {
    const link = document.createElement('a');
    link.href = href;
    link.download = fileName;
    link.click();
  };

  const exportBoardPng = () => {
    try {
      const result = pngExporterRef.current?.() ?? ({ status: 'empty' } as PngExportResult);
      if (result.status === 'empty') {
        notify(t.exportPngEmpty, 'info');
        return;
      }
      if (result.status === 'blocked') {
        notify(t.exportPngBlocked, 'error');
        return;
      }
      const fileName = `${sanitizeFileName(boardName)}.png`;
      try {
        const blob = dataUrlToBlob(result.dataUrl);
        downloadBlobSafely(blob, fileName);
      } catch {
        downloadFile(result.dataUrl, fileName);
      }
      notify(t.exported, 'success');
    } catch {
      notify(t.exportPngFailed, 'error');
    }
  };

  const exportBoard = () => {
    const blob = new Blob([JSON.stringify(snapshot, null, 2)], {
      type: 'application/json',
    });
    downloadBlobSafely(blob, `${sanitizeFileName(boardName)}.whiteboard.json`);
    setSaveStatus(t.exported);
    notify(t.exported, 'success');
  };

  const handleRecoveryExportJson = useCallback(() => {
    const baseSnapshot = collaborationStore.exportSnapshot({
      boardId,
      workspaceId: callerWorkspaceId,
      projectId,
      name: boardName.trim() || t.appTitle,
      language,
      viewport: { scale, position },
    });
    const openArticles = collabProviderRef.current?.exportOpenArticlesBackup() ?? [];
    const payload =
      openArticles.length > 0
        ? { ...baseSnapshot, unsyncedArticles: openArticles }
        : baseSnapshot;
    const json = JSON.stringify(payload, null, 2);
    const blob = new Blob([json], { type: 'application/json' });
    downloadBlobSafely(blob, `${sanitizeFileName(boardName)}-recovery.whiteboard.json`);
  }, [boardId, boardName, callerWorkspaceId, collaborationStore, language, position, projectId, scale, t.appTitle]);

  const handleRecoverySavePersonalCopy = useCallback(async () => {
    if (!authEnabled || !apiEndpoint || !isSignedIn) {
      throw new Error('Authentication required');
    }
    const copyId = createBoardId();
    const copyName = `${boardName.trim() || t.appTitle} (Copy)`;
    const writableWorkspace = resolveRecoveryCopyWorkspaceScope(orgId);
    const copySnapshot = collaborationStore.exportSnapshot({
      boardId: copyId,
      workspaceId: writableWorkspace ?? undefined,
      projectId: 'default',
      name: copyName,
      language,
      viewport: { scale, position },
    });
    await saveBoardMutation.mutateAsync({
      snapshot: copySnapshot,
      mode: 'manual',
      force: true,
      workspaceId: writableWorkspace,
      getToken: writableWorkspace
        ? () => getToken({ organizationId: writableWorkspace, skipCache: true })
        : () => getToken(),
    });
    serverPersistedBoardIdsRef.current.add(copyId);
    collaborationStore.markSynced();
    setRecoveryDialog((prev) => ({ ...prev, open: false }));
    void navigate({ to: '/boards/$boardId', params: { boardId: copyId } });
  }, [
    apiEndpoint,
    authEnabled,
    boardName,
    collaborationStore,
    getToken,
    isSignedIn,
    language,
    navigate,
    orgId,
    position,
    saveBoardMutation,
    scale,
    t.appTitle,
  ]);

  const exportBoardMermaid = () => {
    const sourceShapes = selectedShapes.length > 0 ? selectedShapes : shapes;
    const mermaid = shapesToMermaid(sourceShapes);
    void navigator.clipboard
      ?.writeText(mermaid)
      .then(() => notify(t.mermaidExported, 'success'))
      .catch(() => notify(t.markdownCopyFailed, 'error'));
  };

  const importBoard = (file: File) => {
    const reader = new FileReader();

    reader.onload = () => {
      try {
        const parsed = JSON.parse(String(reader.result)) as BoardSnapshot;
        if (
          parsed.version !== 1 ||
          !Array.isArray(parsed.shapes) ||
          !parsed.viewport?.position
        ) {
          setSaveStatus(t.importFailed);
          notify(t.importFailed, 'error');
          return;
        }
        const importedBoardId = parsed.boardId || createBoardId();
        pendingLocalBoardIdRef.current = importedBoardId;
        setCollabSessionTarget(null);
        setActiveBoardOwnerId(undefined);
        setActiveShareToken(undefined);
        restoreSnapshot({ ...parsed, boardId: importedBoardId });
        markBoardDirty();
        if (window.location.pathname.startsWith('/boards/')) {
          void navigate({ to: '/boards/$boardId', params: { boardId: importedBoardId } });
        }
        setSaveStatus(t.imported);
        notify(t.imported, 'success');
      } catch {
        setSaveStatus(t.importFailed);
        notify(t.importFailed, 'error');
      }
    };

    reader.readAsText(file);
  };

  const handleImportInputChange = (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    if (file) {
      importBoard(file);
    }
    event.target.value = '';
  };

  const insertArticleReference = (article: ArticleSummary, at?: Point) => {
    const width = ARTICLE_REFERENCE_WIDTH;
    const height = getArticleReferenceLayout({
      title: article.title,
      width,
    }).height;
    const center = at ?? getVisibleBoardCenter();
    const id = `article-${Math.random().toString(36).slice(2, 9)}`;

    commitShapes([
      ...getShapes(),
      {
        id,
        type: 'article',
        x: center.x - width / 2,
        y: center.y - height / 2,
        width,
        height,
        articleId: article.articleId,
        title: article.title,
        excerpt: article.excerpt,
      },
    ]);
    setSelectedId(id);
    setActiveTool('select');
  };

  // --- Capability 1: Split-View Article Drawer & Bidirectional Bridge ---
  const handleToggleSplitArticle = () => {
    if (splitArticleId) {
      setSplitArticleId(null);
      return;
    }
    const existingArticleShape = shapes.find((s): s is Extract<BoardShape, { type: 'article' }> => s.type === 'article');
    setSplitInitialDraft(null);
    setSplitArticleId(existingArticleShape?.articleId ?? createArticleId());
  };

  const handleSendSelectionToArticle = () => {
    if (selectedShapes.length === 0) return;
    const blocks = shapesToArticleBlocks(selectedShapes, shapes);
    if (blocks.length === 0) return;

    let targetArticleId = splitArticleId;
    if (!targetArticleId) {
      const existingRef = shapes.find((s): s is Extract<BoardShape, { type: 'article' }> => s.type === 'article');
      targetArticleId = existingRef?.articleId ?? createArticleId();
      setSplitInitialDraft(null);
      setSplitArticleId(targetArticleId);
      if (!existingRef) {
        insertArticleReference({
          articleId: targetArticleId,
          title: boardName.trim() || t.untitledArticle,
          excerpt: '',
          createdAt: new Date().toISOString(),
          updatedAt: new Date().toISOString(),
        });
      }
    }
    setSplitPendingAppend({ id: `append-${Date.now()}`, blocks });
    notify(t.sentToArticle, 'success');
  };

  const handleSendArticleSelectionToCanvas = (blocks: JSONContent[], plainText: string) => {
    const effectiveBlocks: JSONContent[] = blocks.length > 0 ? blocks : textToArticleBlocks(plainText);
    const center = getVisibleBoardCenter();
    const spot = findFreeCanvasSpot(shapes, center, { width: 520, height: 320 });
    const created = articleBlocksToBoardShapes(effectiveBlocks, spot);
    if (created.length === 0) return;
    commitShapes(enforceFrameStackingOrder([...shapes, ...created]));
    setSelectedIds(created.filter((s) => s.type !== 'connector').map((s) => s.id));
    notify(t.sentToCanvas, 'success');
  };

  const handleSyncArticleMetaToBoard = useCallback(
    (meta: { articleId: string; title: string; excerpt: string }) => {
      const current = getShapes();
      let changed = false;
      const updated = current.map((shape) => {
        if (shape.type === 'article' && shape.articleId === meta.articleId) {
          if (shape.title !== meta.title || shape.excerpt !== meta.excerpt) {
            changed = true;
            return { ...shape, title: meta.title, excerpt: meta.excerpt };
          }
        }
        return shape;
      });
      if (changed) {
        replaceCurrentShapes(updated);
        markBoardDirty();
      }
    },
    [getShapes, markBoardDirty, replaceCurrentShapes],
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

      setSplitInitialDraft({ title: draftTitle, content: draftContent });
      setSplitArticleId(newArticleId);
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
    const ordered = getOrderedFrames(shapes);
    if (ordered.length === 0) {
      notify(t.noFramesToPresent, 'info');
      return;
    }
    setSelectedIds([]);
    setPresentationIndex(0);
    setPresenting(true);
  };

  // --- Capability 6: Rich Media Cards, Mermaid Paste, PDF & Templates ---
  const handlePasteSpecialText = (rawText: string, at: Point): boolean => {
    const trimmed = rawText.trim();
    if (!trimmed) return false;

    if (looksLikeMermaid(trimmed)) {
      const parsed = parseMermaidToShapes(trimmed, at);
      if (parsed && parsed.shapes.length > 0) {
        commitShapes(enforceFrameStackingOrder([...getShapes(), ...parsed.shapes]));
        setSelectedIds(parsed.shapes.filter((s) => s.type !== 'connector').map((s) => s.id));
        notify(t.mermaidPasted, 'success');
        return true;
      }
    }

    if (STANDALONE_URL_RE.test(trimmed)) {
      if (isVideoEmbedUrl(trimmed)) {
        const id = createShapeId('video');
        const videoShape: BoardShape = {
          id,
          type: 'video',
          x: at.x - 160,
          y: at.y - 100,
          width: 320,
          height: 200,
          src: trimmed,
          name: new URL(trimmed).hostname.replace(/^www\./, ''),
          opacity: 1,
        };
        commitShapes([...getShapes(), videoShape]);
        setSelectedIds([id]);
        return true;
      }

      const bookmarkId = createShapeId('bookmark');
      let host = trimmed;
      try {
        host = new URL(trimmed).hostname.replace(/^www\./, '');
      } catch {
        // keep raw
      }
      const canUnfurl = Boolean(apiEndpoint && isSignedIn);
      const initialBookmark: BoardShape = {
        id: bookmarkId,
        type: 'bookmark',
        x: at.x - 160,
        y: at.y - 68,
        width: 320,
        height: 136,
        url: trimmed,
        title: host,
        description: canUnfurl ? t.bookmarkLoading : trimmed,
        siteName: host,
        loading: canUnfurl,
      };
      commitShapes([...getShapes(), initialBookmark]);
      setSelectedIds([bookmarkId]);

      if (canUnfurl && apiEndpoint) {
        void (async () => {
          try {
            const token = await getActiveWorkspaceToken();
            const res = await fetch(`${apiEndpoint.replace(/\/$/, '')}/links/unfurl`, {
              method: 'POST',
              headers: {
                'Content-Type': 'application/json',
                ...(token ? { Authorization: `Bearer ${token}` } : {}),
              },
              body: JSON.stringify({ url: trimmed }),
            });
            if (!res.ok) throw new Error('unfurl failed');
            const meta = (await res.json()) as {
              title?: string;
              description?: string;
              siteName?: string;
              faviconUrl?: string;
              imageUrl?: string;
            };
            replaceCurrentShapes(
              getShapes().map((s) =>
                s.id === bookmarkId && s.type === 'bookmark'
                  ? {
                      ...s,
                      title: meta.title?.trim() || s.title,
                      description: meta.description?.trim() || trimmed,
                      siteName: meta.siteName?.trim() || s.siteName,
                      faviconUrl: meta.faviconUrl,
                      imageUrl: meta.imageUrl,
                      loading: false,
                    }
                  : s,
              ),
            );
            markBoardDirty();
          } catch {
            replaceCurrentShapes(
              getShapes().map((s) =>
                s.id === bookmarkId && s.type === 'bookmark'
                  ? { ...s, description: trimmed, loading: false }
                  : s,
              ),
            );
          }
        })();
      }
      return true;
    }

    return false;
  };

  const handleInsertPdfFiles = async (files: File[], at: Point) => {
    const file = files[0];
    if (!file) return;
    try {
      const buffer = await file.arrayBuffer();
      const extracted = await extractPdfPagesFromBytes(new Uint8Array(buffer), file.name, 8);
      const pages = extracted.pages.length > 0 ? extracted.pages : [{ pageNumber: 1, excerptText: file.name }];
      const pdfCards = buildPdfPageShapes(pages, file.name, at, undefined, extracted.totalPages || pages.length);
      if (pdfCards.length === 0) return;
      commitShapes(enforceFrameStackingOrder([...getShapes(), ...pdfCards]));
      setSelectedIds(pdfCards.map((c) => c.id));
    } catch {
      notify(t.importFailed, 'error');
    }
  };

  const handlePdfInputChange = (event: ChangeEvent<HTMLInputElement>) => {
    const files = event.target.files ? Array.from(event.target.files) : [];
    if (files.length > 0) {
      void handleInsertPdfFiles(files, getVisibleBoardCenter());
    }
    event.target.value = '';
  };

  const handleInsertVideoFiles = (files: File[], at: Point) => {
    const file = files[0];
    if (!file) return;
    if (file.size > 10 * 1024 * 1024) {
      notify(t.fileTooLarge, 'error');
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      const dataUrl = String(reader.result || '');
      if (!dataUrl.startsWith('data:video/')) return;
      const id = createShapeId('video');
      commitShapes([
        ...getShapes(),
        {
          id,
          type: 'video',
          x: at.x - 160,
          y: at.y - 100,
          width: 320,
          height: 200,
          src: dataUrl,
          name: file.name,
          opacity: 1,
        },
      ]);
      setSelectedIds([id]);
    };
    reader.readAsDataURL(file);
  };

  const handleExtractPdfSticky = (pdfShape: Extract<BoardShape, { type: 'pdfPage' }>, customExcerpt?: string) => {
    const sticky = createStickyFromPdfExcerpt(pdfShape, customExcerpt);
    const link: BoardShape = {
      id: createShapeId('connector'),
      type: 'connector',
      points: [pdfShape.x + pdfShape.width, pdfShape.y + 60, sticky.x, sticky.y + 60],
      stroke: '#d97706',
      strokeWidth: 2,
      routing: 'curve',
      arrowHead: 'end',
      startBindingId: pdfShape.id,
      endBindingId: sticky.id,
    };
    commitShapes([...getShapes(), sticky, link]);
    setSelectedIds([sticky.id]);
  };

  const handleConvertBookmarkToArticle = async (bookmark: Extract<BoardShape, { type: 'bookmark' }>) => {
    let markdown = `Source: [${bookmark.title || bookmark.url}](${bookmark.url})\n\n${bookmark.description || ''}`;
    let pageTitle = bookmark.title || bookmark.url;
    if (apiEndpoint && isSignedIn) {
      try {
        const token = await getActiveWorkspaceToken();
        const res = await fetch(`${apiEndpoint.replace(/\/$/, '')}/links/unfurl`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            ...(token ? { Authorization: `Bearer ${token}` } : {}),
          },
          body: JSON.stringify({ url: bookmark.url, extractArticle: true }),
        });
        if (res.ok) {
          const data = (await res.json()) as { title?: string; readableMarkdown?: string };
          if (data.title?.trim()) pageTitle = data.title.trim();
          if (data.readableMarkdown?.trim()) {
            markdown = `Source: [${pageTitle}](${bookmark.url})\n\n${data.readableMarkdown.trim()}`;
          }
        }
      } catch {
        // Fallback to existing bookmark summary
      }
    }
    const newArtId = createArticleId();
    setSplitInitialDraft({
      title: pageTitle,
      content: { type: 'doc', content: textToArticleBlocks(markdown) },
    });
    setSplitArticleId(newArtId);
    insertArticleReference(
      {
        articleId: newArtId,
        title: pageTitle,
        excerpt: makeExcerpt(markdown),
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      },
      { x: bookmark.x + bookmark.width + 200, y: bookmark.y + 70 },
    );
    notify(t.bookmarkConverted, 'success');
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
    const nextBoardId = createBoardId();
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

    pendingLocalBoardIdRef.current = nextBoardId;
    setCollabSessionTarget(null);
    setActiveBoardOwnerId(undefined);
    setActiveShareToken(undefined);
    applyBoardId(nextBoardId);
    setBoardName(template.boardName);
    resetHistory(allShapes, {
      version: 1,
      boardId: nextBoardId,
      workspaceId: callerWorkspaceId,
      projectId,
      name: template.boardName,
      language,
    });
    setSelectedIds([]);
    setActiveTool('select');
    setScale(0.85);
    setPosition({ x: window.innerWidth / 2 - 120, y: window.innerHeight / 2 + 20 });
    setSplitInitialDraft({
      title: template.pairedArticle.title,
      content: { type: 'doc', content: textToArticleBlocks(template.pairedArticle.markdown) },
    });
    setSplitArticleId(pairedArtId);
    setTemplateGalleryOpen(false);
    markBoardDirty();
    void navigate({ to: '/boards/$boardId', params: { boardId: nextBoardId } });
  };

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

        const nextBoardId = createBoardId();
        pendingLocalBoardIdRef.current = nextBoardId;
        setCollabSessionTarget(null);
        setActiveBoardOwnerId(undefined);
        setActiveShareToken(undefined);
        applyBoardId(nextBoardId);
        setProjectId(projectId);
        setBoardName(generatedName);
        resetHistory(rawShapes, {
          version: 1,
          boardId: nextBoardId,
          workspaceId: callerWorkspaceId,
          projectId,
          name: generatedName,
          language,
        });
        setSelectedId(undefined);
        setActiveTool('select');
        setScale(1);
        setPosition({ x: window.innerWidth / 2, y: window.innerHeight / 2 + 20 });
        setSaveStatus('');
        markBoardDirty();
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

  const openGeneratedBoardFromResultRef = useCallback(
    (job: AiJobPublicSummary): boolean => {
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
        serverPersistedBoardIdsRef.current.add(existingBoardId);
        pendingLocalBoardIdRef.current = null;
        void navigate({ to: '/boards/$boardId', params: { boardId: existingBoardId } });
        return true;
      }

      if (resolved.snapshot) {
        const snap = resolved.snapshot;
        const targetId = snap.boardId || existingBoardId || createBoardId();
        boardSaveClient.setRevision(targetId, resolved.revision);
        if (resolved.revision !== undefined) {
          pendingLocalBoardIdRef.current = null;
          serverPersistedBoardIdsRef.current.add(targetId);
        } else {
          pendingLocalBoardIdRef.current = targetId;
        }
        setCollabSessionTarget(null);
        setActiveBoardOwnerId(undefined);
        setActiveShareToken(undefined);
        restoreSnapshot({ ...snap, boardId: targetId }, targetId);
        if (resolved.revision === undefined) {
          markBoardDirty();
        }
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
      const nextBoardId = existingBoardId || createBoardId();
      boardSaveClient.setRevision(nextBoardId, resolved.revision);
      pendingLocalBoardIdRef.current = resolved.revision === undefined ? nextBoardId : null;
      if (resolved.revision !== undefined) {
        serverPersistedBoardIdsRef.current.add(nextBoardId);
      }
      setCollabSessionTarget(null);
      setActiveBoardOwnerId(undefined);
      setActiveShareToken(undefined);
      applyBoardId(nextBoardId);
      setProjectId(projectId);
      setBoardName(generatedName);
      resetHistory(rawShapes, {
        version: 1,
        boardId: nextBoardId,
        workspaceId: callerWorkspaceId,
        projectId,
        name: generatedName,
        language,
      });
      setSelectedId(undefined);
      setActiveTool('select');
      setScale(1);
      setPosition({ x: window.innerWidth / 2, y: window.innerHeight / 2 + 20 });
      setSaveStatus('');
      if (resolved.revision === undefined) {
        markBoardDirty();
      }
      void navigate({ to: '/boards/$boardId', params: { boardId: nextBoardId } });
      return true;
    },
    [
      applyBoardId,
      callerWorkspaceId,
      language,
      markBoardDirty,
      navigate,
      projectId,
      resetHistory,
      setSelectedId,
    ],
  );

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
          openBoardByIdRef.current(job.boardId, {
            boardOwnerId: job.boardOwnerId ?? activeBoardOwnerIdRef.current,
            shareToken: activeShareToken,
          });
        }
        if (resolvedArticleId) {
          setSplitInitialDraft(null);
          setSplitArticleId(resolvedArticleId);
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
          openBoardByIdRef.current(job.boardId, {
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
              setSplitInitialDraft(null);
              setSplitArticleId(resolvedArticleId);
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
            setSplitInitialDraft(null);
            setSplitArticleId(articleId);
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

  const handleStyleChange = (patch: Partial<BoardStyle>) => {
    setStyle((current) => ({ ...current, ...patch }));
    if (selectedShapes.length === 0) return;
    const next = applyStylePatch(shapes, new Set(selectedShapes.map((shape) => shape.id)), patch);
    if (next.some((shape, index) => shape !== shapes[index])) commitShapes(next);
  };

  const handleTextChange = (text: string) => {
    if (!selectedShape || selectedShapes.length !== 1 || !isTextBearingShape(selectedShape)) return;

    commitShapes(
      shapes.map((shape) =>
        shape.id === selectedShape.id && isTextBearingShape(shape) ? updateShapeTextAndAutoHeight(shape, text) : shape,
      ),
    );
  };

  const paletteCommands = useMemo<PaletteCommandItem[]>(
    () => [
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
    ],
    [collabReadOnly, language, t, shapes, splitArticleId],
  );

  const handleOpenSearchResult = (result: WorkspaceSearchResult) => {
    if (result.kind === 'board') {
      const targetId = result.meta?.boardId || result.id;
      void navigate({ to: '/boards/$boardId', params: { boardId: targetId } });
    } else if (result.kind === 'article') {
      const targetArtId = result.meta?.articleId || result.id;
      if (window.location.pathname.startsWith('/boards/')) {
        setSplitInitialDraft(null);
        setSplitArticleId(targetArtId);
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

  const appContextValue = useMemo(
    () => ({
      authEnabled,
      apiEndpoint,
      language,
      t,
      collaborationStore,
      collabProvider,
      remoteSyncActive,
      collabReadOnly,
      collabCanComment,
      collabRole,
      collabSeatMode,
      collabEffectiveMode,
      collabStatus,
      collabShowSyncedFlash,
      collabCanClaimSeat,
      collabClaimingSeat,
      collabSeatLimit,
      collabUserId,
      collabColor,
      collabDisplayName,
      collabRemotePresences,
      collabOnlineCollaborators,
      followingUserId,
      followedCollaborator,
      activeBoardOwnerId,
      activeShareToken,
      onToggleFollowCollaborator: handleToggleFollowCollaborator,
      onStopFollowingCollaborator: handleStopFollowingCollaborator,
      onClaimEditSeat: handleClaimEditSeat,
      onCursorWorldMove: handleCursorWorldMove,
      subscribeCommentEvent,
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
      workspaceId,
      projectId,
      activeTool,
      boardName,
      boardSaving,
      canRedo,
      canUndo,
      position,
      saveStatus,
      scale,
      selectedIds,
      selectedShape,
      selectedShapes,
      shapes,
      renderedShapes,
      snapshot,
      style,
      splitArticleId,
      splitPaneWidth,
      splitInitialDraft,
      splitPendingAppend,
      onSelectSplitArticle: (id: string) => {
        setSplitInitialDraft(null);
        setSplitArticleId(id);
      },
      onToggleSplitArticle: handleToggleSplitArticle,
      onCloseSplitArticle: () => setSplitArticleId(null),
      onSplitPaneWidthChange: setSplitPaneWidth,
      onConsumedSplitAppend: (id: string) =>
        setSplitPendingAppend((curr) => (curr?.id === id ? null : curr)),
      onSendSelectionToArticle: handleSendSelectionToArticle,
      onSendArticleSelectionToCanvas: handleSendArticleSelectionToCanvas,
      onConvertArticleSelectionToDiagram: (plainText: string) =>
        void handleConvertArticleSelectionToDiagram(plainText),
      onSyncArticleMetaToBoard: handleSyncArticleMetaToBoard,
      presenting,
      presentationIndex,
      onStartPresentation: handleStartPresentation,
      onExitPresentation: () => setPresenting(false),
      onPresentationIndexChange: setPresentationIndex,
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
      onExportMermaid: exportBoardMermaid,
      onImportPdfClick: () => pdfInputRef.current?.click(),
      onInsertPdfFiles: (files: File[], at: Point) => void handleInsertPdfFiles(files, at),
      onInsertVideoFiles: handleInsertVideoFiles,
      onPasteSpecialText: handlePasteSpecialText,
      onOpenBookmark: (bookmark: Extract<BoardShape, { type: 'bookmark' }>) => {
        window.open(bookmark.url, '_blank', 'noopener,noreferrer');
      },
      onOpenVideo: (video: Extract<BoardShape, { type: 'video' }>) => setActiveRichMedia(video),
      onOpenSubBoard: handleOpenSubBoard,
      onOpenPdfPage: (pdfPage: Extract<BoardShape, { type: 'pdfPage' }>) => setActiveRichMedia(pdfPage),
      onExtractPdfSticky: handleExtractPdfSticky,
      onConvertBookmarkToArticle: (bookmark: Extract<BoardShape, { type: 'bookmark' }>) =>
        void handleConvertBookmarkToArticle(bookmark),
      onOpenBoardById: openBoardByIdStable,
      onLeaveBoardRoute: handleLeaveBoardRoute,
      onBoardNameChange: handleBoardNameChange,
      onBoardSave: () => saveBoard('manual'),
      onExport: exportBoard,
      onExportPng: exportBoardPng,
      onRegisterPngExporter: registerPngExporter,
      onArticleInsert: () => setArticleInsertOpen(true),
      onArticleOpen: (targetArticleId: string) => {
        if (window.location.pathname.startsWith('/boards/')) {
          setSplitInitialDraft(null);
          setSplitArticleId(targetArticleId);
        } else {
          void navigate({ to: '/articles/$articleId', params: { articleId: targetArticleId } });
        }
      },
      onImageInsert: () => setImageInsertOpen(true),
      onInsertImageFiles: insertImageFiles,
      onImport: () => importInputRef.current?.click(),
      onAIGenerateBoard: () => {
        if (!collabReadOnly) setAiBoardOpen(true);
      },
      onOpenAssets: () => void navigate({ to: '/assets' }),
      onOpenBilling: () => setBillingModalOpen(true),
      onOpenShare: () => setShareOpen(true),
      onOpenArticles: () => void navigate({ to: '/app', search: { section: 'articles' } }),
      onLanguageChange: handleLanguageChange,
      onNewBoard: createNewBoard,
      onRedo: handleRedo,
      onSelect: setSelectedId,
      onSelectionChange: setSelectedIds,
      onShapesChange: commitShapes,
      onShapesPreview: previewShapes,
      onShapesPreviewPatches: previewShapePatches,
      onShapesCommitPatches: commitShapePatches,
      onStyleChange: handleStyleChange,
      onTextChange: handleTextChange,
      onToolChange: setActiveTool,
      onUndo: handleUndo,
      onViewportChange: updateViewport,
      resetView,
      clearBoard,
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
      onOpenBoard: (nextBoardId: string, nextSnapshot: BoardSnapshot, revision?: number) => {
        const normalizedSnapshot = ensureSnapshotViewport(nextSnapshot);
        boardSaveClient.setRevision(nextBoardId, revision);
        if (revision !== undefined && canUseRealtimeApi && authEnabled && isSignedIn) {
          pendingLocalBoardIdRef.current = null;
          serverPersistedBoardIdsRef.current.add(nextBoardId);
          const nextProjectId = normalizedSnapshot.projectId || 'default';
          const nextBoardName = normalizedSnapshot.name || t.appTitle;
          applyBoardId(nextBoardId);
          setProjectId(nextProjectId);
          setBoardName(nextBoardName);
          collaborationStore.reinitializeForRemoteSync();
          setScale(normalizedSnapshot.viewport.scale);
          setPosition(normalizedSnapshot.viewport.position);
          setSelectedId(undefined);
          setPresenting(false);
          setSaveStatus('');
          clearBoardConflict();
          markBoardSaved();
          setCollabSessionTarget({ boardId: nextBoardId });
        } else {
          // Brand-new unsaved local board (e.g. HomeGenerationBox AI board) or offline mode:
          // preserve all local shapes across route navigation and let autosave persist it!
          pendingLocalBoardIdRef.current = revision === undefined ? nextBoardId : null;
          if (revision !== undefined) {
            serverPersistedBoardIdsRef.current.add(nextBoardId);
          }
          setCollabSessionTarget(null);
          setActiveBoardOwnerId(undefined);
          setActiveShareToken(undefined);
          restoreSnapshot(normalizedSnapshot, nextBoardId);
          if (revision === undefined) {
            markBoardDirty();
          }
        }
      },
      onUsageLimitExceeded: handleUsageLimitExceeded,
      notify,
    }),
    [
      activeArticleDiff, activeBoardOwnerId, activeDiffResult, activeDraftCount, activeDraftDetail, activeDrafts,
      activeShareToken, activeTool, aiJobCancelingIds, aiJobCapsuleItems, alwaysPreviewAiDraft, apiEndpoint, authEnabled, boardName, boardSaving,
      canRedo, canReviewDraft, canUndo, canUseRealtimeApi, clearBoard,
      collabCanClaimSeat, collabCanComment, collabClaimingSeat, collabColor, collabDisplayName,
      collabEffectiveMode, collabOnlineCollaborators, collabProvider, collaborationStore,
      collabReadOnly, collabRemotePresences, collabRole, collabSeatLimit, collabSeatMode,
      collabShowSyncedFlash, collabStatus, collabUserId,
      commentsVisible, commitShapePatches, commitShapes, createNewBoard, diffConflictResolutions, dismissTrackedJob,
      draftActionBusy, draftReviewMode, draftReviewOpen, enqueueTrackedJob, exportBoard, focusedDiffShapeId,
      followedCollaborator, followingUserId,
      handleBoardNameChange, handleCancelAiJob, handleClaimEditSeat, handleCloseArticleDiff, handleCursorWorldMove,
      handleDiscardActiveDraft, handleExitDraftReview, handleFocusDiffShape,
      handleLanguageChange, handleLeaveBoardRoute, handleMergeActiveDraft, handleOpenAiJobResult, handleOpenArticleDiff,
      handleOpenDraftReview, handleRedo, handleRequestChangesActiveDraft, handleResolveDiffConflict,
      handleRestorePreviewedVersion, handleRetryAiJob, handleReviewAiJobDraft, handleStopFollowingCollaborator,
      handleStyleChange, handleSyncArticleMetaToBoard, handleTextChange, handleToggleAllDiffShapes,
      handleToggleAlwaysPreviewAiDraft, handleToggleDiffArticleIncluded, handleToggleDiffShapeIncluded,
      handleToggleFollowCollaborator,
      handleUndo, handleUndoAiDirectResult, handleUsageLimitExceeded, insertImageFiles, isSignedIn,
      language, navigate, notify, openBoardByIdStable, parentBoardCrumb, placingComment, position,
      presentationIndex, presenting, previewShapePatches, previewShapes, projectId, registerArticleImageInserter, registerPendingImageInsertTarget, registerPngExporter, remoteSyncActive, renderedShapes, resetView,
      saveBoard, saveStatus, scale, selectedDiffArticleIds, selectedDiffShapeIds, selectedIds, selectedShape, selectedShapes, setSelectedId,
      shapes, snapshot, splitArticleId, splitInitialDraft, splitPaneWidth, splitPendingAppend, style,
      subscribeAiJobSettled, subscribeCommentEvent, t, updateViewport, versionDiffMeta, workspaceId,
    ],
  );

  return (
    <AppContext.Provider value={appContextValue}>
      <div
        className="relative h-full w-full overflow-hidden bg-transparent"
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
        <Outlet />

        <CommandPalette
          open={commandPaletteOpen}
          onOpenChange={setCommandPaletteOpen}
          apiEndpoint={apiEndpoint}
          workspaceId={workspaceId}
          projectId={projectId}
          commands={paletteCommands}
          t={t}
          onOpenSearchResult={handleOpenSearchResult}
        />

        <TemplateGalleryModal
          open={templateGalleryOpen}
          language={language}
          t={t}
          onOpenChange={setTemplateGalleryOpen}
          onClose={() => setTemplateGalleryOpen(false)}
          onSelectTemplate={handleSelectTemplate}
        />

        <ApiTokensModal
          open={apiTokensOpen}
          apiEndpoint={apiEndpoint}
          workspaceId={workspaceId}
          t={t}
          onOpenChange={setApiTokensOpen}
          onClose={() => setApiTokensOpen(false)}
        />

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
          onRestoreSnapshot={(restoredSnapshot, revision) => {
            boardSaveClient.setRevision(boardId, revision);
            if (remoteSyncActive && collabProviderRef.current?.getState().status === 'connected') {
              // Let the server's authoritative WS 0x00 broadcast update Y.Doc without advancing local clock!
              setBoardName(restoredSnapshot.name || t.appTitle);
              setSelectedId(undefined);
              setPresenting(false);
              setSaveStatus('');
              clearBoardConflict();
              markBoardSaved();
              return;
            }
            restoreSnapshot(restoredSnapshot, boardId);
          }}
        />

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
        <UnsyncedRecoveryDialog
          open={recoveryDialog.open}
          reason={recoveryDialog.reason}
          boardName={boardName}
          unsyncedChangeCount={recoveryDialog.unsyncedCount}
          onExportJson={handleRecoveryExportJson}
          onSavePersonalCopy={handleRecoverySavePersonalCopy}
          onClose={() => setRecoveryDialog((prev) => ({ ...prev, open: false }))}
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
        <Toaster richColors position="bottom-right" />
      </div>
    </AppContext.Provider>
  );
}

function createBoardId() {
  if ('randomUUID' in crypto) {
    return crypto.randomUUID();
  }

  return `board-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
}
