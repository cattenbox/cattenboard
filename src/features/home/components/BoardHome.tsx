import { ClerkLoaded, ClerkLoading, SignedIn, SignedOut, UserButton, useUser } from '@clerk/clerk-react';
import { readDevE2EAuthBridge, useAppAuth } from '@/lib/appAuth';
import {
  Bot,
  Clock3,
  Network,
  Plus,
  Presentation,
  CreditCard,
  FileText,
  Images,
  PanelsTopLeft,
  Sparkles,
} from 'lucide-react';
import { lazy, Suspense, useState } from 'react';
import { useNavigate, useSearch } from '@tanstack/react-router';
import {
  Sidebar,
  SidebarContent,
  SidebarFooter,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
} from '@/components/ui/sidebar';
import { ArticleList } from '@/features/articles/components/ArticleList';
import { AuthPanel } from '@/components/AuthPanel';
import { LanguageToggle } from '@/components/LanguageToggle';
import { ThemeToggle } from '@/components/ThemeToggle';
import type { BoardHomeProps, HomeSection, HomeViewMode, Scope } from '../types';
import { parseHomeSection } from '../homeRoutes';
import { useResources } from '@/features/resources/storage';
import { ResourceLibrary } from './ResourceLibrary';
import { AgentList } from './AgentList';
import { HomeGenerationBox } from './HomeGenerationBox';
import { HomeLoadingShell } from './HomeSkeletons';
import { HomeSearch } from './HomeSearch';
import {
  authActionsClassName,
  authPanelShellClassName,
  authConfigPanelClassName,
  brandClassName,
  brandMarkClassName,
  contentClassName,
  eyebrowClassName,
  gridPageClassName,
  headerActionsClassName,
  homeHeaderClassName,
  homeSearchSlotClassName,
  mainClassName,
  getRailButtonClassName,
  getRailNavClassName,
  railBrandClassName,
  railSpacerClassName,
  sidebarClassName,
  sidebarContentClassName,
  sidebarFooterClassName,
  sidebarFooterMenuClassName,
  statusTextClassName,
} from './homeStyles';
import { ResizableSidebarProvider } from './ResizableSidebar';
import { SavedBoardList } from './SavedBoardList';
import { ViewModeToggle } from './ViewModeToggle';
import { OrganizationWorkspaceGate, WorkspaceSwitcher } from './WorkspaceControls';

const ResourcePanel = lazy(() => import('@/features/resources/ResourcePanel'));

export type { HomeViewMode } from '../types';

function ClerkGreeting({ language, t }: { language: BoardHomeProps['language']; t: BoardHomeProps['t'] }) {
  const { user } = useUser();
  const username = user?.username?.trim();
  const greeting = username ? `${t.homeGreeting}${language === 'zh' ? '，' : ', '}${username}` : t.homeGreeting;
  return <div className={`${eyebrowClassName} mb-2`}>{greeting}</div>;
}

