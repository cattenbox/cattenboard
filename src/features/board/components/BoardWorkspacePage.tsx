import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate } from '@tanstack/react-router';
import { useAppContext } from '@/AppContext';
import { ClerkSaveControls, ClerkUserMenu } from '@/components/ClerkSaveControls';
import { Inspector } from '@/components/Inspector';
import { Toolbar } from '@/components/Toolbar';
import { Topbar, type CompactViewMode } from '@/components/Topbar';
import { Sheet, SheetContent, SheetHeader, SheetTitle } from '@/components/ui/sheet';
import { AiJobProgressCapsule } from '@/components/ai-jobs/AiJobProgressCapsule';
import {
  CanvasDiffOverlay,
  CollaboratorsAvatarStack,
  ConnectionStatusPill,
  DraftReviewBanner,
  DraftReviewDrawer,
  ReadonlySeatBanner,
  RemoteCursorsOverlay,
  ViewportFollowBanner,
  type DraftDrawerSnap,
} from '@/components/collaboration';
import { ArticleDiffView } from '@/features/articles/components/ArticleDiffView';
import { createArticleId } from '@/features/articles/articleContent';
import { boardFromArticle } from '@/features/articles/articleLink';
import { findFreeCanvasSpot } from '../mindmapLayout';
import { createId, getFitViewport } from '@/features/board/canvasGeometry';
import type { ResourceReference } from '../../../../shared/resources';
import { rememberVisit } from '@/features/resources/recent';
import { useResources } from '@/features/resources/storage';
import { boardImports } from '../resourceImports';
import { ZOOM_STEP, zoomAroundPoint } from '@/features/board/viewportMath';
import type { BoardCommand } from '@/features/board/canvasShortcuts';
import { useWorkspaceViewport } from '@/hooks/useWorkspaceViewport';
import type { BoardShape } from '@/types';
import { BoardArticleSplitPane } from './BoardArticleSplitPane';
import { CanvasBoard } from './CanvasBoard';
import { CommentPinsLayer } from './CommentPinsLayer';
import { PhoneAiCommandSheet, PhoneCompanionDock } from './PhoneCompanionDock';
import { PresentationOverlay } from './PresentationOverlay';
import { SelectionFloatingBar } from './SelectionFloatingBar';
import { ShortcutsDialog } from './ShortcutsDialog';

export type BoardWorkspacePageProps = {
  routeBoardId: string;
  targetFrameId?: string;
  targetOwner?: string;
  targetShare?: string;
  targetDraftId?: string;
};

export type PhoneBottomSlotMode =
  | 'none'
  | 'diff-sheet'
  | 'inspector-sheet'
  | 'locked-unlock-bar'
  | 'selection-bar'
  | 'companion-dock';

export function resolvePhoneBottomSlot(params: {
  compactViewMode: CompactViewMode;
  presenting: boolean;
  draftReviewOpen: boolean;
  inspectorOpen: boolean;
  selectedShapes: readonly BoardShape[];
  readOnly: boolean;
}): PhoneBottomSlotMode {
  if (params.presenting || params.compactViewMode === 'article') return 'none';
  if (params.draftReviewOpen) return 'diff-sheet';
  if (params.selectedShapes.length > 0 && params.selectedShapes.every((s) => Boolean(s.locked))) {
    return 'locked-unlock-bar';
  }
  if (params.inspectorOpen && params.selectedShapes.length > 0 && !params.readOnly) {
    return 'inspector-sheet';
  }
  if (params.selectedShapes.length > 0 && !params.readOnly) {
    return 'selection-bar';
  }
  return 'companion-dock';
}

const ResourcePanel = lazy(() => import('@/features/resources/ResourcePanel'));

