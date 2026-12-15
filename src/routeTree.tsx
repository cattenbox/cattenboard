import { Suspense, lazy, useEffect, useState } from 'react';
import {
  createRootRouteWithContext,
  createRoute,
  createRouter,
  Outlet,
  redirect,
  useMatches,
  useNavigate,
} from '@tanstack/react-router';
import { useAppContext } from './AppContext';
import { boardFromArticle } from './features/articles/articleLink';
import { Toaster } from '@/components/ui/sonner';
import { authRoutePageClassName } from '@/features/home/components/homeStyles';
import type { Language } from './types';
import type { Messages } from './i18n';

const Workspace = lazy(() => import('./App').then((mod) => ({ default: mod.App })));
const AiJobProgressCapsule = lazy(() =>
  import('@/components/ai-jobs/AiJobProgressCapsule').then((mod) => ({ default: mod.AiJobProgressCapsule })),
);
const AuthPanel = lazy(() =>
  import('./components/AuthPanel').then((mod) => ({ default: mod.AuthPanel })),
);
const LandingPage = lazy(() =>
  import('./components/LandingPage').then((mod) => ({ default: mod.LandingPage })),
);
const BoardHome = lazy(() =>
  import('@/features/home/components/BoardHome').then((mod) => ({ default: mod.BoardHome })),
);
const BoardWorkspacePage = lazy(() =>
  import('@/features/board/components/BoardWorkspacePage').then((mod) => ({
    default: mod.BoardWorkspacePage,
  })),
);
const PublicBoardView = lazy(() =>
  import('@/features/board/components/PublicBoardView').then((mod) => ({
    default: mod.PublicBoardView,
  })),
);
const PublicArticleView = lazy(() =>
  import('@/features/articles/components/PublicArticleView').then((mod) => ({
    default: mod.PublicArticleView,
  })),
);
const ArticleLibrary = lazy(() =>
  import('@/features/articles/components/ArticleLibrary').then((mod) => ({
    default: mod.ArticleLibrary,
  })),
);
const AgentLibrary = lazy(() =>
  import('@/features/agents/components/AgentLibrary').then((mod) => ({
    default: mod.AgentLibrary,
  })),
);
const AssetLibrary = lazy(() =>
  import('@/features/assets/components/AssetLibrary').then((mod) => ({
    default: mod.AssetLibrary,
  })),
);
const ShareLinkRedirectPage = lazy(() =>
  import('@/features/collaboration/ShareLinkRedirectPage').then((mod) => ({
    default: mod.ShareLinkRedirectPage,
  })),
);

function RouteSkeleton() {
  return (
    <div
      role="status"
      aria-live="polite"
      className="flex h-[var(--viewport-h,100dvh)] w-full flex-col bg-[color:var(--surface-subtle)]"
    >
      <div className="flex h-14 shrink-0 items-center justify-between border-b border-[color:var(--line)] bg-[color:var(--glass-bg)] px-4">
        <div className="h-6 w-36 animate-pulse rounded-lg bg-slate-200/80 dark:bg-slate-800/80" />
        <div className="h-8 w-28 animate-pulse rounded-full bg-slate-200/80 dark:bg-slate-800/80" />
      </div>
      <div className="grid flex-1 place-items-center p-6">
        <div className="h-8 w-8 animate-spin rounded-full border-2 border-[color:var(--line-strong)] border-t-[color:var(--theme)] motion-reduce:animate-none" />
      </div>
    </div>
  );
}

export type RouterContext = {
  authEnabled: boolean;
  apiEndpoint: string;
  language: Language;
  t: Messages;
  isSignedIn: boolean | undefined;
  onLanguageChange: (language: Language) => void;
};

const rootRoute = createRootRouteWithContext<RouterContext>()({
  component: AppShell,
});

