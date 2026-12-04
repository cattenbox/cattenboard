import { createRootRouteWithContext, createRoute, createRouter, Outlet, redirect } from '@tanstack/react-router';
import { useAppContext } from './AppContext';
import { App } from './App';
import { AuthPanel } from './components/AuthPanel';
import { LandingPage } from './components/LandingPage';
import { AssetLibrary } from '@/features/assets/components/AssetLibrary';
import { PublicBoardView } from '@/features/board/components/PublicBoardView';
import { PublicArticleView } from '@/features/articles/components/PublicArticleView';
import { ArticleLibrary } from '@/features/articles/components/ArticleLibrary';
import { AgentLibrary } from '@/features/agents/components/AgentLibrary';
import { BoardHome } from '@/features/home/components/BoardHome';
import {
  ClerkSaveControls,
  ClerkUserMenu,
} from './components/ClerkSaveControls';
import { Inspector } from './components/Inspector';
import { Toolbar } from './components/Toolbar';
import { Topbar } from './components/Topbar';
import { Sheet, SheetContent, SheetHeader, SheetTitle } from '@/components/ui/sheet';
import { CanvasBoard } from '@/features/board/components/CanvasBoard';
import { SelectionFloatingBar } from '@/features/board/components/SelectionFloatingBar';
import { PresentationOverlay } from '@/features/board/components/PresentationOverlay';
import { BoardArticleSplitPane } from '@/features/board/components/BoardArticleSplitPane';
import { CommentPinsLayer } from '@/features/board/components/CommentPinsLayer';
import { ShortcutsDialog } from '@/features/board/components/ShortcutsDialog';
import { AiJobProgressCapsule } from '@/components/ai-jobs/AiJobProgressCapsule';
import {
  CanvasDiffOverlay,
  CollaboratorsAvatarStack,
  ConnectionStatusPill,
  DraftReviewDrawer,
  ReadonlySeatBanner,
  RemoteCursorsOverlay,
  ViewportFollowBanner,
} from '@/components/collaboration';
import { ShareLinkRedirectPage } from '@/features/collaboration/ShareLinkRedirectPage';
import { getFitViewport } from '@/features/board/canvasGeometry';
import { getOrderedFrames } from '@/features/board/frames';
import { ZOOM_STEP, zoomAroundPoint } from '@/features/board/viewportMath';
import type { BoardCommand } from '@/features/board/canvasShortcuts';
import { authRoutePageClassName } from '@/features/home/components/homeStyles';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate } from '@tanstack/react-router';
import type { BoardShape, Language } from './types';
import type { Messages } from './i18n';

export type RouterContext = {
  authEnabled: boolean;
  apiEndpoint: string;
  language: Language;
  t: Messages;
  isSignedIn: boolean | undefined;
  onLanguageChange: (language: Language) => void;
};

const rootRoute = createRootRouteWithContext<RouterContext>()({
  component: App,
});

// --- Public routes ---

const signInRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/sign-in',
  validateSearch: (search: Record<string, unknown>): { redirect?: string } => ({
    redirect: typeof search.redirect === 'string' ? search.redirect : undefined,
  }),
  component: function SignInLayout() {
    const { t } = useAppContext();
    const { redirect: redirectUrl } = signInRoute.useSearch();
    return (
      <main className={authRoutePageClassName}>
        <AuthPanel mode="sign-in" routed redirectUrl={redirectUrl} t={t} />
        <Outlet />
      </main>
    );
  },
});

const signInCatchAllRoute = createRoute({
  getParentRoute: () => signInRoute,
  path: '$',
  component: () => null,
});

const signUpRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/sign-up',
  component: function SignUpLayout() {
    const { t } = useAppContext();
    return (
      <main className={authRoutePageClassName}>
        <AuthPanel mode="sign-up" routed t={t} />
        <Outlet />
      </main>
    );
  },
});

const signUpCatchAllRoute = createRoute({
  getParentRoute: () => signUpRoute,
  path: '$',
  component: () => null,
});

const landingRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/',
  component: function LandingPageRoute() {
    const ctx = useAppContext();
    return (
      <LandingPage
        authEnabled={ctx.authEnabled}
        isSignedIn={undefined}
        language={ctx.language}
        t={ctx.t}
        onLanguageChange={ctx.onLanguageChange}
      />
    );
  },
});

const publicArticleRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/public/articles/$shareId',
  component: function PublicArticlePage() {
    const { apiEndpoint, t } = useAppContext();
    const { shareId } = publicArticleRoute.useParams();
    return <PublicArticleView apiEndpoint={apiEndpoint} shareId={shareId} t={t} />;
  },
});

const publicBoardRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/public/boards/$shareId',
  component: function PublicBoardPage() {
    const { apiEndpoint, t } = useAppContext();
    const { shareId } = publicBoardRoute.useParams();
    return <PublicBoardView apiEndpoint={apiEndpoint} shareId={shareId} t={t} />;
  },
});

const shareLinkRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/share/$token',
  component: function ShareLinkPage() {
    const { apiEndpoint, authEnabled, t } = useAppContext();
    const { token } = shareLinkRoute.useParams();
    return (
      <ShareLinkRedirectPage
        token={token}
        apiEndpoint={apiEndpoint}
        authEnabled={authEnabled}
        t={t}
      />
    );
  },
});

// --- Auth-gated routes ---

function requireAuth(context: RouterContext) {
  if (context.authEnabled && context.isSignedIn === false) {
    throw redirect({ to: '/sign-in' });
  }
}

const appRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/app',
  beforeLoad: ({ context }) => requireAuth(context),
  validateSearch: (search: Record<string, unknown>): { section?: string } => ({
    section: typeof search.section === 'string' ? search.section : undefined,
  }),
  component: function HomePage() {
    const ctx = useAppContext();
    const navigate = useNavigate();
    return (
      <>
      <BoardHome
        authEnabled={ctx.authEnabled}
        apiEndpoint={ctx.apiEndpoint}
        language={ctx.language}
        t={ctx.t}
        onLanguageChange={ctx.onLanguageChange}
        onNewBoard={(scope) => {
          const id = ctx.onNewBoard(scope);
          void navigate({ to: '/boards/$boardId', params: { boardId: id } });
          return id;
        }}
        onOpenBoard={(boardId, snapshot, revision) => {
          ctx.onOpenBoard(boardId, snapshot, revision);
          void navigate({ to: '/boards/$boardId', params: { boardId } });
        }}
        onOpenSharedBoard={(boardId, boardOwnerId) =>
          void navigate({
            to: '/boards/$boardId',
            params: { boardId },
            search: { owner: boardOwnerId },
          })
        }
        onImport={ctx.onImport}
        onOpenAssets={() => void navigate({ to: '/assets' })}
        onOpenBilling={ctx.onOpenBilling}
        onOpenAgent={(agentId, scope) =>
          void navigate({
            to: '/agents/$agentId',
            params: { agentId },
            search: { workspaceId: scope.workspaceId, projectId: scope.projectId },
          })
        }
        onOpenArticle={(articleId) =>
          void navigate({ to: '/articles/$articleId', params: { articleId } })
        }
        onUsageLimitExceeded={ctx.onUsageLimitExceeded}
      />
      <AiJobProgressCapsule
        jobs={ctx.aiJobCapsuleItems}
        t={ctx.t}
        cancelingJobIds={ctx.aiJobCancelingIds}
        onCancelJob={ctx.onCancelAiJob}
        onReviewDraft={ctx.onReviewAiJobDraft}
        onOpenResult={ctx.onOpenAiJobResult}
        onUndoDirectResult={ctx.onUndoAiDirectResult}
        onRetryJob={ctx.onRetryAiJob}
        onDismissJob={ctx.onDismissAiJob}
      />
      </>
    );
  },
});

const boardRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/boards/$boardId',
  validateSearch: (
    search: Record<string, unknown>,
  ): { frame?: string; owner?: string; share?: string; draft?: string } => ({
    frame: typeof search.frame === 'string' ? search.frame : undefined,
    owner: typeof search.owner === 'string' ? search.owner : undefined,
    share: typeof search.share === 'string' ? search.share : undefined,
    draft: typeof search.draft === 'string' ? search.draft : undefined,
  }),
  beforeLoad: ({ context, search }) => {
    if (search.share) return;
    requireAuth(context);
  },
  component: function EditorPage() {
    const ctx = useAppContext();
    const navigate = useNavigate();
    const { boardId: routeBoardId } = boardRoute.useParams();
    const {
      frame: targetFrameId,
      owner: targetOwner,
      share: targetShare,
      draft: targetDraftId,
    } = boardRoute.useSearch();
    const [toolLocked, setToolLocked] = useState(false);
    const [shortcutsOpen, setShortcutsOpen] = useState(false);
    const [activeGesture, setActiveGesture] = useState(false);
    const [mobileInspectorOpen, setMobileInspectorOpen] = useState(false);
    const autoOpenedDraftRef = useRef<string | null>(null);

    const commandRunnerRef = useRef<((command: BoardCommand) => void) | null>(null);
    const registerCommandRunner = useCallback((run: ((command: BoardCommand) => void) | null) => {
      commandRunnerRef.current = run;
    }, []);

    const zoomBy = (factor: number) =>
      ctx.onViewportChange(
        zoomAroundPoint({ scale: ctx.scale, position: ctx.position }, ctx.scale * factor, {
          x: window.innerWidth / 2,
          y: window.innerHeight / 2,
        }),
      );

    useEffect(() => {
      ctx.onOpenBoardById(routeBoardId, {
        boardOwnerId: targetOwner,
        shareToken: targetShare,
      });
    }, [ctx.onOpenBoardById, routeBoardId, targetOwner, targetShare]);

    useEffect(() => {
      return () => {
        ctx.onLeaveBoardRoute();
      };
    }, [ctx.onLeaveBoardRoute]);

    useEffect(() => {
      if (!targetDraftId) {
        autoOpenedDraftRef.current = null;
        return;
      }
      // Wait until the route's board & collaboration scope have finished loading before
      // opening the deep-linked draft, avoiding a race against the initial default boardId.
      if (ctx.snapshot.boardId !== routeBoardId) return;
      if (targetOwner && ctx.activeBoardOwnerId !== targetOwner) return;
      if (targetShare && ctx.activeShareToken !== targetShare) return;
      const key = `${routeBoardId}:${targetDraftId}`;
      if (autoOpenedDraftRef.current === key) return;
      autoOpenedDraftRef.current = key;
      ctx.onOpenDraftReview(targetDraftId);
    }, [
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
      if (!targetFrameId) return;
      const frame = ctx.shapes.find((s) => s.id === targetFrameId && s.type === 'frame');
      if (!frame) return;
      const fit = getFitViewport([frame], { width: window.innerWidth, height: window.innerHeight - 96 });
      if (fit) ctx.onViewportChange(fit);
    }, [targetFrameId, ctx.shapes.length]);

    const orderedFrames = useMemo(() => getOrderedFrames(ctx.shapes), [ctx.shapes]);
    const referencedArticles = useMemo(() => {
      const seen = new Set<string>();
      return ctx.shapes.flatMap((shape) => {
        if (shape.type !== 'article' || seen.has(shape.articleId)) return [];
        seen.add(shape.articleId);
        return [{ articleId: shape.articleId, title: shape.title }];
      });
    }, [ctx.shapes]);

    return (
      <>
        {!ctx.presenting ? (
          <>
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
              onOpenCommandPalette={ctx.onOpenCommandPalette}
              onOpenTemplates={ctx.onOpenTemplates}
              onOpenVersionHistory={ctx.onOpenVersionHistory}
              onToggleComments={ctx.onToggleComments}
              commentsActive={ctx.commentsVisible}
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
              collabControls={
                ctx.remoteSyncActive ? (
                  <>
                    <ConnectionStatusPill
                      status={ctx.collabStatus}
                      showSyncedFlash={ctx.collabShowSyncedFlash}
                      t={ctx.t}
                    />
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
            {!ctx.draftReviewOpen ? (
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
                onTogglePlacingComment={() => {
                  if (!ctx.placingComment && !ctx.commentsVisible) {
                    ctx.onToggleComments();
                  }
                  ctx.onPlacingCommentChange(!ctx.placingComment);
                }}
              />
            ) : null}
          </>
        ) : null}

        <CanvasBoard
          readOnly={ctx.presenting || ctx.collabReadOnly || ctx.draftReviewOpen}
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
          onArticleOpen={ctx.onArticleOpen}
          onToolChange={ctx.onToolChange}
          onUndo={ctx.onUndo}
          onRedo={ctx.onRedo}
          onRegisterPngExporter={ctx.onRegisterPngExporter}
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

        {ctx.remoteSyncActive && !ctx.presenting ? (
          <>
            <RemoteCursorsOverlay
              presences={ctx.collabRemotePresences}
              shapes={ctx.renderedShapes}
              viewport={{ x: ctx.position.x, y: ctx.position.y, scale: ctx.scale }}
              currentUserId={ctx.collabUserId}
            />
            <ViewportFollowBanner
              followedCollaborator={ctx.followedCollaborator}
              onStopFollowing={ctx.onStopFollowingCollaborator}
              t={ctx.t}
            />
            {ctx.collabEffectiveMode !== 'edit' ? (
              <div
                className={`pointer-events-none fixed left-1/2 z-[58] -translate-x-1/2 ${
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

        {ctx.draftReviewOpen && ctx.activeDiffResult && !ctx.presenting ? (
          <>
            <CanvasDiffOverlay
              items={ctx.activeDiffResult.items}
              selectedIds={ctx.selectedDiffShapeIds}
              conflictResolutions={ctx.diffConflictResolutions}
              focusedShapeId={ctx.focusedDiffShapeId}
              viewport={{ x: ctx.position.x, y: ctx.position.y, scale: ctx.scale }}
              t={ctx.t}
              onSelectItem={(shapeId) => {
                const match = ctx.activeDiffResult?.items.find((item) => item.shapeId === shapeId);
                if (match) ctx.onFocusDiffShape(match);
              }}
            />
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
          </>
        ) : null}

        {ctx.presenting ? (
          <PresentationOverlay
            frames={orderedFrames}
            activeIndex={ctx.presentationIndex}
            currentScale={ctx.scale}
            currentPosition={ctx.position}
            t={ctx.t}
            onIndexChange={ctx.onPresentationIndexChange}
            onViewportChange={ctx.onViewportChange}
            onExit={ctx.onExitPresentation}
          />
        ) : !ctx.collabReadOnly && !ctx.draftReviewOpen ? (
          <SelectionFloatingBar
            selectedShapes={ctx.selectedShapes}
            defaultStyle={ctx.style}
            scale={ctx.scale}
            position={ctx.position}
            t={ctx.t}
            rightInset={ctx.splitArticleId ? ctx.splitPaneWidth + 24 : 290}
            hidden={activeGesture || ctx.placingComment}
            onStyleChange={ctx.onStyleChange}
            onCommand={(command) => commandRunnerRef.current?.(command)}
            onAiCluster={ctx.onAiClusterSelection}
            onAiSynthesizeArticle={ctx.onAiSynthesizeArticleFromSelection}
            onSendSelectionToArticle={ctx.onSendSelectionToArticle}
            onExtractPdfSticky={(pdf: Extract<BoardShape, { type: 'pdfPage' }>) => ctx.onExtractPdfSticky(pdf)}
            onConvertBookmarkToArticle={ctx.onConvertBookmarkToArticle}
            onOpenMoreStyles={() => setMobileInspectorOpen(true)}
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
        />

        <ShortcutsDialog open={shortcutsOpen} t={ctx.t} onOpenChange={setShortcutsOpen} />

        {!ctx.presenting && !ctx.splitArticleId && !ctx.activeArticleDiff && !ctx.collabReadOnly && !ctx.draftReviewOpen ? (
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
        ) : null}

        {!ctx.presenting && (ctx.splitArticleId || ctx.activeArticleDiff) ? (
          <BoardArticleSplitPane
            articleId={ctx.splitArticleId ?? ctx.activeArticleDiff?.articleId ?? ''}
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
            onClose={ctx.onCloseSplitArticle}
            onNotify={ctx.notify}
            onOpenBoard={(bId) => void navigate({ to: '/boards/$boardId', params: { boardId: bId } })}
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
        ) : null}

        <Sheet open={mobileInspectorOpen} onOpenChange={setMobileInspectorOpen}>
          <SheetContent side="right" className="w-[320px] overflow-y-auto p-4">
            <SheetHeader className="mb-3">
              <SheetTitle>{ctx.t.style}</SheetTitle>
            </SheetHeader>
            <div className="[&>aside]:static [&>aside]:block [&>aside]:max-h-none [&>aside]:w-full [&>aside]:p-0 [&>aside]:shadow-none">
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
          <AiJobProgressCapsule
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
        ) : null}

        {!ctx.presenting ? (
          <div role="group" aria-label={ctx.t.boardStatus} className="fixed bottom-4 left-5 z-40 flex items-center gap-3 rounded-lg glass-subtle px-4 py-2 text-sm font-semibold text-slate-500 dark:text-slate-400">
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
      </>
    );
  },
});

const articleRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/articles/$articleId',
  validateSearch: (
    search: Record<string, unknown>,
  ): { boardId?: string; owner?: string; share?: string } => ({
    boardId: typeof search.boardId === 'string' ? search.boardId : undefined,
    owner: typeof search.owner === 'string' ? search.owner : undefined,
    share: typeof search.share === 'string' ? search.share : undefined,
  }),
  beforeLoad: ({ context, search }) => {
    if (search.share) return;
    requireAuth(context);
  },
  component: function ArticlePage() {
    const ctx = useAppContext();
    const navigate = useNavigate();
    const { articleId } = articleRoute.useParams();
    const { boardId, owner, share } = articleRoute.useSearch();
    return (
      <>
      <ArticleLibrary
        authEnabled={ctx.authEnabled}
        apiEndpoint={ctx.apiEndpoint}
        language={ctx.language}
        onNotify={ctx.notify}
        t={ctx.t}
        articleId={articleId}
        boardId={boardId}
        boardOwnerId={owner}
        shareToken={share}
        onBack={() => void navigate({ to: '/app', search: { section: 'articles' } })}
        onOpenArticle={(id) => void navigate({ to: '/articles/$articleId', params: { articleId: id } })}
        onOpenBoard={(id) => void navigate({ to: '/boards/$boardId', params: { boardId: id } })}
        onLanguageChange={ctx.onLanguageChange}
        onUsageLimitExceeded={ctx.onUsageLimitExceeded}
      />
      <AiJobProgressCapsule
        jobs={ctx.aiJobCapsuleItems}
        t={ctx.t}
        cancelingJobIds={ctx.aiJobCancelingIds}
        onCancelJob={ctx.onCancelAiJob}
        onReviewDraft={ctx.onReviewAiJobDraft}
        onOpenResult={ctx.onOpenAiJobResult}
        onUndoDirectResult={ctx.onUndoAiDirectResult}
        onRetryJob={ctx.onRetryAiJob}
        onDismissJob={ctx.onDismissAiJob}
      />
      </>
    );
  },
});

const articlesRedirectRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/articles',
  beforeLoad: () => {
    throw redirect({ to: '/app', search: { section: 'articles' } });
  },
});

const agentRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/agents/$agentId',
  beforeLoad: ({ context }) => requireAuth(context),
  validateSearch: (search: Record<string, unknown>) => ({
    workspaceId: typeof search.workspaceId === 'string' ? search.workspaceId : undefined,
    projectId: typeof search.projectId === 'string' ? search.projectId : undefined,
  }),
  component: function AgentPage() {
    const ctx = useAppContext();
    const navigate = useNavigate();
    const { agentId } = agentRoute.useParams();
    const { workspaceId, projectId } = agentRoute.useSearch();
    return (
      <AgentLibrary
        authEnabled={ctx.authEnabled}
        apiEndpoint={ctx.apiEndpoint}
        language={ctx.language}
        onNotify={ctx.notify}
        t={ctx.t}
        agentId={agentId}
        initialWorkspaceId={workspaceId || 'default'}
        initialProjectId={projectId || 'default'}
        onBack={() => void navigate({ to: '/app', search: { section: 'agents' } })}
        onLanguageChange={ctx.onLanguageChange}
        onUsageLimitExceeded={ctx.onUsageLimitExceeded}
      />
    );
  },
});

const agentsRedirectRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/agents',
  beforeLoad: () => {
    throw redirect({ to: '/app', search: { section: 'agents' } });
  },
});

const assetsRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/assets',
  beforeLoad: ({ context }) => requireAuth(context),
  component: function AssetsPage() {
    const ctx = useAppContext();
    const navigate = useNavigate();
    return (
      <>
      <AssetLibrary
        authEnabled={ctx.authEnabled}
        apiEndpoint={ctx.apiEndpoint}
        language={ctx.language}
        t={ctx.t}
        onBack={() => void navigate({ to: '/app' })}
        onLanguageChange={ctx.onLanguageChange}
        onUsageLimitExceeded={ctx.onUsageLimitExceeded}
      />
      <AiJobProgressCapsule
        jobs={ctx.aiJobCapsuleItems}
        t={ctx.t}
        cancelingJobIds={ctx.aiJobCancelingIds}
        onCancelJob={ctx.onCancelAiJob}
        onReviewDraft={ctx.onReviewAiJobDraft}
        onOpenResult={ctx.onOpenAiJobResult}
        onUndoDirectResult={ctx.onUndoAiDirectResult}
        onRetryJob={ctx.onRetryAiJob}
        onDismissJob={ctx.onDismissAiJob}
      />
      </>
    );
  },
});

const catchAllRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '*',
  beforeLoad: () => {
    throw redirect({ to: '/' });
  },
});

const routeTree = rootRoute.addChildren([
  signInRoute.addChildren([signInCatchAllRoute]),
  signUpRoute.addChildren([signUpCatchAllRoute]),
  landingRoute,
  publicArticleRoute,
  publicBoardRoute,
  shareLinkRoute,
  appRoute,
  boardRoute,
  articleRoute,
  articlesRedirectRoute,
  agentRoute,
  agentsRedirectRoute,
  assetsRoute,
  catchAllRoute,
]);

export const router = createRouter({
  routeTree,
  context: undefined!,
  defaultNotFoundComponent: () => null,
});

declare module '@tanstack/react-router' {
  interface Register {
    router: typeof router;
  }
}

export { rootRoute };