export function BoardWorkspacePage({
  routeBoardId,
  targetFrameId,
  targetOwner,
  targetShare,
  targetDraftId,
}: BoardWorkspacePageProps) {
  const ctx = useAppContext();
  const navigate = useNavigate();
  const viewport = useWorkspaceViewport();
  const [toolLocked, setToolLocked] = useState(false);
  const [shortcutsOpen, setShortcutsOpen] = useState(false);
  const [activeGesture, setActiveGesture] = useState(false);
  const [mobileInspectorOpen, setMobileInspectorOpen] = useState(false);
  const [phoneAiSheetOpen, setPhoneAiSheetOpen] = useState(false);
  const [compactViewMode, setCompactViewMode] = useState<CompactViewMode>('canvas');
  const [draftDrawerSnap, setDraftDrawerSnap] = useState<DraftDrawerSnap>('peek');
  const [showResolvedComments, setShowResolvedComments] = useState(false);
  const [resolvedCommentsCount, setResolvedCommentsCount] = useState(0);
  const [desktopInspectorWidth, setDesktopInspectorWidth] = useState(0);
  const desktopInspectorContainerRef = useRef<HTMLDivElement>(null);
  const autoOpenedDraftRef = useRef<string | null>(null);

  const commandRunnerRef = useRef<((command: BoardCommand) => void) | null>(null);
  const registerCommandRunner = useCallback((run: ((command: BoardCommand) => void) | null) => {
    commandRunnerRef.current = run;
  }, []);

  const quickStickyRunnerRef = useRef<(() => void) | null>(null);
  const registerQuickSticky = useCallback((runner: (() => void) | null) => {
    quickStickyRunnerRef.current = runner;
  }, []);

  const zoomBy = (factor: number) =>
    ctx.onViewportChange(
      zoomAroundPoint({ scale: ctx.scale, position: ctx.position }, ctx.scale * factor, {
        x: window.innerWidth / 2,
        y: window.innerHeight / 2,
      }),
    );

  useEffect(() => {
    if (!targetDraftId) {
      autoOpenedDraftRef.current = null;
      return;
    }
    if (!ctx.boardRouteActive || ctx.snapshot.boardId !== routeBoardId) return;
    if (targetOwner && ctx.activeBoardOwnerId !== targetOwner) return;
    if (targetShare && ctx.activeShareToken !== targetShare) return;
    const key = `${routeBoardId}:${targetDraftId}`;
    if (autoOpenedDraftRef.current === key) return;
    autoOpenedDraftRef.current = key;
    ctx.onOpenDraftReview(targetDraftId);
  }, [
    ctx.boardRouteActive,
    ctx.activeBoardOwnerId,
    ctx.activeShareToken,
    ctx.onOpenDraftReview,
    ctx.snapshot.boardId,
    routeBoardId,
    targetDraftId,
    targetOwner,
    targetShare,
  ]);

  useEffect(() => {
    if (!targetFrameId || !ctx.boardRouteActive) return;
    const frame = ctx.shapes.find((s) => s.id === targetFrameId && s.type === 'frame');
    if (!frame) return;
    const fit = getFitViewport([frame], { width: window.innerWidth, height: window.innerHeight - 96 });
    if (fit) ctx.onViewportChange(fit);
  }, [targetFrameId, ctx.boardRouteActive, ctx.shapes.length]);

  // Automatically close mobile inspector sheet when selection clears
  useEffect(() => {
    if (ctx.selectedShapes.length === 0 && mobileInspectorOpen) {
      setMobileInspectorOpen(false);
    }
  }, [ctx.selectedShapes.length, mobileInspectorOpen]);

  // Measure actual desktop right Inspector width dynamically (replaces hardcoded rightInset=290)
  const desktopInspectorVisible =
    viewport.isDesktop &&
    !ctx.presenting &&
    !ctx.splitArticleId &&
    !ctx.activeArticleDiff &&
    !ctx.collabReadOnly &&
    !ctx.draftReviewOpen;

  useEffect(() => {
    if (!desktopInspectorVisible) {
      setDesktopInspectorWidth(0);
      return undefined;
    }
    const measure = () => {
      const aside = desktopInspectorContainerRef.current?.querySelector('aside');
      if (aside) {
        const rect = aside.getBoundingClientRect();
        setDesktopInspectorWidth(rect.width > 0 ? Math.round(rect.width) + 24 : 0);
      } else {
        setDesktopInspectorWidth(0);
      }
    };
    measure();
    const ro =
      typeof ResizeObserver !== 'undefined' && desktopInspectorContainerRef.current
        ? new ResizeObserver(() => measure())
        : null;
    if (ro && desktopInspectorContainerRef.current) {
      ro.observe(desktopInspectorContainerRef.current);
    }
    window.addEventListener('resize', measure, { passive: true });
    return () => {
      ro?.disconnect();
      window.removeEventListener('resize', measure);
    };
  }, [desktopInspectorVisible]);

  const [studio, setStudio] = useState<ResourceReference | 'all' | null>(null);
  useEffect(() => setStudio(null), [routeBoardId]);
  const selected = ctx.selectedShapes.length === 1 ? ctx.selectedShapes[0] : undefined;
  const selectedResource = selected?.type === 'resource' ? selected : null;
  const { catalog, scope: libraryScope } = useResources(ctx.shapes.some(s => s.type === 'resource'));
  const summaries = useMemo(() => new Map(catalog.data?.items.map(item => [item.id, item])), [catalog.data]);
  const located = useRef('');
  useEffect(() => {
    if (!ctx.boardRouteActive || ctx.snapshot.boardId !== routeBoardId) return;
    rememberVisit(libraryScope, {kind:'board', id:routeBoardId});
  }, [libraryScope, routeBoardId, ctx.boardRouteActive, ctx.snapshot.boardId]);
  const imports = useMemo(() => typeof studio === 'string' && !ctx.collabReadOnly
    ? (['mindmap','slides'] as const).flatMap(kind => boardImports(kind, ctx.shapes, ctx.selectedShapes, ctx.boardName, ctx.language === 'zh' ? '分组' : 'Group'))
    : [], [studio, ctx.shapes, ctx.selectedShapes, ctx.boardName, ctx.language, ctx.collabReadOnly]);
  const canvasContainer = useRef<HTMLDivElement>(null);
  const insertResource = (ref: ResourceReference) => {
    setStudio(null);
    if (ctx.collabReadOnly || ctx.draftReviewOpen || ctx.snapshot.boardId !== routeBoardId) return;
    const bounds = canvasContainer.current?.getBoundingClientRect();
    const shapes = ctx.collaborationStore.getShapes();
    const width = 320, height = 144;
    const center = findFreeCanvasSpot(shapes, {
      x: ((bounds?.width ?? window.innerWidth) / 2 - ctx.position.x) / ctx.scale,
      y: ((bounds?.height ?? window.innerHeight) / 2 - ctx.position.y) / ctx.scale,
    }, { width, height });
    const id = createId('resource');
    ctx.onShapesChange([...shapes, {
      type: 'resource', id, ...ref, x: center.x - width / 2, y: center.y - height / 2, width, height,
    }]);
    ctx.onToolChange('select');
    ctx.onSelectionChange([id]);
  };
  useEffect(() => {
    if (!ctx.boardRouteActive || ctx.snapshot.boardId !== routeBoardId) return;
    const reference = new URLSearchParams(window.location.search).get('reference');
    if (!reference || located.current === reference) return;
    const card = ctx.shapes.find(s => s.type === 'resource' && s.resourceId === reference);
    const bounds = canvasContainer.current?.getBoundingClientRect();
    if (!card || !bounds) return;
    const fit = getFitViewport([card], bounds);
    if (fit) {
      located.current = reference;
      ctx.onViewportChange(fit);
      ctx.onSelectionChange([card.id]);
    }
  }, [routeBoardId, ctx.boardRouteActive, ctx.snapshot.boardId, ctx.shapes]);
  const referencedArticles = useMemo(() => {
    const seen = new Set<string>();
    return ctx.shapes.flatMap((shape) => {
      if (shape.type !== 'article' || seen.has(shape.articleId)) return [];
      seen.add(shape.articleId);
      return [{ articleId: shape.articleId, title: shape.title }];
    });
  }, [ctx.shapes]);

  // Handle switching between Canvas and Article in <1024px compact workspace
  const handleCompactViewModeChange = useCallback(
    (mode: CompactViewMode) => {
      setCompactViewMode(mode);
      if (mode === 'article' && !ctx.splitArticleId && !ctx.activeArticleDiff) {
        if (referencedArticles.length > 0) {
          ctx.onSelectSplitArticle(referencedArticles[0].articleId);
        } else {
          ctx.onSelectSplitArticle(createArticleId());
        }
      }
    },
    [ctx, referencedArticles],
  );

  // Sync compactViewMode when a regular article is opened from canvas on <1024px.
  // Article diffs on <1024px open fullscreen ArticleDiffView (z-130) over canvas so returning lands back in DraftReviewDrawer half snap.
  useEffect(() => {
    if (viewport.isCompactWorkspace && ctx.splitArticleId && !ctx.activeArticleDiff) {
      setCompactViewMode('article');
    }
  }, [viewport.isCompactWorkspace, ctx.splitArticleId, ctx.activeArticleDiff]);

  useEffect(() => {
    if (!ctx.draftReviewOpen) {
      setDraftDrawerSnap('peek');
    }
  }, [ctx.draftReviewOpen]);

  const activeRightInset = useMemo(() => {
    if (viewport.isCompactWorkspace) return 0;
    if (ctx.splitArticleId || ctx.activeArticleDiff) return ctx.splitPaneWidth + 24;
    if (desktopInspectorVisible) return desktopInspectorWidth;
    return 16;
  }, [
    ctx.activeArticleDiff,
    ctx.splitArticleId,
    ctx.splitPaneWidth,
    desktopInspectorVisible,
    desktopInspectorWidth,
    viewport.isCompactWorkspace,
  ]);

  const activeLeftInset = useMemo(() => {
    if (viewport.isCompactWorkspace) return 0;
    if (viewport.isPadLandscape) return 76;
    return 72;
  }, [viewport.isCompactWorkspace, viewport.isPadLandscape]);

  const phoneBottomSlot = resolvePhoneBottomSlot({
    compactViewMode,
    presenting: ctx.presenting,
    draftReviewOpen: ctx.draftReviewOpen,
    inspectorOpen: mobileInspectorOpen,
    selectedShapes: ctx.selectedShapes,
    readOnly: ctx.collabReadOnly,
  });

  const compactBottomOffsetPx = useMemo(() => {
    if (!viewport.isCompactWorkspace) return 0;
    if (ctx.draftReviewOpen) return 68;
    if (viewport.isPhone) {
      if (phoneBottomSlot === 'locked-unlock-bar') return 56;
      if (phoneBottomSlot === 'companion-dock' || phoneBottomSlot === 'selection-bar') return 64;
      return 12;
    }
    // pad-portrait
    return 66;
  }, [ctx.draftReviewOpen, phoneBottomSlot, viewport.isCompactWorkspace, viewport.isPhone]);

  const hideCompactAiBar = Boolean(
    viewport.isCompactWorkspace &&
      (compactViewMode === 'article' ||
        mobileInspectorOpen ||
        phoneAiSheetOpen ||
        Boolean(ctx.activeArticleDiff) ||
        (ctx.draftReviewOpen && draftDrawerSnap !== 'peek')),
  );

  const compactAiBarVisible = Boolean(
    viewport.isCompactWorkspace &&
      !ctx.presenting &&
      !hideCompactAiBar &&
      ctx.aiJobCapsuleItems.length > 0,
  );

  // Lift Zoom Capsule above the 44px AI progress bar when visible on <1024px (zero collision)
  const compactZoomBottomOffsetPx = compactAiBarVisible
    ? compactBottomOffsetPx + 44
    : compactBottomOffsetPx;

  const handleToggleShowResolvedComments = useCallback(() => {
    setShowResolvedComments((prev) => {
      const next = !prev;
      if (next && !ctx.commentsVisible) {
        ctx.onToggleComments();
      }
      return next;
    });
  }, [ctx]);

  const handleDiffKeepItem = useCallback(
    (shapeId: string) => {
      const match = ctx.activeDiffResult?.items.find((item) => item.shapeId === shapeId);
      if (!ctx.selectedDiffShapeIds.has(shapeId)) {
        ctx.onToggleDiffShapeIncluded(shapeId);
      }
      if (match?.kind === 'conflict') {
        ctx.onResolveDiffConflict(shapeId, 'accept_draft');
      }
    },
    [ctx],
  );

  const handleDiffRejectItem = useCallback(
    (shapeId: string) => {
      const match = ctx.activeDiffResult?.items.find((item) => item.shapeId === shapeId);
      if (match?.kind === 'conflict') {
        ctx.onResolveDiffConflict(shapeId, 'keep_main');
      } else if (ctx.selectedDiffShapeIds.has(shapeId)) {
        ctx.onToggleDiffShapeIncluded(shapeId);
      }
    },
    [ctx],
  );

  const handleTogglePlacingComment = useCallback(() => {
    if (!ctx.placingComment && !ctx.commentsVisible) {
      ctx.onToggleComments();
    }
    ctx.onPlacingCommentChange(!ctx.placingComment);
  }, [ctx]);

  const handleQuickPhotoFiles = useCallback(
    (files: File[]) => {
      const center = {
        x: (window.innerWidth / 2 - ctx.position.x) / ctx.scale,
        y: (window.innerHeight / 2 - ctx.position.y) / ctx.scale,
      };
      ctx.onInsertImageFiles(files, center);
    },
    [ctx],
  );

  // Slot 2 In-Flow Status Banner Priority (<1024px): ReadonlySeatBanner > DraftReviewBanner > FollowBanner
  const renderCompactSlot2Banner = () => {
    if (!viewport.isCompactWorkspace || ctx.presenting) return null;
    if (ctx.remoteSyncActive && ctx.collabEffectiveMode !== 'edit') {
      return (
        <ReadonlySeatBanner
          inFlow
          role={ctx.collabRole}
          effectiveMode={ctx.collabEffectiveMode}
          canClaimSeat={ctx.collabCanClaimSeat}
          claimingSeat={ctx.collabClaimingSeat}
          seatLimit={ctx.collabSeatLimit}
          onClaimEditSeat={ctx.onClaimEditSeat}
          onUpgradePremium={ctx.onOpenBilling}
          t={ctx.t}
        />
      );
    }
    if (ctx.draftReviewOpen && ctx.activeDiffResult) {
      return (
        <DraftReviewBanner
          inFlow
          title={
            ctx.draftReviewMode === 'version'
              ? ctx.versionDiffMeta?.label ?? ctx.t.versionDiffPreviewTitle
              : ctx.activeDraftDetail?.title ?? ctx.t.draftReviewModeTitle
          }
          actorType={ctx.activeDraftDetail?.actorType}
          actorName={ctx.activeDraftDetail?.actorName}
          summary={ctx.activeDiffResult.summary}
          articleCount={ctx.activeDraftDetail?.articleDiffs?.length ?? 0}
          layoutReport={ctx.activeDraftDetail?.layoutReport}
          mode={ctx.draftReviewMode}
          t={ctx.t}
          onExit={ctx.onExitDraftReview}
        />
      );
    }
    if (ctx.remoteSyncActive && ctx.followedCollaborator) {
      return (
        <ViewportFollowBanner
          inFlow
          followedCollaborator={ctx.followedCollaborator}
          onStopFollowing={ctx.onStopFollowingCollaborator}
          t={ctx.t}
        />
      );
    }
    return null;
  };

  const connection = {
    status: ctx.collabStatus,
    pending: ctx.collabPendingWrites,
    showSyncedFlash: ctx.collabShowSyncedFlash,
    t: ctx.t,
  };
  const compactCollabStack = ctx.remoteSyncActive ? (
    <>
      <ConnectionStatusPill {...connection} compact />
      <CollaboratorsAvatarStack
        collaborators={ctx.collabOnlineCollaborators}
        currentUserId={ctx.collabUserId}
        followingUserId={ctx.followingUserId}
        maxVisible={3}
        onToggleFollow={ctx.onToggleFollowCollaborator}
        t={ctx.t}
      />
    </>
  ) : null;

  const topbarNode = !ctx.presenting ? (
    <Topbar
      zoom={ctx.scale}
      language={ctx.language}
      boardName={ctx.boardName}
      t={ctx.t}
      onZoomIn={() => zoomBy(ZOOM_STEP)}
      onZoomOut={() => zoomBy(1 / ZOOM_STEP)}
      onResetView={ctx.resetView}
      onUndo={ctx.onUndo}
      onRedo={ctx.onRedo}
      onNewBoard={() => {
        const id = ctx.onNewBoard();
        void navigate({ to: '/boards/$boardId', params: { boardId: id } });
      }}
      onOpenHome={() => void navigate({ to: '/app', search: { section: 'boards' } })}
      onBoardNameChange={ctx.onBoardNameChange}
      onLanguageChange={ctx.onLanguageChange}
      onExport={ctx.onExport}
      onExportPng={ctx.onExportPng}
      onExportMermaid={ctx.onExportMermaid}
      onImport={ctx.onImport}
      onImportPdf={ctx.onImportPdfClick}
      onAIGenerateBoard={ctx.onAIGenerateBoard}
      onOpenBilling={ctx.onOpenBilling}
      onOpenAssets={() => void navigate({ to: '/assets' })}
      onShare={ctx.onOpenShare}
      onOpenArticles={() => void navigate({ to: '/app', search: { section: 'articles' } })}
      onToggleSplitArticle={ctx.onToggleSplitArticle}
      splitArticleOpen={Boolean(ctx.splitArticleId)}
      onStartPresentation={ctx.onStartPresentation}
      onInsertReference={ctx.collabReadOnly || ctx.draftReviewOpen ? undefined : () => setStudio('all')}
      onOpenCommandPalette={ctx.onOpenCommandPalette}
      onOpenTemplates={ctx.onOpenTemplates}
      onOpenVersionHistory={ctx.onOpenVersionHistory}
      onToggleComments={ctx.onToggleComments}
      commentsActive={ctx.commentsVisible}
      showResolvedComments={showResolvedComments}
      resolvedCommentsCount={resolvedCommentsCount}
      onToggleShowResolvedComments={handleToggleShowResolvedComments}
      onOpenApiTokens={ctx.onOpenApiTokens}
      parentBoardCrumb={ctx.parentBoardCrumb}
      onNavigateParentBoard={ctx.onNavigateParentBoard}
      canUndo={ctx.canUndo}
      canRedo={ctx.canRedo}
      readOnly={ctx.collabReadOnly || ctx.draftReviewOpen}
      activeDraftCount={ctx.activeDraftCount}
      draftReviewActive={ctx.draftReviewOpen && ctx.draftReviewMode === 'draft'}
      onOpenDraftReview={() => ctx.onOpenDraftReview()}
      alwaysPreviewAiDraft={ctx.alwaysPreviewAiDraft}
      onToggleAlwaysPreviewAiDraft={ctx.onToggleAlwaysPreviewAiDraft}
      compactViewMode={compactViewMode}
      onCompactViewModeChange={handleCompactViewModeChange}
      compactCollabStack={compactCollabStack}
      collaboratorsCount={ctx.collabOnlineCollaborators.length}
      collabConnectionStatus={ctx.remoteSyncActive ? ctx.collabStatus : undefined}
      collabControls={
        ctx.remoteSyncActive ? (
          <>
            <ConnectionStatusPill {...connection} />
            <CollaboratorsAvatarStack
              collaborators={ctx.collabOnlineCollaborators}
              currentUserId={ctx.collabUserId}
              followingUserId={ctx.followingUserId}
              onToggleFollow={ctx.onToggleFollowCollaborator}
              t={ctx.t}
            />
          </>
        ) : null
      }
      saveStatus={
        ctx.remoteSyncActive
          ? undefined
          : ctx.authEnabled && ctx.apiEndpoint
            ? ctx.saveStatus
            : ctx.saveStatus || ctx.t.authSetupRequired
      }
      authControls={
        ctx.authEnabled && !ctx.remoteSyncActive ? (
          <ClerkSaveControls t={ctx.t} busy={ctx.boardSaving} onSave={ctx.onBoardSave} />
        ) : null
      }
      userControls={ctx.authEnabled ? <ClerkUserMenu /> : null}
    />
  ) : null;

  const canvasNode = (
    <CanvasBoard
      readOnly={!!studio || ctx.presenting || ctx.collabReadOnly || ctx.draftReviewOpen}
      diffDimActive={ctx.draftReviewOpen}
      diffHighlightedShapeIds={ctx.selectedDiffShapeIds}
      activeTool={ctx.activeTool}
      shapes={ctx.renderedShapes}
      canonicalShapes={ctx.shapes}
      selectedIds={ctx.selectedIds}
      style={ctx.style}
      t={ctx.t}
      onShapesChange={ctx.onShapesChange}
      onShapesPreview={ctx.onShapesPreview}
      onShapesPreviewPatches={ctx.onShapesPreviewPatches}
      onShapesCommitPatches={ctx.onShapesCommitPatches}
      onSelectionChange={ctx.onSelectionChange}
      scale={ctx.scale}
      position={ctx.position}
      onViewportChange={ctx.onViewportChange}
      resourceSummaries={summaries}
      onResourceOpen={setStudio}
      onArticleOpen={ctx.onArticleOpen}
      onToolChange={ctx.onToolChange}
      onUndo={ctx.onUndo}
      onRedo={ctx.onRedo}
      onRegisterPngExporter={ctx.onRegisterPngExporter}
      onRegisterQuickSticky={registerQuickSticky}
      compactBottomOffsetPx={compactZoomBottomOffsetPx}
      toolLocked={toolLocked}
      onToolLockChange={setToolLocked}
      onOpenShortcuts={() => setShortcutsOpen(true)}
      onRegisterCommandRunner={registerCommandRunner}
      onInsertImageFiles={ctx.onInsertImageFiles}
      onInsertPdfFiles={ctx.onInsertPdfFiles}
      onInsertVideoFiles={ctx.onInsertVideoFiles}
      onPasteSpecialText={ctx.onPasteSpecialText}
      onOpenBookmark={ctx.onOpenBookmark}
      onOpenVideo={ctx.onOpenVideo}
      onOpenSubBoard={ctx.onOpenSubBoard}
      onOpenPdfPage={ctx.onOpenPdfPage}
      onActiveGestureChange={setActiveGesture}
      onCursorWorldMove={ctx.remoteSyncActive ? ctx.onCursorWorldMove : undefined}
    />
  );

  const splitArticleNode = (fullscreenInCompact: boolean) => (
    <BoardArticleSplitPane
      fullscreenInCompact={fullscreenInCompact}
      topOffsetPx={
        !fullscreenInCompact && viewport.isPadLandscape
          ? ctx.draftReviewOpen
            ? 96
            : 64
          : undefined
      }
      articleId={ctx.splitArticleId ?? ctx.activeArticleDiff?.articleId ?? referencedArticles[0]?.articleId ?? ''}
      boardId={routeBoardId}
      boardOwnerId={ctx.activeBoardOwnerId}
      shareToken={ctx.activeShareToken}
      referencedArticles={referencedArticles}
      authEnabled={ctx.authEnabled}
      apiEndpoint={ctx.apiEndpoint}
      language={ctx.language}
      t={ctx.t}
      width={ctx.splitPaneWidth}
      onWidthChange={ctx.onSplitPaneWidthChange}
      initialDraft={ctx.splitInitialDraft}
      pendingAppendBlocks={ctx.splitPendingAppend}
      onConsumedAppendBlocks={ctx.onConsumedSplitAppend}
      onSelectArticle={ctx.onSelectSplitArticle}
      onOpenFullPage={(artId) =>
        void navigate({
          to: '/articles/$articleId',
          params: { articleId: artId },
          search: {
            ...(routeBoardId ? { boardId: routeBoardId } : {}),
            ...(ctx.activeBoardOwnerId ? { owner: ctx.activeBoardOwnerId } : {}),
            ...(ctx.activeShareToken ? { share: ctx.activeShareToken } : {}),
          },
        })
      }
      onClose={() => {
        ctx.onCloseSplitArticle();
        if (fullscreenInCompact) setCompactViewMode('canvas');
      }}
      onNotify={ctx.notify}
      onOpenBoard={(id) => void navigate(boardFromArticle(id, {
        boardId: routeBoardId,
        owner: ctx.activeBoardOwnerId,
        share: ctx.activeShareToken,
      }))}
      onUsageLimitExceeded={ctx.onUsageLimitExceeded}
      onSendSelectionToCanvas={ctx.onSendArticleSelectionToCanvas}
      onConvertSelectionToDiagram={ctx.onConvertArticleSelectionToDiagram}
      onArticleMetaChange={ctx.onSyncArticleMetaToBoard}
      collabProvider={ctx.collabProvider}
      collabReadOnly={ctx.collabReadOnly}
      collabUser={{
        name: ctx.collabDisplayName,
        color: ctx.collabColor ?? '#2563EB',
      }}
      activeArticleDiff={
        ctx.activeArticleDiff
          ? {
              entry: ctx.activeArticleDiff,
              accepted: ctx.selectedDiffArticleIds.has(ctx.activeArticleDiff.articleId),
              canToggle: ctx.canReviewDraft && !ctx.draftActionBusy,
              onToggleAccepted: () =>
                ctx.onToggleDiffArticleIncluded(ctx.activeArticleDiff!.articleId),
              onCloseDiff: ctx.onCloseArticleDiff,
            }
          : null
      }
    />
  );

  if (!ctx.boardRouteActive || ctx.snapshot.boardId !== routeBoardId) {
    return <div role="status" className="grid h-full place-items-center">{ctx.t.loading}</div>;
  }

  return (
    <div
      data-slot="board-workspace-root"
      data-viewport-tier={viewport.tier}
      data-input-mode={viewport.inputMode}
      data-canvas-gesturing={activeGesture ? 'true' : 'false'}
      data-shape-count={ctx.shapes.length}
      className={
        viewport.isCompactWorkspace
          ? 'flex h-[var(--viewport-h,100dvh)] w-full flex-col overflow-hidden overscroll-none bg-[color:var(--surface-subtle)]'
          : 'relative h-[var(--viewport-h,100dvh)] w-full overflow-hidden overscroll-none'
      }
    >
      {/* Slot 1: Topbar */}
      {topbarNode}

      {/* Slot 2: In-Flow Status Banner (<1024px) */}
      {renderCompactSlot2Banner()}

      {/* Slot 3: Main Workspace */}
      <div
        className={
          viewport.isCompactWorkspace
            ? 'relative min-h-0 flex-1 overflow-hidden'
            : 'relative h-full w-full overflow-hidden'
        }
      >
        {viewport.isCompactWorkspace && compactViewMode === 'article' && !ctx.presenting ? (
          <div
            key="compact-article"
            data-slot="compact-workspace-article"
            className="h-full w-full animate-in fade-in-0 slide-in-from-right-3 duration-180 motion-reduce:animate-none"
          >
            {splitArticleNode(true)}
          </div>
        ) : (
          <div
            key="compact-canvas"
            ref={canvasContainer}
            data-slot="compact-workspace-canvas"
            className="relative h-full w-full animate-in fade-in-0 slide-in-from-left-3 duration-180 motion-reduce:animate-none"
          >
            {canvasNode}
            {ctx.remoteSyncActive && !ctx.presenting ? (
              <RemoteCursorsOverlay
                presences={ctx.collabRemotePresences}
                shapes={ctx.renderedShapes}
                viewport={{ x: ctx.position.x, y: ctx.position.y, scale: ctx.scale }}
                currentUserId={ctx.collabUserId}
              />
            ) : null}

            <CommentPinsLayer
              apiEndpoint={ctx.apiEndpoint}
              boardId={routeBoardId}
              boardOwnerId={ctx.activeBoardOwnerId}
              shareToken={ctx.activeShareToken}
              workspaceId={ctx.workspaceId}
              boardRole={ctx.collabRole}
              canComment={ctx.collabCanComment}
              subscribeCommentEvent={ctx.subscribeCommentEvent}
              shapes={ctx.renderedShapes}
              scale={ctx.scale}
              position={ctx.position}
              t={ctx.t}
              visible={ctx.commentsVisible && !ctx.presenting}
              placingComment={ctx.placingComment && ctx.collabCanComment}
              onPlacingCommentChange={ctx.onPlacingCommentChange}
              showResolved={showResolvedComments}
              onResolvedCountChange={setResolvedCommentsCount}
            />

            {ctx.draftReviewOpen && ctx.activeDiffResult && !ctx.presenting ? (
              <CanvasDiffOverlay
                mode={ctx.draftReviewMode}
                items={ctx.activeDiffResult.items}
                selectedIds={ctx.selectedDiffShapeIds}
                conflictResolutions={ctx.diffConflictResolutions}
                focusedShapeId={ctx.focusedDiffShapeId}
                viewport={{ x: ctx.position.x, y: ctx.position.y, scale: ctx.scale }}
                canReview={ctx.canReviewDraft && !ctx.draftActionBusy}
                t={ctx.t}
                onSelectItem={(shapeId) => {
                  const match = ctx.activeDiffResult?.items.find((item) => item.shapeId === shapeId);
                  if (match) ctx.onFocusDiffShape(match);
                }}
                onKeepItem={handleDiffKeepItem}
                onRejectItem={handleDiffRejectItem}
              />
            ) : null}
          </div>
        )}
      </div>

      {/* >=1024px Floating Banners (in-flow Slot 2 handles <1024px) */}
      {!viewport.isCompactWorkspace && ctx.remoteSyncActive && !ctx.presenting ? (
        <>
          <ViewportFollowBanner
            followedCollaborator={ctx.followedCollaborator}
            onStopFollowing={ctx.onStopFollowingCollaborator}
            t={ctx.t}
          />
          {ctx.collabEffectiveMode !== 'edit' ? (
            <div
              className={`pointer-events-none fixed left-1/2 z-[50] -translate-x-1/2 ${
                ctx.followedCollaborator ? 'top-[116px]' : 'top-[72px]'
              }`}
            >
              <div className="pointer-events-auto">
                <ReadonlySeatBanner
                  role={ctx.collabRole}
                  effectiveMode={ctx.collabEffectiveMode}
                  canClaimSeat={ctx.collabCanClaimSeat}
                  claimingSeat={ctx.collabClaimingSeat}
                  seatLimit={ctx.collabSeatLimit}
                  onClaimEditSeat={ctx.onClaimEditSeat}
                  onUpgradePremium={ctx.onOpenBilling}
                  t={ctx.t}
                />
              </div>
            </div>
          ) : null}
        </>
      ) : null}

      {/* Toolbars (Pad Portrait bottom creation bar / Pad Landscape & Desktop left strip; hidden on Phone) */}
      {!ctx.presenting &&
      (!ctx.draftReviewOpen || viewport.isPadLandscape) &&
      !(viewport.isCompactWorkspace && compactViewMode === 'article') &&
      !(
        viewport.isPadPortrait &&
        ctx.selectedShapes.length > 0 &&
        ctx.selectedShapes.every((s) => Boolean(s.locked))
      ) ? (
        <Toolbar
          activeTool={ctx.activeTool}
          t={ctx.t}
          onToolChange={ctx.onToolChange}
          toolLocked={toolLocked}
          onToolLockChange={setToolLocked}
          onImageInsert={ctx.onImageInsert}
          onArticleInsert={ctx.onArticleInsert}
          readOnly={ctx.collabReadOnly}
          canComment={ctx.collabCanComment}
          placingComment={ctx.placingComment}
          onTogglePlacingComment={handleTogglePlacingComment}
          onAIGenerateBoard={ctx.onAIGenerateBoard}
          onUndo={ctx.onUndo}
          onRedo={ctx.onRedo}
          canUndo={ctx.canUndo}
          canRedo={ctx.canRedo}
        />
      ) : null}

      {/* Slot 4: Phone 5-Entry Companion Dock (mutually exclusive bottom slot state machine) */}
      {viewport.isPhone && phoneBottomSlot === 'companion-dock' ? (
        <PhoneCompanionDock
          activeTool={ctx.activeTool}
          readOnly={ctx.collabReadOnly}
          canComment={ctx.collabCanComment}
          placingComment={ctx.placingComment}
          t={ctx.t}
          onBrowse={() => {
            ctx.onPlacingCommentChange(false);
            ctx.onToolChange('select');
          }}
          onQuickSticky={() => {
            ctx.onPlacingCommentChange(false);
            quickStickyRunnerRef.current?.();
          }}
          onQuickPhotoFiles={handleQuickPhotoFiles}
          onToggleComment={handleTogglePlacingComment}
          onOpenAiSheet={() => setPhoneAiSheetOpen(true)}
        />
      ) : null}

      {/* Phone Lightweight AI Command Bottom Sheet (z-110) */}
      <PhoneAiCommandSheet
        open={phoneAiSheetOpen}
        onOpenChange={setPhoneAiSheetOpen}
        t={ctx.t}
        onOpenFullAiGenerator={ctx.onAIGenerateBoard}
        onSynthesizeArticle={ctx.onAiSynthesizeArticleFromSelection}
      />

      {/* Draft Review Drawer */}
      {ctx.draftReviewOpen && ctx.activeDiffResult && !ctx.presenting ? (
        <DraftReviewDrawer
          open={ctx.draftReviewOpen}
          mode={ctx.draftReviewMode}
          drafts={ctx.activeDrafts}
          activeDraft={ctx.activeDraftDetail}
          versionPreviewMeta={ctx.versionDiffMeta}
          diffResult={ctx.activeDiffResult}
          selectedShapeIds={ctx.selectedDiffShapeIds}
          selectedArticleIds={ctx.selectedDiffArticleIds}
          conflictResolutions={ctx.diffConflictResolutions}
          focusedShapeId={ctx.focusedDiffShapeId}
          canReview={ctx.canReviewDraft}
          busy={ctx.draftActionBusy}
          snap={draftDrawerSnap}
          onSnapChange={setDraftDrawerSnap}
          splitPaneOpen={Boolean(ctx.splitArticleId || ctx.activeArticleDiff)}
          t={ctx.t}
          onSelectDraft={(draftId) => ctx.onOpenDraftReview(draftId)}
          onToggleShapeIncluded={ctx.onToggleDiffShapeIncluded}
          onToggleAllShapes={ctx.onToggleAllDiffShapes}
          onToggleArticleIncluded={ctx.onToggleDiffArticleIncluded}
          onResolveConflict={ctx.onResolveDiffConflict}
          onFocusShape={ctx.onFocusDiffShape}
          onOpenArticleDiff={ctx.onOpenArticleDiff}
          onMerge={ctx.onMergeActiveDraft}
          onRequestChanges={ctx.onRequestChangesActiveDraft}
          onDiscard={ctx.onDiscardActiveDraft}
          onRestoreVersion={ctx.onRestorePreviewedVersion}
          onExit={ctx.onExitDraftReview}
        />
      ) : null}

      {/* <1024px Fullscreen ArticleDiffView (z-130) */}
      {viewport.isCompactWorkspace && ctx.activeArticleDiff && !ctx.presenting ? (
        <ArticleDiffView
          fullscreen
          entry={ctx.activeArticleDiff}
          accepted={ctx.selectedDiffArticleIds.has(ctx.activeArticleDiff.articleId)}
          canToggle={ctx.canReviewDraft && !ctx.draftActionBusy}
          t={ctx.t}
          onToggleAccepted={() =>
            ctx.onToggleDiffArticleIncluded(ctx.activeArticleDiff!.articleId)
          }
          onAcceptAll={() => {
            if (!ctx.selectedDiffArticleIds.has(ctx.activeArticleDiff!.articleId)) {
              ctx.onToggleDiffArticleIncluded(ctx.activeArticleDiff!.articleId);
            }
            ctx.onCloseArticleDiff();
            setDraftDrawerSnap('half');
          }}
          onBackToList={() => {
            ctx.onCloseArticleDiff();
            setDraftDrawerSnap('half');
          }}
        />
      ) : null}

      {/* Presentation OR SelectionFloatingBar / Locked Unlock Bar */}
      {ctx.presenting ? (
        <PresentationOverlay t={ctx.t} shapes={ctx.shapes} onExit={ctx.onExitPresentation} />
      ) : studio ? (
        <Suspense fallback={null}>
          <ResourcePanel key={routeBoardId} target={studio} host={{kind:'board',id:routeBoardId,title:ctx.boardName}} imports={imports} close={() => setStudio(null)}
            readOnly={ctx.collabReadOnly || ctx.draftReviewOpen} insert={insertResource} />
        </Suspense>
      ) : !ctx.collabReadOnly &&
        !ctx.draftReviewOpen &&
        !(viewport.isCompactWorkspace && compactViewMode === 'article') &&
        !(viewport.isPhone && phoneBottomSlot === 'inspector-sheet') ? (
        <SelectionFloatingBar
          selectedShapes={ctx.selectedShapes}
          defaultStyle={ctx.style}
          scale={ctx.scale}
          position={ctx.position}
          t={ctx.t}
          leftInset={activeLeftInset}
          rightInset={activeRightInset}
          topInset={viewport.isPadPortrait ? 64 : 68}
          bottomInset={viewport.isPadPortrait ? 88 : 76}
          hidden={activeGesture || ctx.placingComment}
          onStyleChange={ctx.onStyleChange}
          onCommand={(command) => commandRunnerRef.current?.(command)}
          onDeselect={() => ctx.onSelectionChange([])}
          onOpenOriginal={selectedResource ? () => setStudio(selectedResource) : undefined}
          onAiCluster={ctx.onAiClusterSelection}
          onAiSynthesizeArticle={ctx.onAiSynthesizeArticleFromSelection}
          onSendSelectionToArticle={ctx.onSendSelectionToArticle}
          onExtractPdfSticky={(pdf: Extract<BoardShape, { type: 'pdfPage' }>) => ctx.onExtractPdfSticky(pdf)}
          onConvertBookmarkToArticle={ctx.onConvertBookmarkToArticle}
          onOpenMoreStyles={() => setMobileInspectorOpen(true)}
          onOpenAiSheet={() => setPhoneAiSheetOpen(true)}
        />
      ) : null}

      <ShortcutsDialog open={shortcutsOpen} t={ctx.t} onOpenChange={setShortcutsOpen} />

      {/* Desktop Right Inspector (>=1280px) */}
      {desktopInspectorVisible ? (
        <div ref={desktopInspectorContainerRef}>
          <Inspector
            selectedShapes={ctx.selectedShapes}
            style={ctx.style}
            t={ctx.t}
            shapeCount={ctx.shapes.length}
            onStyleChange={ctx.onStyleChange}
            onCommand={(command) => commandRunnerRef.current?.(command)}
            onTextChange={ctx.onTextChange}
            onClear={ctx.clearBoard}
          />
        </div>
      ) : null}

      {/* >=1024px Right Split-Pane Article */}
      {!viewport.isCompactWorkspace && !ctx.presenting && (ctx.splitArticleId || ctx.activeArticleDiff)
        ? splitArticleNode(false)
        : null}

      {/* Inspector Bottom Sheet (<1024px, z-110) / Right Sheet (Pad Landscape) */}
      <Sheet open={mobileInspectorOpen} onOpenChange={setMobileInspectorOpen}>
        <SheetContent
          side={viewport.isCompactWorkspace ? 'bottom' : 'right'}
          data-slot="inspector-bottom-sheet"
          className={
            viewport.isCompactWorkspace
              ? 'z-[110] max-h-[76dvh] overflow-y-auto rounded-t-[22px] border-t border-[color:var(--line-strong)] bg-[color:var(--surface)] px-4 pb-[max(20px,var(--safe-bottom))] pt-3'
              : 'z-[110] w-[320px] overflow-y-auto p-4'
          }
          overlayClassName="z-[110]"
        >
          {viewport.isCompactWorkspace ? (
            <div className="mx-auto mb-2 h-1 w-9 rounded-full bg-slate-300 dark:bg-slate-700" />
          ) : null}
          <SheetHeader className="mb-3 p-0 text-left">
            <SheetTitle>{ctx.t.style}</SheetTitle>
          </SheetHeader>
          <div className="[&>aside]:static [&>aside]:grid [&>aside]:max-h-none [&>aside]:w-full [&>aside]:border-0 [&>aside]:bg-transparent [&>aside]:p-0 [&>aside]:shadow-none [&>aside]:backdrop-blur-none">
            <Inspector
              selectedShapes={ctx.selectedShapes}
              style={ctx.style}
              t={ctx.t}
              shapeCount={ctx.shapes.length}
              onStyleChange={ctx.onStyleChange}
              onCommand={(command) => commandRunnerRef.current?.(command)}
              onTextChange={ctx.onTextChange}
              onClear={ctx.clearBoard}
            />
          </div>
        </SheetContent>
      </Sheet>

      {!ctx.presenting ? (
        viewport.isCompactWorkspace ? (
          <AiJobProgressCapsule
            jobs={ctx.aiJobCapsuleItems}
            t={ctx.t}
            compactBottomClearancePx={compactBottomOffsetPx}
            hiddenOnCompact={hideCompactAiBar}
            cancelingJobIds={ctx.aiJobCancelingIds}
            onCancelJob={ctx.onCancelAiJob}
            onReviewDraft={ctx.onReviewAiJobDraft}
            onOpenResult={ctx.onOpenAiJobResult}
            onUndoDirectResult={ctx.onUndoAiDirectResult}
            onRetryJob={ctx.onRetryAiJob}
            onDismissJob={ctx.onDismissAiJob}
          />
        ) : (
          <div
            data-slot="canvas-stage-ai-anchor"
            style={{ right: activeRightInset > 16 ? `${activeRightInset}px` : '0px' }}
            className="pointer-events-none fixed inset-y-0 left-0 z-[60]"
          >
            <AiJobProgressCapsule
              containerAnchored
              jobs={ctx.aiJobCapsuleItems}
              t={ctx.t}
              splitPaneOpen={Boolean(ctx.splitArticleId || ctx.activeArticleDiff)}
              cancelingJobIds={ctx.aiJobCancelingIds}
              onCancelJob={ctx.onCancelAiJob}
              onReviewDraft={ctx.onReviewAiJobDraft}
              onOpenResult={ctx.onOpenAiJobResult}
              onUndoDirectResult={ctx.onUndoAiDirectResult}
              onRetryJob={ctx.onRetryAiJob}
              onDismissJob={ctx.onDismissAiJob}
            />
          </div>
        )
      ) : null}

      {/* Bottom-left status pill (>=1024px only; <1024px uses Zoom Capsule & avoids dock collision) */}
      {!ctx.presenting && !viewport.isCompactWorkspace ? (
        <div
          role="group"
          aria-label={ctx.t.boardStatus}
          className="fixed bottom-4 left-5 z-[50] flex items-center gap-3 rounded-lg glass-subtle px-4 py-2 text-sm font-semibold text-slate-500 dark:text-slate-400"
        >
          <span className="text-cyan-700">{ctx.t.tools[ctx.activeTool]}</span>
          <span>{Math.round(ctx.scale * 100)}%</span>
          <span>
            {ctx.shapes.length}
            {ctx.language === 'zh' ? ctx.t.objects : ` ${ctx.t.objects}`}
          </span>
          <button
            type="button"
            className="grid size-5 place-items-center rounded-full border border-slate-300 text-xs font-bold text-slate-500 hover:border-cyan-600 hover:text-cyan-700 dark:border-slate-600 dark:text-slate-400"
            title={ctx.t.shortcutsTitle}
            aria-label={ctx.t.shortcutsTitle}
            onClick={() => setShortcutsOpen(true)}
          >
            ?
          </button>
        </div>
      ) : null}
    </div>
  );
}

export default BoardWorkspacePage;