function AppShell() {
  const inWorkspace = useMatches({
    select: (matches) => matches.some((match) => match.staticData.workspace),
  });
  const [commandPaletteOpen, setCommandPaletteOpen] = useState(false);
  const [workspaceStarted, setWorkspaceStarted] = useState(inWorkspace);

  // Keep pending saves and AI subscriptions alive across client-side navigation.
  useEffect(() => {
    if (inWorkspace || commandPaletteOpen) setWorkspaceStarted(true);
  }, [inWorkspace, commandPaletteOpen]);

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

  return (
    <>
      {!inWorkspace && (
        <div className="relative h-full w-full overflow-hidden bg-transparent">
          <Outlet />
        </div>
      )}
      {(inWorkspace || workspaceStarted || commandPaletteOpen) && (
        <Suspense fallback={inWorkspace ? <RouteSkeleton /> : null}>
          <Workspace
            commandPaletteOpen={commandPaletteOpen}
            setCommandPaletteOpen={setCommandPaletteOpen}
          >
            {inWorkspace && <Outlet />}
          </Workspace>
        </Suspense>
      )}
      <Toaster richColors position="bottom-right" />
    </>
  );
}

// --- Public routes ---

const signInRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/sign-in',
  validateSearch: (search: Record<string, unknown>): { redirect?: string } => ({
    redirect: typeof search.redirect === 'string' ? search.redirect : undefined,
  }),
  component: function SignInLayout() {
    const { t } = rootRoute.useRouteContext();
    const { redirect: redirectUrl } = signInRoute.useSearch();
    return (
      <main className={authRoutePageClassName}>
        <Suspense fallback={<RouteSkeleton />}>
          <AuthPanel mode="sign-in" routed redirectUrl={redirectUrl} t={t} />
        </Suspense>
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
    const { t } = rootRoute.useRouteContext();
    return (
      <main className={authRoutePageClassName}>
        <Suspense fallback={<RouteSkeleton />}>
          <AuthPanel mode="sign-up" routed t={t} />
        </Suspense>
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
    const ctx = rootRoute.useRouteContext();
    return (
      <Suspense fallback={<RouteSkeleton />}>
        <LandingPage
          authEnabled={ctx.authEnabled}
          isSignedIn={undefined}
          language={ctx.language}
          t={ctx.t}
          onLanguageChange={ctx.onLanguageChange}
        />
      </Suspense>
    );
  },
});

const publicArticleRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/public/articles/$shareId',
  component: function PublicArticlePage() {
    const { apiEndpoint, t } = rootRoute.useRouteContext();
    const { shareId } = publicArticleRoute.useParams();
    return (
      <Suspense fallback={<RouteSkeleton />}>
        <PublicArticleView apiEndpoint={apiEndpoint} shareId={shareId} t={t} />
      </Suspense>
    );
  },
});

const publicBoardRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/public/boards/$shareId',
  component: function PublicBoardPage() {
    const { apiEndpoint, t } = rootRoute.useRouteContext();
    const { shareId } = publicBoardRoute.useParams();
    return (
      <Suspense fallback={<RouteSkeleton />}>
        <PublicBoardView apiEndpoint={apiEndpoint} shareId={shareId} t={t} />
      </Suspense>
    );
  },
});

const shareLinkRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/share/$token',
  component: function ShareLinkPage() {
    const { apiEndpoint, authEnabled, t } = rootRoute.useRouteContext();
    const { token } = shareLinkRoute.useParams();
    return (
      <Suspense fallback={<RouteSkeleton />}>
        <ShareLinkRedirectPage
          token={token}
          apiEndpoint={apiEndpoint}
          authEnabled={authEnabled}
          t={t}
        />
      </Suspense>
    );
  },
});

// --- Auth-gated routes ---

function requireAuth(context: RouterContext) {
  if (context.authEnabled && context.isSignedIn === false) {
    throw redirect({ to: '/sign-in' });
  }
}

function WorkspaceJobProgress() {
  const ctx = useAppContext();
  if (ctx.aiJobCapsuleItems.length === 0) return null;
  return (
    <Suspense fallback={null}>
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
    </Suspense>
  );
}

