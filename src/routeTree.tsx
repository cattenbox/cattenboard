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
import { CanvasBoard } from '@/features/board/components/CanvasBoard';
import { ShortcutsDialog } from '@/features/board/components/ShortcutsDialog';
import { ZOOM_STEP, zoomAroundPoint } from '@/features/board/viewportMath';
import type { BoardCommand } from '@/features/board/canvasShortcuts';
import { authRoutePageClassName } from '@/features/home/components/homeStyles';
import { useCallback, useEffect, useRef, useState } from 'react';
import { useNavigate } from '@tanstack/react-router';
import type { Language } from './types';
import type { Messages } from './i18n';

// Router context passed from main.tsx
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
  component: function SignInLayout() {
    const { t } = useAppContext();
    return (
      <main className={authRoutePageClassName}>
        <AuthPanel mode="sign-in" routed t={t} />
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

// --- Auth-gated routes ---

function requireAuth(context: RouterContext) {
  // Skip redirect while Clerk is still loading (isSignedIn === undefined)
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
    );
  },
});

const boardRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/boards/$boardId',
  beforeLoad: ({ context }) => requireAuth(context),
  component: function EditorPage() {
    const ctx = useAppContext();
    const navigate = useNavigate();
    const { boardId: routeBoardId } = boardRoute.useParams();
    const [toolLocked, setToolLocked] = useState(false);
    const [shortcutsOpen, setShortcutsOpen] = useState(false);
    // The canvas owns command execution (it measures what is drawn); the
    // style panel reaches it through this.
    const commandRunnerRef = useRef<((command: BoardCommand) => void) | null>(null);
    const registerCommandRunner = useCallback((run: ((command: BoardCommand) => void) | null) => {
      commandRunnerRef.current = run;
    }, []);

    // The zoom buttons keep the middle of the screen in place.
    const zoomBy = (factor: number) =>
      ctx.onViewportChange(
        zoomAroundPoint({ scale: ctx.scale, position: ctx.position }, ctx.scale * factor, {
          x: window.innerWidth / 2,
          y: window.innerHeight / 2,
        }),
      );

    // Driven by the URL only. App state can briefly run ahead of the route
    // (new board, import, AI generation set the board first and navigate
    // after), and that must not trigger a reload of the board being left.
    useEffect(() => {
      ctx.onOpenBoardById(routeBoardId);
    }, [ctx.onOpenBoardById, routeBoardId]);

    return (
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
          onImport={ctx.onImport}
          onAIGenerateBoard={ctx.onAIGenerateBoard}
          onOpenBilling={ctx.onOpenBilling}
          onOpenAssets={() => void navigate({ to: '/assets' })}
          onShare={ctx.onOpenShare}
          onOpenArticles={() => void navigate({ to: '/app', search: { section: 'articles' } })}
          canUndo={ctx.canUndo}
          canRedo={ctx.canRedo}
          saveStatus={
            ctx.authEnabled && ctx.apiEndpoint
              ? ctx.saveStatus
              : ctx.saveStatus || ctx.t.authSetupRequired
          }
          authControls={
            ctx.authEnabled ? (
              <ClerkSaveControls t={ctx.t} busy={ctx.boardSaving} onSave={ctx.onBoardSave} />
            ) : null
          }
          userControls={ctx.authEnabled ? <ClerkUserMenu /> : null}
        />
        <Toolbar
          activeTool={ctx.activeTool}
          t={ctx.t}
          onToolChange={ctx.onToolChange}
          toolLocked={toolLocked}
          onToolLockChange={setToolLocked}
          onImageInsert={ctx.onImageInsert}
          onArticleInsert={ctx.onArticleInsert}
        />
        <CanvasBoard
          activeTool={ctx.activeTool}
          shapes={ctx.shapes}
          selectedIds={ctx.selectedIds}
          style={ctx.style}
          t={ctx.t}
          onShapesChange={ctx.onShapesChange}
          onShapesPreview={ctx.onShapesPreview}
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
        />
        <ShortcutsDialog open={shortcutsOpen} t={ctx.t} onOpenChange={setShortcutsOpen} />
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
      </>
    );
  },
});

const articleRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/articles/$articleId',
  beforeLoad: ({ context }) => requireAuth(context),
  component: function ArticlePage() {
    const ctx = useAppContext();
    const navigate = useNavigate();
    const { articleId } = articleRoute.useParams();
    return (
      <ArticleLibrary
        authEnabled={ctx.authEnabled}
        apiEndpoint={ctx.apiEndpoint}
        language={ctx.language}
        onNotify={ctx.notify}
        t={ctx.t}
        articleId={articleId}
        onBack={() => void navigate({ to: '/app', search: { section: 'articles' } })}
        onOpenArticle={(id) => void navigate({ to: '/articles/$articleId', params: { articleId: id } })}
        onOpenBoard={(id) => void navigate({ to: '/boards/$boardId', params: { boardId: id } })}
        onLanguageChange={ctx.onLanguageChange}
        onUsageLimitExceeded={ctx.onUsageLimitExceeded}
      />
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
      <AssetLibrary
        authEnabled={ctx.authEnabled}
        apiEndpoint={ctx.apiEndpoint}
        language={ctx.language}
        t={ctx.t}
        onBack={() => void navigate({ to: '/app' })}
        onLanguageChange={ctx.onLanguageChange}
        onUsageLimitExceeded={ctx.onUsageLimitExceeded}
      />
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

// --- Route tree ---

const routeTree = rootRoute.addChildren([
  signInRoute.addChildren([signInCatchAllRoute]),
  signUpRoute.addChildren([signUpCatchAllRoute]),
  landingRoute,
  publicArticleRoute,
  publicBoardRoute,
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
  context: undefined!,  // provided at runtime via RouterProvider
  defaultNotFoundComponent: () => null,
});

// Register router types
declare module '@tanstack/react-router' {
  interface Register {
    router: typeof router;
  }
}

export { rootRoute };
