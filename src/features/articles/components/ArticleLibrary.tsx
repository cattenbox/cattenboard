import { SignedIn, SignedOut, UserButton } from '@clerk/clerk-react';
import { ArrowLeft } from 'lucide-react';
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
import {
  appShellClassName,
  authActionsClassName,
  authConfigPanelClassName,
  brandClassName,
  brandMarkClassName,
  eyebrowClassName,
  gridPageClassName,
  headerActionsClassName,
  mainClassName,
  pageTitleClassName,
  railBrandClassName,
  railButtonClassName,
  railNavClassName,
  sidebarClassName,
  sidebarContentClassName,
  statusTextClassName,
  subpageContentClassName,
  subpageHeaderClassName,
} from '@/features/home/components/homeStyles';
import { createArticleId } from '../articleContent';
import type { ArticleLibraryProps } from '../types';
import { ArticleEditor } from './ArticleEditor';

export { ArticleEditor } from './ArticleEditor';
export { ArticleList } from './ArticleList';

export function ArticleLibrary(props: ArticleLibraryProps) {
  const { authEnabled, language, onBack, onLanguageChange, t } = props;

  if (!authEnabled) {
    return (
      <main className={gridPageClassName}>
        <div className={authActionsClassName}>
          <LanguageToggle language={language} t={t} onLanguageChange={onLanguageChange} />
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
      <SignedOut>
        <div className={authActionsClassName}>
          <LanguageToggle language={language} t={t} onLanguageChange={onLanguageChange} />
          <ThemeToggle t={t} />
        </div>
        <AuthPanel t={t} />
      </SignedOut>
      <SignedIn>
        <SidebarProvider className={appShellClassName}>
          <Sidebar className={sidebarClassName} collapsible="none" aria-label={t.articleLibrary}>
            <SidebarContent className={sidebarContentClassName}>
              <div className={railBrandClassName} aria-hidden="true">
                <div className={brandMarkClassName} />
              </div>
              <SidebarMenu className={`${railNavClassName} mt-4`} aria-label={t.articleLibrary}>
                <SidebarMenuItem>
                  <SidebarMenuButton type="button" className={railButtonClassName} title={t.backToBoards} aria-label={t.backToBoards} onClick={onBack}>
                    <ArrowLeft size={16} />
                    <span>{t.backToBoards}</span>
                  </SidebarMenuButton>
                </SidebarMenuItem>
              </SidebarMenu>
            </SidebarContent>
          </Sidebar>

          <div className={mainClassName}>
            <header className={subpageHeaderClassName}>
              <div className={brandClassName}>
                <div>
                  <span className={eyebrowClassName}>{t.articles}</span>
                  <h1 className={pageTitleClassName}>{t.articleLibrary}</h1>
                  <p className={statusTextClassName}>{t.articleLibrarySubtitle}</p>
                </div>
              </div>
              <div className={headerActionsClassName}>
                <LanguageToggle language={language} t={t} onLanguageChange={onLanguageChange} />
                <ThemeToggle t={t} />
                <UserButton />
              </div>
            </header>
            <div className={subpageContentClassName}>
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