const appRoute = createRoute({
  staticData: { workspace: true },
  getParentRoute: () => rootRoute,
  path: '/app',
  beforeLoad: ({ context }) => requireAuth(context),
  validateSearch: (search: Record<string, unknown>): { section?: string; resource?: string } => ({
    resource: typeof search.resource === 'string' ? search.resource : undefined,
    section: typeof search.section === 'string' ? search.section : undefined,
  }),
  component: function HomePage() {
    const ctx = useAppContext();
    const navigate = useNavigate();
    return (
      <>
        <Suspense fallback={<RouteSkeleton />}>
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
        </Suspense>
        <WorkspaceJobProgress />
      </>
    );
  },
});

const boardRoute = createRoute({
  staticData: { workspace: true },
  getParentRoute: () => rootRoute,
  path: '/boards/$boardId',
  validateSearch: (
    search: Record<string, unknown>,
  ): { frame?: string; reference?: string; owner?: string; share?: string; draft?: string } => ({
    frame: typeof search.frame === 'string' ? search.frame : undefined,
    owner: typeof search.owner === 'string' ? search.owner : undefined,
    reference: typeof search.reference === 'string' ? search.reference : undefined,
    share: typeof search.share === 'string' ? search.share : undefined,
    draft: typeof search.draft === 'string' ? search.draft : undefined,
  }),
  beforeLoad: ({ context, search }) => {
    if (search.share) return;
    requireAuth(context);
  },
  component: function EditorPage() {
    const { boardId: routeBoardId } = boardRoute.useParams();
    const {
      frame: targetFrameId,
      owner: targetOwner,
      share: targetShare,
      draft: targetDraftId,
    } = boardRoute.useSearch();

    return (
      <Suspense fallback={<RouteSkeleton />}>
        <BoardWorkspacePage
          key={routeBoardId}
          routeBoardId={routeBoardId}
          targetFrameId={targetFrameId}
          targetOwner={targetOwner}
          targetShare={targetShare}
          targetDraftId={targetDraftId}
        />
      </Suspense>
    );
  },
});

const articleRoute = createRoute({
  staticData: { workspace: true },
  getParentRoute: () => rootRoute,
  path: '/articles/$articleId',
  validateSearch: (
    search: Record<string, unknown>,
  ): { boardId?: string; reference?: string; owner?: string; share?: string } => ({
    boardId: typeof search.boardId === 'string' ? search.boardId : undefined,
    owner: typeof search.owner === 'string' ? search.owner : undefined,
    reference: typeof search.reference === 'string' ? search.reference : undefined,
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
        <Suspense fallback={<RouteSkeleton />}>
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
            onOpenArticle={(id) =>
              void navigate({ to: '/articles/$articleId', params: { articleId: id } })
            }
            onOpenBoard={(id) => void navigate(boardFromArticle(id, { boardId, owner, share }))}
            onLanguageChange={ctx.onLanguageChange}
            onUsageLimitExceeded={ctx.onUsageLimitExceeded}
          />
        </Suspense>
        <WorkspaceJobProgress />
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
  staticData: { workspace: true },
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
      <Suspense fallback={<RouteSkeleton />}>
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
      </Suspense>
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
  staticData: { workspace: true },
  getParentRoute: () => rootRoute,
  path: '/assets',
  beforeLoad: ({ context }) => requireAuth(context),
  component: function AssetsPage() {
    const ctx = useAppContext();
    const navigate = useNavigate();
    return (
      <>
        <Suspense fallback={<RouteSkeleton />}>
          <AssetLibrary
            authEnabled={ctx.authEnabled}
            apiEndpoint={ctx.apiEndpoint}
            language={ctx.language}
            t={ctx.t}
            onBack={() => void navigate({ to: '/app' })}
            onLanguageChange={ctx.onLanguageChange}
            onUsageLimitExceeded={ctx.onUsageLimitExceeded}
          />
        </Suspense>
        <WorkspaceJobProgress />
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
  interface StaticDataRouteOption {
    workspace?: boolean;
  }

  interface Register {
    router: typeof router;
  }
}

export { rootRoute };
