import {
  ClerkLoaded,
  ClerkLoading,
  SignedIn,
  SignedOut,
  UserButton,
  useUser,
} from '@clerk/clerk-react';
import { Bot, FileText, Images, LayoutGrid, Sparkles } from 'lucide-react';
import { useEffect, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import {
  Sidebar,
  SidebarContent,
  SidebarFooter,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
  SidebarProvider,
} from '@/components/ui/sidebar';
import { ArticleList } from '@/features/articles/components/ArticleList';
import { AuthPanel } from '@/components/AuthPanel';
import { LanguageToggle } from '@/components/LanguageToggle';
import { ThemeToggle } from '@/components/ThemeToggle';
import type {
  BoardHomeProps,
  HomeSection,
  HomeViewMode,
  Scope,
} from '../types';
import { parseHomeSection } from '../homeRoutes';
import { AgentList } from './AgentList';
import { HomeGenerationBox } from './HomeGenerationBox';
import { HomeLoadingShell } from './HomeSkeletons';
import {
  appShellClassName,
  authActionsClassName,
  authConfigPanelClassName,
  brandClassName,
  brandMarkClassName,
  contentClassName,
  eyebrowClassName,
  gridPageClassName,
  headerActionsClassName,
  homeHeaderClassName,
  mainClassName,
  railBrandClassName,
  railButtonClassName,
  railNavClassName,
  railSpacerClassName,
  sidebarClassName,
  sidebarContentClassName,
  statusTextClassName,
} from './homeStyles';
import { SavedBoardList } from './SavedBoardList';
import { ViewModeToggle } from './ViewModeToggle';
import {
  OrganizationWorkspaceGate,
  WorkspaceSwitcher,
} from './WorkspaceControls';

export type { HomeViewMode } from '../types';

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
}: BoardHomeProps) {
  const { user } = useUser();
  const [searchParams, setSearchParams] = useSearchParams();
  const sectionParam = searchParams.get('section');
  const [boardViewMode, setBoardViewMode] = useState<HomeViewMode>('cards');
  const [articleViewMode, setArticleViewMode] = useState<HomeViewMode>('cards');
  const [agentViewMode, setAgentViewMode] = useState<HomeViewMode>('cards');
  const [activeSection, setActiveSection] = useState<HomeSection>(() => parseHomeSection(sectionParam));
  const [scope, setScope] = useState<Scope>({
    workspaceId: 'default',
    projectId: 'default',
  });
  const username = user?.username?.trim();
  const greeting = username
    ? `${t.homeGreeting}${language === 'zh' ? '，' : ', '}${username}`
    : t.homeGreeting;
  const selectSection = (section: HomeSection) => {
    setActiveSection(section);
    setSearchParams(section === 'generate' ? {} : { section }, { replace: true });
  };

  useEffect(() => {
    const nextSection = parseHomeSection(sectionParam);
    setActiveSection((currentSection) => (currentSection === nextSection ? currentSection : nextSection));
  }, [sectionParam]);

  if (!authEnabled) {
    return (
      <main className={gridPageClassName}>
        <div className={authActionsClassName}>
          <LanguageToggle
            language={language}
            t={t}
            onLanguageChange={onLanguageChange}
          />
          <ThemeToggle t={t} />
        </div>
        <section className={authConfigPanelClassName}>
          <p className={statusTextClassName}>{t.authSetupRequired}</p>
        </section>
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
            <LanguageToggle
              language={language}
              t={t}
              onLanguageChange={onLanguageChange}
            />
          </div>
          <AuthPanel t={t} />
        </SignedOut>
        <SignedIn>
          <OrganizationWorkspaceGate
            scope={scope}
            t={t}
            onScopeChange={setScope}
          >
            {(activeScope) => (
              <SidebarProvider className={appShellClassName}>
                <Sidebar
                  className={sidebarClassName}
                  collapsible="none"
                  aria-label={t.boardLibrary}
                >
                  <SidebarContent className={sidebarContentClassName}>
                    <div className={railBrandClassName} aria-hidden="true">
                      <div className={brandMarkClassName} />
                    </div>
                    <SidebarMenu
                      className={`${railNavClassName} mt-4`}
                      aria-label={t.boardLibrary}
                    >
                      <SidebarMenuItem>
                        <SidebarMenuButton
                          type="button"
                          isActive={activeSection === 'generate'}
                          className={
                            activeSection === 'generate' ? `${railButtonClassName} active` : railButtonClassName
                          }
                          title={t.homeComposerNav}
                          aria-label={t.homeComposerNav}
                          onClick={() => selectSection('generate')}
                        >
                          <Sparkles size={16} />
                          <span>{t.homeComposerNav}</span>
                        </SidebarMenuButton>
                      </SidebarMenuItem>
                      <SidebarMenuItem>
                        <SidebarMenuButton
                          type="button"
                          isActive={activeSection === 'boards'}
                          className={activeSection === 'boards' ? `${railButtonClassName} active` : railButtonClassName}
                          title={t.boards}
                          aria-label={t.boards}
                          onClick={() => selectSection('boards')}
                        >
                          <LayoutGrid size={16} />
                          <span>{t.boards}</span>
                        </SidebarMenuButton>
                      </SidebarMenuItem>
                      <SidebarMenuItem>
                        <SidebarMenuButton
                          type="button"
                          isActive={activeSection === 'articles'}
                          className={
                            activeSection === 'articles' ? `${railButtonClassName} active` : railButtonClassName
                          }
                          title={t.articles}
                          aria-label={t.articles}
                          onClick={() => selectSection('articles')}
                        >
                          <FileText size={16} />
                          <span>{t.articles}</span>
                        </SidebarMenuButton>
                      </SidebarMenuItem>
                      <SidebarMenuItem>
                        <SidebarMenuButton
                          type="button"
                          isActive={activeSection === 'agents'}
                          className={activeSection === 'agents' ? `${railButtonClassName} active` : railButtonClassName}
                          title={t.agents}
                          aria-label={t.agents}
                          onClick={() => selectSection('agents')}
                        >
                          <Bot size={16} />
                          <span>{t.agents}</span>
                        </SidebarMenuButton>
                      </SidebarMenuItem>
                    </SidebarMenu>
                    <div className={railSpacerClassName} />
                  </SidebarContent>
                  <SidebarFooter className={sidebarContentClassName}>
                    <SidebarMenu>
                      <SidebarMenuItem>
                        <SidebarMenuButton
                          type="button"
                          className={railButtonClassName}
                          title={t.assetLibrary}
                          aria-label={t.assetLibrary}
                          onClick={onOpenAssets}
                        >
                          <Images size={16} />
                          <span>{t.assetLibrary}</span>
                        </SidebarMenuButton>
                      </SidebarMenuItem>
                    </SidebarMenu>
                  </SidebarFooter>
                </Sidebar>

                <div className={mainClassName}>
                  <header className={homeHeaderClassName}>
                    <div className={brandClassName}>
                      <div>
                        <div className={`${eyebrowClassName} mb-2`}>{greeting}</div>
                        <WorkspaceSwitcher
                          scope={activeScope}
                          t={t}
                          onScopeChange={setScope}
                        />
                      </div>
                    </div>
                    <div className={headerActionsClassName}>
                      <LanguageToggle
                        language={language}
                        t={t}
                        onLanguageChange={onLanguageChange}
                      />
                      <ThemeToggle t={t} />
                      <UserButton />
                    </div>
                  </header>
                  <div className={contentClassName}>
                    {activeSection === 'generate' ? (
                      <HomeGenerationBox
                        apiEndpoint={apiEndpoint}
                        language={language}
                        scope={activeScope}
                        t={t}
                        onOpenArticle={onOpenArticle}
                        onOpenBoard={onOpenBoard}
                      />
                    ) : activeSection === 'boards' ? (
                      <SavedBoardList
                        apiEndpoint={apiEndpoint}
                        t={t}
                        onNewBoard={onNewBoard}
                        onImport={onImport}
                        onOpenBoard={onOpenBoard}
                        scope={activeScope}
                        viewMode={boardViewMode}
                        viewToggle={
                          <ViewModeToggle
                            mode={boardViewMode}
                            t={t}
                            onChange={setBoardViewMode}
                          />
                        }
                      />
                    ) : activeSection === 'articles' ? (
                      <ArticleList
                        apiEndpoint={apiEndpoint}
                        t={t}
                        onOpenArticle={onOpenArticle}
                        workspaceId={activeScope.workspaceId}
                        projectId={activeScope.projectId}
                        viewMode={articleViewMode}
                        viewToggle={
                          <ViewModeToggle
                            mode={articleViewMode}
                            t={t}
                            onChange={setArticleViewMode}
                          />
                        }
                      />
                    ) : (
                      <AgentList
                        apiEndpoint={apiEndpoint}
                        t={t}
                        onOpenAgent={onOpenAgent}
                        scope={activeScope}
                        viewMode={agentViewMode}
                        viewToggle={
                          <ViewModeToggle
                            mode={agentViewMode}
                            t={t}
                            onChange={setAgentViewMode}
                          />
                        }
                      />
                    )}
                  </div>
                </div>
              </SidebarProvider>
            )}
          </OrganizationWorkspaceGate>
        </SignedIn>
      </ClerkLoaded>
    </main>
  );
}
