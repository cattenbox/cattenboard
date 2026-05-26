import { SignedIn, SignedOut, UserButton } from '@clerk/clerk-react';
import { ArrowLeft, FileText } from 'lucide-react';
import { AuthPanel } from '@/components/AuthPanel';
import {
  Sidebar,
  SidebarContent,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
  SidebarProvider,
} from '@/components/ui/sidebar';
import { LanguageToggle } from '@/components/LanguageToggle';
import { ThemeToggle } from '@/components/ThemeToggle';
import { createArticleId } from '../articleContent';
import type { ArticleLibraryProps } from '../types';
import { ArticleEditor } from './ArticleEditor';

export { ArticleEditor } from './ArticleEditor';
export { ArticleList } from './ArticleList';

export function ArticleLibrary(props: ArticleLibraryProps) {
  const { authEnabled, language, onBack, onLanguageChange, t } = props;

  if (!authEnabled) {
    return (
      <main className="board-home board-home-dashboard article-library-page">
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
    <main className="board-home board-home-dashboard article-library-page">
      <SignedOut>
        <div className="auth-home-actions">
          <LanguageToggle language={language} t={t} onLanguageChange={onLanguageChange} />
          <ThemeToggle t={t} />
        </div>
        <AuthPanel t={t} />
      </SignedOut>
      <SignedIn>
        <SidebarProvider className="home-app-shell subpage-app-shell article-app-shell">
          <Sidebar className="home-sidebar article-sidebar" collapsible="none" aria-label={t.articleLibrary}>
            <SidebarContent>
              <div className="home-rail-brand" aria-hidden="true">
                <div className="mark" />
              </div>
              <SidebarMenu className="home-rail-nav" aria-label={t.articleLibrary}>
                <SidebarMenuItem>
                  <SidebarMenuButton type="button" title={t.backToBoards} aria-label={t.backToBoards} onClick={onBack}>
                    <ArrowLeft size={16} />
                    <span>{t.backToBoards}</span>
                  </SidebarMenuButton>
                </SidebarMenuItem>
                <SidebarMenuItem>
                  <SidebarMenuButton type="button" isActive className="active" title={t.articleLibrary} aria-label={t.articleLibrary}>
                    <FileText size={16} />
                    <span>{t.articleLibrary}</span>
                  </SidebarMenuButton>
                </SidebarMenuItem>
              </SidebarMenu>
            </SidebarContent>
          </Sidebar>

          <div className="home-main subpage-main article-main">
            <header className="board-home-header subpage-main-header article-main-header">
              <div className="brand">
                <div>
                  <span className="home-eyebrow">{t.articles}</span>
                  <h1 className="board-home-title">{t.articleLibrary}</h1>
                  <p>{t.articleLibrarySubtitle}</p>
                </div>
              </div>
              <div className="board-home-actions">
                <LanguageToggle language={language} t={t} onLanguageChange={onLanguageChange} />
                <ThemeToggle t={t} />
                <UserButton />
              </div>
            </header>
            <div className="home-content subpage-content article-editor-page">
              <ArticleEditor
                articleId={props.articleId || createArticleId()}
                authEnabled={props.authEnabled}
                apiEndpoint={props.apiEndpoint}
                language={props.language}
                onNotify={props.onNotify}
                t={props.t}
                onOpenBoard={props.onOpenBoard}
              />
            </div>
          </div>
        </SidebarProvider>
      </SignedIn>
    </main>
  );
}
