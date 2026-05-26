import { ClerkLoaded, ClerkLoading, SignedIn, SignedOut, UserButton, useUser } from '@clerk/clerk-react';
import { Bot, FileText, Images, LayoutGrid, Sparkles } from 'lucide-react';
import { useState } from 'react';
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
import type { BoardHomeProps, HomeSection, HomeViewMode, Scope } from '../types';
import { AgentList } from './AgentList';
import { HomeGenerationBox } from './HomeGenerationBox';
import { HomeLoadingShell } from './HomeSkeletons';
import { SavedBoardList } from './SavedBoardList';
import { ViewModeToggle } from './ViewModeToggle';
import { OrganizationWorkspaceGate, WorkspaceSwitcher } from './WorkspaceControls';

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
  const [boardViewMode, setBoardViewMode] = useState<HomeViewMode>('cards');
  const [articleViewMode, setArticleViewMode] = useState<HomeViewMode>('cards');
  const [agentViewMode, setAgentViewMode] = useState<HomeViewMode>('cards');
  const [activeSection, setActiveSection] = useState<HomeSection>('generate');
  const [scope, setScope] = useState<Scope>({ workspaceId: 'default', projectId: 'default' });
  const username = user?.username?.trim();
  const greeting = username ? `${t.homeGreeting}${language === 'zh' ? '，' : ', '}${username}` : t.homeGreeting;

  if (!authEnabled) {
    return (
      <main className="board-home board-home-dashboard">
        <div className="auth-home-actions">
          <LanguageToggle language={language} t={t} onLanguageChange={onLanguageChange} />
          <ThemeToggle t={t} />
        </div>
        <section className="auth-config-panel">
          <p className="board-home-status">{t.authSetupRequired}</p>
        </section>
      </main>
    );
  }

  return (
    <main className="board-home board-home-dashboard">
      <ClerkLoading>
        <HomeLoadingShell t={t} />
      </ClerkLoading>
      <ClerkLoaded>
        <SignedOut>
          <div className="auth-home-actions">
            <LanguageToggle language={language} t={t} onLanguageChange={onLanguageChange} />
          </div>
          <AuthPanel t={t} />
        </SignedOut>
        <SignedIn>
          <OrganizationWorkspaceGate scope={scope} t={t} onScopeChange={setScope}>
            {(activeScope) => (
              <SidebarProvider className="home-app-shell">
                <Sidebar className="home-sidebar" collapsible="none" aria-label={t.boardLibrary}>
                  <SidebarContent>
                  <div className="home-rail-brand" aria-hidden="true">
                    <div className="mark" />
                  </div>
                  <SidebarMenu className="home-rail-nav" aria-label={t.boardLibrary}>
                    <SidebarMenuItem>
                      <SidebarMenuButton type="button" isActive={activeSection === 'generate'} className={activeSection === 'generate' ? 'active' : ''} title={t.homeComposerNav} aria-label={t.homeComposerNav} onClick={() => setActiveSection('generate')}>
                        <Sparkles size={16} />
                        <span>{t.homeComposerNav}</span>
                      </SidebarMenuButton>
                    </SidebarMenuItem>
                    <SidebarMenuItem>
                      <SidebarMenuButton type="button" isActive={activeSection === 'boards'} className={activeSection === 'boards' ? 'active' : ''} title={t.boards} aria-label={t.boards} onClick={() => setActiveSection('boards')}>
                        <LayoutGrid size={16} />
                        <span>{t.boards}</span>
                      </SidebarMenuButton>
                    </SidebarMenuItem>
                    <SidebarMenuItem>
                      <SidebarMenuButton type="button" isActive={activeSection === 'articles'} className={activeSection === 'articles' ? 'active' : ''} title={t.articles} aria-label={t.articles} onClick={() => setActiveSection('articles')}>
                        <FileText size={16} />
                        <span>{t.articles}</span>
                      </SidebarMenuButton>
                    </SidebarMenuItem>
                    <SidebarMenuItem>
                      <SidebarMenuButton type="button" isActive={activeSection === 'agents'} className={activeSection === 'agents' ? 'active' : ''} title={t.agents} aria-label={t.agents} onClick={() => setActiveSection('agents')}>
                        <Bot size={16} />
                        <span>{t.agents}</span>
                      </SidebarMenuButton>
                    </SidebarMenuItem>
                  </SidebarMenu>
                  <div className="home-rail-spacer" />
                  </SidebarContent>
                  <SidebarFooter>
                    <SidebarMenu>
                      <SidebarMenuItem>
                        <SidebarMenuButton type="button" title={t.assetLibrary} aria-label={t.assetLibrary} onClick={onOpenAssets}>
                          <Images size={16} />
                          <span>{t.assetLibrary}</span>
                        </SidebarMenuButton>
                      </SidebarMenuItem>
                    </SidebarMenu>
                  </SidebarFooter>
                </Sidebar>

                <div className="home-main">
                  <header className="board-home-header rounded-none border-0 bg-transparent shadow-none backdrop-blur-none">
                    <div className="brand">
                      <div>
                        <span className="home-eyebrow">{greeting}</span>
                        <WorkspaceSwitcher scope={activeScope} t={t} onScopeChange={setScope} />
                      </div>
                    </div>
                    <div className="board-home-actions">
                      <LanguageToggle language={language} t={t} onLanguageChange={onLanguageChange} />
                      <ThemeToggle t={t} />
                      <UserButton />
                    </div>
                  </header>
                  <div className="home-content">
                    {activeSection === 'generate' ? (
                      <HomeGenerationBox apiEndpoint={apiEndpoint} language={language} scope={activeScope} t={t} onOpenArticle={onOpenArticle} onOpenBoard={onOpenBoard} />
                    ) : activeSection === 'boards' ? (
                      <SavedBoardList
                        apiEndpoint={apiEndpoint}
                        t={t}
                        onNewBoard={onNewBoard}
                        onImport={onImport}
                        onOpenBoard={onOpenBoard}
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
              </SidebarProvider>
            )}
          </OrganizationWorkspaceGate>
        </SignedIn>
      </ClerkLoaded>
    </main>
  );
}
