import { SignedIn, SignedOut, UserButton } from '@clerk/clerk-react';
import { ArrowLeft } from 'lucide-react';
import { AuthPanel } from '@/components/AuthPanel';
import {
  Sidebar,
  SidebarContent,
  SidebarFooter,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
} from '@/components/ui/sidebar';
import { LanguageToggle } from '@/components/LanguageToggle';
import { ThemeToggle } from '@/components/ThemeToggle';
import {
  authActionsClassName,
  authPanelShellClassName,
  authConfigPanelClassName,
  brandClassName,
  brandMarkClassName,
  eyebrowClassName,
  getRailButtonClassName,
  getRailNavClassName,
  gridPageClassName,
  headerActionsClassName,
  mainClassName,
  pageTitleClassName,
  railBrandClassName,
  sidebarClassName,
  sidebarContentClassName,
  statusTextClassName,
  subpageContentClassName,
  subpageHeaderClassName,
} from '@/features/home/components/homeStyles';
import { ResizableSidebarProvider } from '@/features/home/components/ResizableSidebar';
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
        <div className={authPanelShellClassName}>
          <AuthPanel t={t} />
        </div>
      </SignedOut>
      <SignedIn>
        <ResizableSidebarProvider
          collapseLabel={t.collapseSidebar}
          expandLabel={t.expandSidebar}
        >
          {({ labelsVisible, toggleButton }) => (
            <>
              <Sidebar className={sidebarClassName} collapsible="none" aria-label={t.articleLibrary}>
                <SidebarContent className={sidebarContentClassName}>
                  <div className={railBrandClassName} aria-hidden="true">
                    <div className={brandMarkClassName} />
                  </div>
                  <SidebarMenu className={`${getRailNavClassName(labelsVisible)} mt-4`} aria-label={t.articleLibrary}>
                    <SidebarMenuItem>
                      <SidebarMenuButton type="button" className={getRailButtonClassName(labelsVisible)} title={t.backToBoards} aria-label={t.backToBoards} onClick={onBack}>
                        <ArrowLeft size={16} />
                        <span>{t.backToBoards}</span>
                      </SidebarMenuButton>
                    </SidebarMenuItem>
                  </SidebarMenu>
                </SidebarContent>
                <SidebarFooter className={sidebarContentClassName}>
                  <SidebarMenu>
                    <SidebarMenuItem>
                      {toggleButton}
                    </SidebarMenuItem>
                  </SidebarMenu>
                </SidebarFooter>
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
                    onUsageLimitExceeded={props.onUsageLimitExceeded}
                  />
                </div>
              </div>
            </>
          )}
        </ResizableSidebarProvider>
      </SignedIn>
    </main>
  );
}