export function BoardHome({
  authEnabled,
  apiEndpoint,
  language,
  t,
  onLanguageChange,
  onNewBoard,
  onImport,
  onOpenAssets,
  onOpenAgent,
  onOpenArticle,
  onOpenBoard,
  onOpenSharedBoard,
  onOpenBilling,
  onUsageLimitExceeded,
}: BoardHomeProps) {
  const devBridge = readDevE2EAuthBridge();
  const appAuth = useAppAuth();
  const navigate = useNavigate();
  const search = useSearch({ from: '/app' });
  const { catalog, scope: libraryScope } = useResources(!authEnabled || !!appAuth.isSignedIn);
  const sectionParam = search.section ?? null;
  const [boardViewMode, setBoardViewMode] = useState<HomeViewMode>('cards');
  const [articleViewMode, setArticleViewMode] = useState<HomeViewMode>('cards');
  const [agentViewMode, setAgentViewMode] = useState<HomeViewMode>('cards');
  const activeSection = parseHomeSection(sectionParam);
  const [scope, setScope] = useState<Scope>({
    workspaceId: 'default',
    projectId: 'default',
  });
  const devGreeting = appAuth.displayName?.trim()
    ? `${t.homeGreeting}${language === 'zh' ? '，' : ', '}${appAuth.displayName.trim()}`
    : t.homeGreeting;
  function selectSection(section: HomeSection) {
    void navigate({ to: '/app', search: section === 'recent' ? {} : { section }, replace: true });
  }
  function openResource(resource: string) {
    void navigate({ to: '/app', search: { section: search.section, resource } });
  }
  const links = [
    { section: 'recent', label: t.recentItems, icon: Clock3 },
    { section: 'generate', label: t.homeComposerNav, icon: Sparkles },
    { section: 'boards', label: t.boards, icon: PanelsTopLeft, group: t.documentGroup },
    { section: 'articles', label: t.articles, icon: FileText },
    {
      section: 'mindmaps',
      label: t.openMap,
      icon: Network,
      group: t.resourceGroup,
      create: 'new-mindmap',
      action: t.newMindMap,
    },
    {
      section: 'slides',
      label: t.arrangeSlides,
      icon: Presentation,
      create: 'new-slides',
      action: t.newSlideDeck,
    },
    { section: 'agents', label: t.agents, icon: Bot },
  ] as const;

  const resourcePanel = search.resource && (
    <Suspense fallback={null}>
      <ResourcePanel
        key={search.resource}
        target={{ workspace: search.resource, from: activeSection }}
        readOnly={false}
        close={() => selectSection(activeSection)}
      />
    </Suspense>
  );

  if (!authEnabled) {
    return (
      <main className={gridPageClassName}>
        <div className={authActionsClassName}>
          <LanguageToggle language={language} t={t} onLanguageChange={onLanguageChange} />
          <ThemeToggle t={t} />
        </div>
        <div className="mx-auto h-[100dvh] max-w-6xl overflow-auto px-4 pt-20 pb-8">
          <nav className="mb-4 flex flex-wrap items-center gap-2">
            {links
              .filter(
                (link) => link.section === 'recent' || link.section === 'mindmaps' || link.section === 'slides',
              )
              .map((link) => (
                <button
                  key={link.section}
                  className="rounded-lg px-3 py-2 aria-pressed:bg-[var(--theme-soft)]"
                  onClick={() => selectSection(link.section)}
                  aria-pressed={link.section === activeSection}
                >
                  {link.label}
                </button>
              ))}
          </nav>
          <p className={statusTextClassName}>
            {language === 'zh' ? '仅保存在本浏览器' : 'Saved in this browser only'}
          </p>
          {activeSection === 'recent' || activeSection === 'mindmaps' || activeSection === 'slides' ? (
            <ResourceLibrary
              key={activeSection}
              section={activeSection}
              scope={scope}
              t={t}
              language={language}
              onNewBoard={onNewBoard}
              onOpenArticle={onOpenArticle}
              onOpen={openResource}
              select={selectSection}
            />
          ) : (
            <p className={statusTextClassName}>{t.authSetupRequired}</p>
          )}
          {resourcePanel}
        </div>
      </main>
    );
  }

  const signedInContent = (
    <OrganizationWorkspaceGate scope={scope} t={t} onScopeChange={setScope}>
      {(activeScope) => (
        <ResizableSidebarProvider collapseLabel={t.collapseSidebar} expandLabel={t.expandSidebar}>
          {({ labelsVisible, toggleButton }) => (
            <>
              <Sidebar className={sidebarClassName} collapsible="none" aria-label={t.boardLibrary}>
                <SidebarContent className={sidebarContentClassName}>
                  <div
                    className={
                      labelsVisible
                        ? 'flex h-10 w-full items-center gap-2 px-2 font-bold max-[1050px]:hidden'
                        : railBrandClassName
                    }
                    aria-hidden="true"
                  >
                    <div className={brandMarkClassName} />
                    {labelsVisible && <span>Cattenbox</span>}
                  </div>
                  <SidebarMenu
                    className={`${getRailNavClassName(labelsVisible)} mt-4`}
                    aria-label={t.boardLibrary}
                  >
                    {links.map((link) => {
                      const Icon = link.icon;
                      const active = activeSection === link.section;
                      return (
                        <SidebarMenuItem key={link.section} className="w-full max-[1050px]:w-auto">
                          {labelsVisible && 'group' in link && (
                            <div className="px-2 pt-4 pb-1 text-xs font-medium text-[var(--muted-soft)] max-[1050px]:hidden">
                              {link.group}
                            </div>
                          )}
                          <div className="flex items-center gap-1">
                            <SidebarMenuButton
                              type="button"
                              isActive={active}
                              className={getRailButtonClassName(labelsVisible, active)}
                              title={link.label}
                              aria-label={link.label}
                              onClick={() => selectSection(link.section)}
                            >
                              <Icon size={16} />
                              <span>{link.label}</span>
                            </SidebarMenuButton>
                            {labelsVisible && 'create' in link && catalog.data?.editable && (
                              <button
                                type="button"
                                aria-label={link.action}
                                title={link.action}
                                className="grid size-8 shrink-0 place-items-center rounded-lg text-[var(--muted-soft)] hover:bg-[var(--theme-soft)] hover:text-[var(--theme)] max-[1050px]:hidden"
                                onClick={() => openResource(link.create)}
                              >
                                <Plus size={16} />
                              </button>
                            )}
                          </div>
                        </SidebarMenuItem>
                      );
                    })}
                  </SidebarMenu>
                  <div className={railSpacerClassName} />
                </SidebarContent>
                <SidebarFooter className={sidebarFooterClassName}>
                  <SidebarMenu className={sidebarFooterMenuClassName}>
                    <SidebarMenuItem>
                      <SidebarMenuButton
                        type="button"
                        className={getRailButtonClassName(labelsVisible)}
                        title={t.manageBilling}
                        aria-label={t.manageBilling}
                        onClick={onOpenBilling}
                      >
                        <CreditCard size={16} />
                        <span>{t.billing}</span>
                      </SidebarMenuButton>
                    </SidebarMenuItem>
                    <SidebarMenuItem>
                      <SidebarMenuButton
                        type="button"
                        className={getRailButtonClassName(labelsVisible)}
                        title={t.assetLibrary}
                        aria-label={t.assetLibrary}
                        onClick={onOpenAssets}
                      >
                        <Images size={16} />
                        <span>{t.assetLibrary}</span>
                      </SidebarMenuButton>
                    </SidebarMenuItem>
                    <SidebarMenuItem className="max-[1050px]:hidden">{toggleButton}</SidebarMenuItem>
                  </SidebarMenu>
                </SidebarFooter>
              </Sidebar>

              <div className={mainClassName}>
                <header className={homeHeaderClassName}>
                  <div className={brandClassName}>
                    <div className="min-w-0">
                      {devBridge ? (
                        <div className={`${eyebrowClassName} mb-2`}>{devGreeting}</div>
                      ) : (
                        <ClerkGreeting language={language} t={t} />
                      )}
                      <WorkspaceSwitcher scope={activeScope} t={t} onScopeChange={setScope} />
                    </div>
                  </div>
                  <div className={homeSearchSlotClassName}>
                    <HomeSearch
                      onOpenResource={openResource}
                      apiEndpoint={apiEndpoint}
                      scope={activeScope}
                      t={t}
                      onOpenAssets={onOpenAssets}
                      onOpenAgent={onOpenAgent}
                      onOpenArticle={onOpenArticle}
                      onOpenBoard={onOpenBoard}
                    />
                  </div>
                  <div className={headerActionsClassName}>
                    <LanguageToggle language={language} t={t} onLanguageChange={onLanguageChange} />
                    <ThemeToggle t={t} />
                    {devBridge ? null : <UserButton />}
                  </div>
                </header>
                <div className={contentClassName}>
                  {resourcePanel}
                  {activeSection === 'recent' || activeSection === 'mindmaps' || activeSection === 'slides' ? (
                    <ResourceLibrary
                      key={libraryScope + activeSection}
                      section={activeSection}
                      scope={activeScope}
                      t={t}
                      language={language}
                      apiEndpoint={apiEndpoint}
                      onNewBoard={onNewBoard}
                      onOpenArticle={onOpenArticle}
                      onOpen={openResource}
                      select={selectSection}
                    />
                  ) : activeSection === 'generate' ? (
                    <HomeGenerationBox
                      apiEndpoint={apiEndpoint}
                      language={language}
                      scope={activeScope}
                      t={t}
                      onOpenArticle={onOpenArticle}
                      onOpenBoard={onOpenBoard}
                      onUsageLimitExceeded={onUsageLimitExceeded}
                    />
                  ) : activeSection === 'boards' ? (
                    <SavedBoardList
                      apiEndpoint={apiEndpoint}
                      t={t}
                      onNewBoard={onNewBoard}
                      onImport={onImport}
                      onOpenBoard={onOpenBoard}
                      onOpenSharedBoard={
                        onOpenSharedBoard ??
                        ((boardId, boardOwnerId) =>
                          void navigate({
                            to: '/boards/$boardId',
                            params: { boardId },
                            search: { owner: boardOwnerId },
                          }))
                      }
                      scope={activeScope}
                      viewMode={boardViewMode}
                      viewToggle={<ViewModeToggle mode={boardViewMode} t={t} onChange={setBoardViewMode} />}
                    />
                  ) : activeSection === 'articles' ? (
                    <ArticleList
                      apiEndpoint={apiEndpoint}
                      t={t}
                      onOpenArticle={onOpenArticle}
                      workspaceId={activeScope.workspaceId}
                      projectId={activeScope.projectId}
                      viewMode={articleViewMode}
                      viewToggle={<ViewModeToggle mode={articleViewMode} t={t} onChange={setArticleViewMode} />}
                    />
                  ) : (
                    <AgentList
                      apiEndpoint={apiEndpoint}
                      t={t}
                      onOpenAgent={onOpenAgent}
                      scope={activeScope}
                      viewMode={agentViewMode}
                      viewToggle={<ViewModeToggle mode={agentViewMode} t={t} onChange={setAgentViewMode} />}
                    />
                  )}
                </div>
              </div>
            </>
          )}
        </ResizableSidebarProvider>
      )}
    </OrganizationWorkspaceGate>
  );

  if (devBridge) {
    return (
      <main className={gridPageClassName}>
        {devBridge.isSignedIn ? (
          signedInContent
        ) : (
          <section className={authConfigPanelClassName}>
            <p className={statusTextClassName}>{t.authSetupRequired}</p>
          </section>
        )}
      </main>
    );
  }

  return (
    <main className={gridPageClassName}>
      <ClerkLoading>
        <HomeLoadingShell t={t} />
      </ClerkLoading>
      <ClerkLoaded>
        <SignedOut>
          <div className={authActionsClassName}>
            <LanguageToggle language={language} t={t} onLanguageChange={onLanguageChange} />
          </div>
          <div className={authPanelShellClassName}>
            <AuthPanel t={t} />
          </div>
        </SignedOut>
        <SignedIn>{signedInContent}</SignedIn>
      </ClerkLoaded>
    </main>
  );
}
